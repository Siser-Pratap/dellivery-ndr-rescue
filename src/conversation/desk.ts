import { randomBytes } from "node:crypto";
import { isSample } from "../demo/sample.ts";
import { guard } from "../rules/guard.ts";
import type { NdrEvent } from "../tms/types.ts";
import { checkSilence, receive, silenceDue, startConversation, stopMessaging, type Conversation, type FlowDeps } from "./flow.ts";
import type { ChatLink, ConversationStore } from "./store.ts";
import { recoverInterrupted } from "./takeover.ts";

const LINK_LIFETIME_MS = 30 * 86_400_000;
/** An event can slip between two pages of one sweep, so it has to be missing twice. */
const SWEEPS_TO_CLOSE = 2;

/**
 * All chat links and conversations, kept in memory and saved to the store after every step.
 * Work on one conversation is done strictly in turn, so a customer who sends "yes" twice
 * can't trigger two writes. Only STOP jumps the queue. Only one server may use a store at a time.
 */
export class Desk {
  #conversations = new Map<string, Conversation>();
  #links = new Map<string, ChatLink>();
  #linksByToken = new Map<string, ChatLink>();
  #optedOut = new Set<string>();
  /** How many sweeps in a row an NDR has been missing from the open feed. */
  #missing = new Map<string, number>();
  #queues = new Map<string, Promise<unknown>>();
  #lookups = new Map<string, Promise<boolean>>();
  #deps: FlowDeps;
  #now: () => Date;
  #store: ConversationStore | null;

  constructor(deps: Omit<FlowDeps, "save">, now: () => Date = () => new Date(), store: ConversationStore | null = null) {
    this.#store = store;
    this.#deps = { ...deps, save: (conversation) => store?.saveConversation(conversation) };
    this.#now = now;
    for (const link of store?.links() ?? []) this.#addLink(link);
    for (const conversation of store?.conversations() ?? []) {
      if (recoverInterrupted(conversation)) store?.saveConversation(conversation);
      this.#conversations.set(conversation.id, conversation);
      const key = phoneKey(conversation.phone);
      if (conversation.stage === "opted_out" && key !== null) this.#optedOut.add(key);
    }
    // The server may have stopped after a STOP was saved but before it reached the customer's other conversations.
    for (const conversation of this.all()) {
      if (conversation.stage === "opted_out" || !this.hasOptedOut(conversation.phone)) continue;
      stopMessaging(conversation);
      store?.saveConversation(conversation);
    }
  }

  get(id: string): Conversation | undefined {
    return this.#conversations.get(id);
  }

