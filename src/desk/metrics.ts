import type { Conversation } from "../conversation/flow.ts";
import { needsDesk, outcome } from "../conversation/takeover.ts";

const CONTACT_TARGET_MS = 30 * 60_000;

export interface Metrics {
  conversations: number;
  needsDesk: number;
  /** Re-attempts booked. A booking isn't a delivery, so this is not yet a rescue count. */
  booked: number;
  bookedByDesk: number;
  returned: number;
  optedOut: number;
  /** Share of customers messaged within 30 minutes of the failed attempt. */
  contactedInTime: number | null;
  /** From our first message to a booking or return. */
  medianMinutes: number | null;
  messagesSent: number;
  /** All messages, including failed conversations, divided by re-attempts booked. */
  costPerBooking: number | null;
}

/** `messageCost` is in rupees per message we send, or null when it isn't known. */
export function metrics(conversations: Conversation[], messageCost: number | null): Metrics {
  let booked = 0;
  let bookedByDesk = 0;
  let returned = 0;
  let messagesSent = 0;
  let timed = 0;
  let inTime = 0;
  const minutes: number[] = [];

  for (const c of conversations) {
    const startedAt = c.log[0]!.at;
    const result = outcome(c);
    if (result) minutes.push((result.at - startedAt) / 60_000);
    if (result?.kind === "reattempt") booked++;
    if (result?.kind === "reattempt" && result.by === "desk") bookedByDesk++;
    if (result?.kind === "rto") returned++;
    messagesSent += c.log.filter(({ from }) => from !== "customer").length;
    const attemptedAt = Date.parse(c.attemptedAt);
    if (!Number.isNaN(attemptedAt)) {
      timed++;
      if (startedAt - attemptedAt <= CONTACT_TARGET_MS) inTime++;
    }
  }

  return {
    conversations: conversations.length,
    needsDesk: conversations.filter(needsDesk).length,
    booked,
    bookedByDesk,
    returned,
    optedOut: conversations.filter(({ stage }) => stage === "opted_out").length,
    contactedInTime: timed ? inTime / timed : null,
    medianMinutes: median(minutes),
    messagesSent,
    costPerBooking: messageCost === null || !booked ? null : (messagesSent * messageCost) / booked,
  };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
