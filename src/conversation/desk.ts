import type { NdrEvent } from "../tms/types.ts";
import { checkSilence, receive, startConversation, type Conversation, type FlowDeps } from "./flow.ts";

/**
 * All conversations, in memory only. Messages in one conversation are handled strictly in
 * turn, so a customer who sends "yes" twice can't trigger two writes.
 */
export class Desk {
  #conversations = new Map<string, Conversation>();
  #queues = new Map<string, Promise<unknown>>();
  #deps: FlowDeps;
  #now: () => Date;

  constructor(deps: FlowDeps, now: () => Date = () => new Date()) {
    this.#deps = deps;
    this.#now = now;
  }

  get(id: string): Conversation | undefined {
    return this.#conversations.get(id);
  }

  all(): Conversation[] {
    return [...this.#conversations.values()];
  }

  /** Returns the opening message, or null when this NDR already has a conversation. */
  open(event: NdrEvent): string | null {
    if (this.#conversations.has(event.ndr_id)) return null;
    const conversation = startConversation(event, this.#now());
    this.#conversations.set(conversation.id, conversation);
    return conversation.log[0]!.text;
  }

  receive(id: string, message: string): Promise<string | null> {
    return this.#inTurn(id, (conversation) => receive(conversation, message, this.#now(), this.#deps));
  }

  checkSilence(id: string): Promise<string | null> {
    return this.#inTurn(id, async (conversation) => checkSilence(conversation, this.#now()));
  }

  #inTurn<T>(id: string, work: (conversation: Conversation) => Promise<T>): Promise<T> {
    const conversation = this.#conversations.get(id);
    if (!conversation) return Promise.reject(new Error("No such conversation"));
    const turn = (this.#queues.get(id) ?? Promise.resolve()).then(() => work(conversation));
    this.#queues.set(id, turn.catch(() => {}));
    return turn;
  }
}
