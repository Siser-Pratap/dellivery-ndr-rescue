import { randomBytes } from "node:crypto";
import type { NdrEvent } from "../tms/types.ts";
import { checkSilence, receive, silenceDue, startConversation, stopMessaging, type Conversation, type FlowDeps } from "./flow.ts";
import type { ChatLink, ConversationStore } from "./store.ts";
import { recoverInterrupted } from "./takeover.ts";

/**
 * All chat links and conversations, kept in memory and saved to the store after every step.
 * Work on one conversation is done strictly in turn, so a customer who sends "yes" twice
 * can't trigger two writes. Only one server may use a store at a time.
 */
export class Desk {
  #conversations = new Map<string, Conversation>();
  #links = new Map<string, ChatLink>();
  #linksByToken = new Map<string, ChatLink>();
  #optedOut = new Set<string>();
  #queues = new Map<string, Promise<unknown>>();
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
      if (conversation.stage === "opted_out") this.#optedOut.add(phoneKey(conversation.phone));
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
    const link: ChatLink = { id: event.ndr_id, token: randomBytes(16).toString("base64url"), event, copied: null };
    this.#store?.saveLink(link);
    this.#addLink(link);
  }

  linkFor(token: string): ChatLink | undefined {
    return this.#linksByToken.get(token);
  }

  link(id: string): ChatLink | undefined {
    return this.#links.get(id);
  }

  /** Links the customer hasn't opened yet, except for customers who opted out. */
  unopenedLinks(): ChatLink[] {
    return [...this.#links.values()].filter(({ id, event }) => !this.#conversations.has(id) && !this.hasOptedOut(event.customer.phone));
  }

  markCopied(link: ChatLink, by: string): void {
    link.copied = { by, at: this.#now().getTime() };
    this.#store?.saveLink(link);
  }

  hasOptedOut(phone: string): boolean {
    return this.#optedOut.has(phoneKey(phone));
  }

  /** Starts the conversation when the customer first opens their link. */
  openLink({ event }: ChatLink): void {
    if (!this.hasOptedOut(event.customer.phone)) this.open(event);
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
    const reply = await this.#inTurn(id, (conversation) => {
      if (messageId && conversation.log.some((entry) => entry.id === messageId)) return null;
      return receive(conversation, message, this.#now(), this.#deps, messageId);
    });
    const conversation = this.#conversations.get(id)!;
    if (conversation.stage === "opted_out") await this.#stopAll(conversation.phone);
    return reply;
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
  async #stopAll(phone: string): Promise<void> {
    const key = phoneKey(phone);
    if (this.#optedOut.has(key)) return;
    this.#optedOut.add(key);
    for (const other of this.all()) {
      if (phoneKey(other.phone) !== key || other.stage === "opted_out") continue;
      await this.act(other.id, stopMessaging);
    }
  }

  #addLink(link: ChatLink): void {
    this.#links.set(link.id, link);
    this.#linksByToken.set(link.token, link);
  }

  #inTurn<T>(id: string, work: (conversation: Conversation) => T | Promise<T>): Promise<T> {
    const conversation = this.#conversations.get(id);
    if (!conversation) return Promise.reject(new Error("No such conversation"));
    const turn = (this.#queues.get(id) ?? Promise.resolve()).then(async () => {
      try {
        return await work(conversation);
      } finally {
        this.#store?.saveConversation(conversation);
      }
    });
    this.#queues.set(id, turn.catch(() => {}));
    return turn;
  }
}

/** The last 10 digits, so that "+91" or spaces don't hide a match. */
function phoneKey(phone: string): string {
  return phone.replace(/\D/g, "").slice(-10) || phone;
}