  all(): Conversation[] {
    return [...this.#conversations.values()];
  }

  /** Makes the customer's chat link. Does nothing when this NDR already has one. */
  invite(event: NdrEvent): void {
    if (this.#links.has(event.ndr_id)) return;
    const link: ChatLink = { id: event.ndr_id, token: randomBytes(16).toString("base64url"), event, copied: null, createdAt: this.#now().getTime(), closed: false };
    this.#store?.saveLink(link);
    this.#addLink(link);
  }

  linkFor(token: string): ChatLink | undefined {
    return this.#linksByToken.get(token);
  }

  link(id: string): ChatLink | undefined {
    return this.#links.get(id);
  }

  /** Links worth sending: not opened yet, still needed, and not for someone who opted out. */
  unopenedLinks(): ChatLink[] {
    return [...this.#links.values()].filter(
      (link) => !this.#conversations.has(link.id) && !this.hasEnded(link) && !this.hasOptedOut(link.event.customer.phone),
    );
  }

  /** Whether a link has stopped working: it is too old, or was never opened and the NDR is closed. */
  hasEnded(link: ChatLink): boolean {
    if (this.#now().getTime() - link.createdAt >= LINK_LIFETIME_MS) return true;
    return link.closed && !this.#conversations.has(link.id);
  }

  /** Call after each complete sweep with every open NDR, so that chats about closed ones end. */
  syncOpen(open: Set<string>): void {
    // An empty feed is far more likely a TMS fault than every NDR being closed.
    if (open.size === 0) return;
    for (const link of this.#links.values()) {
      // The TMS has never heard of these.
      if (isSample(link.id)) continue;
      if (open.has(link.id)) {
        this.#missing.delete(link.id);
        if (link.closed) this.#setClosed(link, false);
        continue;
      }
      if (link.closed) continue;
      const missing = (this.#missing.get(link.id) ?? 0) + 1;
      this.#missing.set(link.id, missing);
      if (missing >= SWEEPS_TO_CLOSE) this.#setClosed(link, true);
    }
  }

  #setClosed(link: ChatLink, closed: boolean): void {
    link.closed = closed;
    this.#store?.saveLink(link);
    const conversation = this.#conversations.get(link.id);
    // Once the agent has saved something, that may be why the NDR closed, so it carries on.
    if (!closed || conversation?.stage !== "open" || conversation.writes.length || conversation.saving.length) return;
    conversation.stage = "closed";
    conversation.pending = null;
    this.#store?.saveConversation(conversation);
  }

  markCopied(link: ChatLink, by: string): void {
    link.copied = { by, at: this.#now().getTime() };
    this.#store?.saveLink(link);
  }

  hasOptedOut(phone: string): boolean {
    const key = phoneKey(phone);
    return key !== null && this.#optedOut.has(key);
  }

  /** Starts the conversation when the customer first opens their link. */
  async openLink(link: ChatLink): Promise<void> {
    if (this.#conversations.has(link.id)) return;
    if (await this.canMessage(link)) this.open(link.event);
  }

  /**
   * Asks the TMS before a customer is first messaged. They may have opted out before this server
   * knew them, and the open feed doesn't say so. Throws when the TMS can't tell, as STOP is final.
   */
  canMessage(link: ChatLink): Promise<boolean> {
    const known = () => !this.hasEnded(link) && !this.hasOptedOut(link.event.customer.phone);
    if (!known()) return Promise.resolve(false);
    const running = this.#lookups.get(link.id);
    if (running) return running;
    const lookup = (async () => {
      const state = await this.#deps.tms.messagingState(link.event.awb);
      if (state === "opted_out") this.#stopAll(link.event.customer.phone);
      if (state !== "ok") this.#setClosed(link, true);
      return known();
    })().finally(() => this.#lookups.delete(link.id));
    this.#lookups.set(link.id, lookup);
    return lookup;
  }

  /** Returns the opening message, or null when this NDR already has a conversation. */
  open(event: NdrEvent): string | null {
    if (this.#conversations.has(event.ndr_id)) return null;
    this.invite(event);
    const conversation = startConversation(event, this.#now());
    this.#store?.saveConversation(conversation);
    this.#conversations.set(conversation.id, conversation);
    return conversation.log[0]!.text;
  }

  /** A message sent again with the same `messageId`, after a lost connection, is handled once. */
  async receive(id: string, message: string, messageId?: string): Promise<string | null> {
    const work = (conversation: Conversation) => {
      if (messageId && conversation.log.some((entry) => entry.id === messageId)) return null;
      return receive(conversation, message, this.#now(), this.#deps, messageId);
    };
    // STOP counts from the moment it arrives, even while a slow TMS update is still going on.
    const reply = guard(message) === "opt_out" ? this.#runNow(id, work) : this.#inTurn(id, work);
    const conversation = this.#conversations.get(id);
    if (conversation?.stage === "opted_out") this.#stopAll(conversation.phone);
    const text = await reply;
    if (conversation?.stage === "opted_out") this.#stopAll(conversation.phone);
    return text;
  }

  checkSilence(id: string): Promise<string | null> {
    return this.#inTurn(id, (conversation) => checkSilence(conversation, this.#now()));
  }

  /** Reminds silent customers, and gives the desk those who were already reminded. */
  async checkAllSilence(): Promise<void> {
    for (const conversation of this.all()) {
      if (silenceDue(conversation, this.#now())) await this.checkSilence(conversation.id);
    }
  }

  /** Runs a desk action, such as taking over or replying. */
  act(id: string, action: (conversation: Conversation, now: Date) => void): Promise<void> {
    return this.#inTurn(id, (conversation) => action(conversation, this.#now()));
  }

  /** STOP is about the customer, so it also ends their conversations about other shipments. */
  #stopAll(phone: string): void {
    const key = phoneKey(phone);
    if (key === null || this.#optedOut.has(key)) return;
    this.#optedOut.add(key);
    for (const other of this.all()) {
      if (phoneKey(other.phone) !== key || other.stage === "opted_out") continue;
      stopMessaging(other);
      this.#store?.saveConversation(other);
    }
  }

  #addLink(link: ChatLink): void {
    this.#links.set(link.id, link);
    this.#linksByToken.set(link.token, link);
  }

  #inTurn<T>(id: string, work: (conversation: Conversation) => T | Promise<T>): Promise<T> {
    const conversation = this.#conversations.get(id);
    if (!conversation) return Promise.reject(new Error("No such conversation"));
    const turn = (this.#queues.get(id) ?? Promise.resolve()).then(() => this.#runNow(id, work));
    this.#queues.set(id, turn.catch(() => {}));
    return turn;
  }

  /** Does the work straight away and saves the result. */
  async #runNow<T>(id: string, work: (conversation: Conversation) => T | Promise<T>): Promise<T> {
    const conversation = this.#conversations.get(id);
    if (!conversation) throw new Error("No such conversation");
    try {
      return await work(conversation);
    } finally {
      this.#store?.saveConversation(conversation);
    }
  }
}

/**
 * The last 10 digits, so that "+91" or spaces don't hide a match. Null for a missing or masked
 * number, which would otherwise match other customers.
 */
function phoneKey(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}
