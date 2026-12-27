import { emptyDraft } from "../address/parser.ts";
import { askNext, defaultQuestion, send, unsavedWrite, type Conversation } from "./flow.ts";

/** A desk action that isn't possible right now. The message is shown to the desk. */
export class DeskError extends Error {}

export type Outcome = "reattempt" | "rto";

/** What the shipment ended up with, whether the agent or the desk did it. */
export function outcome(c: Conversation): { kind: Outcome; at: number; by: "agent" | "desk" } | null {
  if (c.deskOutcome) return { ...c.deskOutcome, by: "desk" };
  for (const { request, at } of c.writes.toReversed()) {
    if (request.kind === "reattempt" || request.kind === "rto") return { kind: request.kind, at, by: "agent" };
  }
  return null;
}

export function needsDesk(c: Conversation): boolean {
  return c.stage === "ops" || unsavedWrite(c);
}

/** Gives the conversation to one desk person. The agent stays quiet until they are finished. */
export function takeOver(c: Conversation, who: string): void {
  if (c.stage === "opted_out") throw new DeskError("This customer asked us to stop messaging them.");
  if (c.stage !== "ops") c.opsReason = "taken_over";
  c.stage = "ops";
  c.takenBy = who;
}

export function deskReply(c: Conversation, who: string, text: string, now: Date): void {
  requireOwner(c, who);
  if (!text.trim()) throw new DeskError("Write a message first.");
  send(c, now, text.trim(), who);
}

/** Lets the agent carry on. It asks its question again, as the desk may have changed the subject. */
export function handBack(c: Conversation, who: string, now: Date): void {
  requireOwner(c, who);
  if (unsavedWrite(c)) throw new DeskError("A TMS change may not have been saved. Check the TMS, then finish it here.");
  if (outcome(c)) throw new DeskError("This shipment already has an outcome, so the agent has nothing left to ask. Finish it instead.");
  c.stage = "open";
  c.opsReason = null;
  c.takenBy = null;
  // A "yes" meant for the desk must not confirm something the agent asked earlier.
  c.pending = null;
  c.askedToStop = false;
  c.address = emptyDraft;
  c.when = {};
  c.missed = 0;
  c.badPincodes = 0;
  send(c, now, askNext(c, defaultQuestion(c)));
}

/** Closes a conversation the desk handled. This records what they did and writes nothing to the TMS. */
export function finish(c: Conversation, who: string, result: Outcome | "none", now: Date): void {
  requireOwner(c, who);
  if (result !== "none") c.deskOutcome = { kind: result, at: now.getTime() };
  c.stage = outcome(c) ? "done" : "closed";
  c.opsReason = null;
  c.takenBy = null;
  c.pending = null;
}

/** For a customer who opted out, once the desk has put right in the TMS what may not have been saved. */
export function checkedInTms(c: Conversation): void {
  if (c.stage !== "opted_out" || !unsavedWrite(c)) throw new DeskError("There is nothing left to check.");
  c.opsReason = null;
  c.pending = null;
}

/** After a restart: a write that was in progress may or may not have reached the TMS. */
export function recoverInterrupted(c: Conversation): boolean {
  if (!c.saving.length) return false;
  c.opsReason = `${c.saving.includes("opt_out") ? "opt_out" : c.saving[0]}_not_saved`;
  if (c.stage !== "opted_out") c.stage = "ops";
  c.saving = [];
  return true;
}

function requireOwner(c: Conversation, who: string): void {
  if (c.stage === "opted_out") throw new DeskError("This customer asked us to stop messaging them.");
  if (c.stage !== "ops" || !c.takenBy) throw new DeskError("Take over the conversation first.");
  if (c.takenBy !== who) throw new DeskError(`${c.takenBy} is handling this conversation.`);
}
