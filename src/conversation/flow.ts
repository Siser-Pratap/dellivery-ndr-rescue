import { applyReply, emptyDraft, missingFields, type AddressDraft, type AddressField } from "../address/parser.ts";
import { guard } from "../rules/guard.ts";
import { bookableSlot } from "../rules/reattempt-date.ts";
import { guardReply } from "../rules/replies.ts";
import type { TmsClient } from "../tms/client.ts";
import type { AddressUpdate, NdrEvent, Slot } from "../tms/types.ts";
import { readAnswer, readIntent, saysYes, type When } from "./intent.ts";
import { detectLanguage, openingLanguage, type Language } from "./language.ts";
import { say, slotValues, type MessageKey } from "./messages.ts";

const REMIND_AFTER_MS = 60 * 60_000;
const HAND_OVER_AFTER_MS = 60 * 60_000;
/** Messages in a row that got the customer no further before the ops desk takes over. */
const MAX_MISSED = 2;
const MAX_BAD_PINCODES = 3;

export type Tms = Pick<
  TmsClient,
  "isServiceable" | "bookReattempt" | "updateAddress" | "switchToPrepaid" | "markRto" | "optOut"
>;

export interface FlowDeps {
  tms: Tms;
  opsContact: string;
  /** Called before every TMS write, so a crash part-way through leaves a trace. */
  save?: (conversation: Conversation) => void;
}

/** What the customer has been asked to confirm. It is written to the TMS only on their yes. */
export type Request =
  | { kind: "reattempt"; date: string; slot: Slot }
  | { kind: "address"; address: AddressUpdate }
  | { kind: "prepaid" }
  | { kind: "rto"; reason: string };

/**
 * - `open`: waiting for the customer.
 * - `done`: a re-attempt or return is in the TMS.
 * - `closed`: ended politely after abuse.
 * - `ops`: the desk has it, and the agent stays quiet.
 * - `opted_out`: never message again.
 */
export type Stage = "open" | "done" | "closed" | "ops" | "opted_out";

interface Question {
  key: MessageKey;
  values?: Record<string, string>;
  when?: { date: string; slot: Slot };
}

/** Plain data, so it can be stored as JSON. Holds customer details: never log it or send it to an LLM. */
export interface Conversation {
  id: string;
  awb: string;
  brand: string;
  customerName: string;
  phone: string;
  codAmount: number;
  attemptNo: number;
  attemptedAt: string;
  oldLine1: string;
  city: string;
  oldPincode: string;
  reason: string;
  language: Language;
  stage: Stage;
  opsReason: string | null;
  /** The desk person handling it, while the stage is `ops`. */
  takenBy: string | null;
  /** A TMS change the desk made itself and reported here. */
  deskOutcome: { kind: "reattempt" | "rto"; at: number } | null;
  /** The TMS write in progress. Still set after a restart if the server stopped part-way. */
  saving: Request["kind"] | "opt_out" | null;
  question: Question;
  pending: Request | null;
  askedToStop: boolean;
  needsAddress: boolean;
  address: AddressDraft;
  when: When;
  missed: number;
  badPincodes: number;
  reminded: boolean;
  lastSentAt: number;
  writes: { request: Request; at: number }[];
  log: { from: "agent" | "customer" | "desk"; text: string; at: number; by?: string; id?: string }[];
}

const OPENING: Record<string, MessageKey> = {
  CUSTOMER_NOT_REACHABLE: "openNotReachable",
  FUTURE_DELIVERY_REQUESTED: "openLater",
  COD_NOT_READY: "openCod",
  ADDRESS_ISSUE: "openAddress",
  CUSTOMER_REFUSED: "openRefused",
};

export function startConversation(event: NdrEvent, now: Date): Conversation {
  const key = OPENING[event.reason_code] ?? "deliverOrReturn";
  const conversation: Conversation = {
    id: event.ndr_id,
    awb: event.awb,
    brand: event.brand,
    customerName: event.customer.name,
    phone: event.customer.phone,
    codAmount: event.cod_amount,
    attemptNo: event.attempt_no,
    attemptedAt: event.attempted_at,
    oldLine1: event.address.line1,
    city: event.address.city,
    oldPincode: event.address.pincode,
    reason: event.reason_code,
    language: openingLanguage(event.customer.preferred_language, event.address.city),
    stage: "open",
    opsReason: null,
    takenBy: null,
    deskOutcome: null,
    saving: null,
    question: { key, values: { brand: event.brand } },
    pending: null,
    askedToStop: false,
    needsAddress: event.reason_code === "ADDRESS_ISSUE",
    address: emptyDraft,
    when: {},
    missed: 0,
    badPincodes: 0,
    reminded: false,
    lastSentAt: 0,
    writes: [],
    log: [],
  };
  send(conversation, now, ask(conversation, conversation.question));
  // Once opened, repeat the shorter question instead of the greeting.
  conversation.question = defaultQuestion(conversation);
  return conversation;
}

/** Handles one customer message and returns the reply, or null when the agent should stay quiet. */
export async function receive(
  c: Conversation,
  message: string,
  now: Date,
  deps: FlowDeps,
  messageId?: string,
): Promise<string | null> {
  c.log.push({ from: "customer", text: message, at: now.getTime(), ...(messageId && { id: messageId }) });
  deps.save?.(c);
  if (c.stage === "opted_out") return null;
  c.language = detectLanguage(message) ?? c.language;
  const reply = await respond(c, message, now, deps);
  if (reply !== null) send(c, now, reply);
  return reply;
}

/** A TMS write that may or may not have been saved, so a person has to check. */
export function unsavedWrite(c: Conversation): boolean {
  return c.opsReason?.endsWith("_not_saved") ?? false;
}

/** Ends the messages for good. A write that still has to be checked stays with the desk. */
export function stopMessaging(c: Conversation): void {
  c.stage = "opted_out";
  c.takenBy = null;
  if (unsavedWrite(c)) return;
  c.opsReason = null;
  c.pending = null;
}

export function silenceDue(c: Conversation, now: Date): boolean {
  return c.stage === "open" && now.getTime() - c.lastSentAt >= (c.reminded ? HAND_OVER_AFTER_MS : REMIND_AFTER_MS);
}

/** Call regularly. Sends one reminder to a silent customer, then hands over to the ops desk. */
export function checkSilence(c: Conversation, now: Date): string | null {
  if (!silenceDue(c, now)) return null;
  if (c.reminded) {
    handOver(c, "no_reply");
    return null;
  }
  c.reminded = true;
  const reply = `${say("reminder", c.language)} ${ask(c, c.question)}`;
  send(c, now, reply);
  return reply;
}

async function respond(c: Conversation, message: string, now: Date, deps: FlowDeps): Promise<string | null> {
  const verdict = guard(message);
  const answer = readAnswer(message);

  // STOP counts at every stage, including when the desk has taken over.
  if (verdict === "opt_out" || (c.askedToStop && verdict === null && answer === "yes")) {
    stopMessaging(c);
    c.saving = "opt_out";
    deps.save?.(c);
    try {
      await deps.tms.optOut(c.awb, `${c.id}-opt-out`);
    } catch {
      // Still never messaged from here, but the desk has to record it in the TMS.
      c.opsReason = "opt_out_not_saved";
    }
    c.saving = null;
    return guardReply("opt_out", c.language, deps.opsContact);
  }

  if (c.stage === "ops") return null;
  if (c.stage !== "open") {
    const { reattempt, prepaid, rto, when } = readIntent(message, now);
    const address = applyReply(emptyDraft, message);
    const wantsMore = reattempt || prepaid || rto || when.date || when.slot || address.line1 || address.pincode;
    // What the TMS does with a change after confirming is unknown, so a person handles it.
    return wantsMore ? handOver(c, "change_after_close") : null;
  }

  if (verdict === "abuse") {
    c.stage = "closed";
    c.pending = null;
    return guardReply("abuse", c.language, deps.opsContact);
  }
  if (verdict === "opt_out_unclear") {
    c.askedToStop = true;
    return guardReply("opt_out_unclear", c.language, deps.opsContact);
  }
  if (c.askedToStop) {
    c.askedToStop = false;
    if (answer === "no") return ask(c, c.question);
  }
  if (verdict === "discount") {
    // The reply asks "deliver or return?", so an earlier request can't be confirmed by the next yes.
    c.pending = null;
    c.when = {};
    c.question = { key: "deliverOrReturn" };
    return guardReply("discount", c.language, deps.opsContact);
  }

  if (c.pending && answer === "yes") return write(c, c.pending, now, deps);

  const intent = readIntent(message, now);
  const hasWhen = Boolean(intent.when.date || intent.when.slot);
  const wantsSomething = intent.reattempt || intent.prepaid || intent.rto || hasWhen;

  const draft = readAddress(c, message, wantsSomething);
  if (draft) {
    if (hasWritten(c, "address")) return handOver(c, "address_changed_again");
    c.address = draft;
    c.needsAddress = true;
    c.missed = 0;
    return nextForAddress(c, deps);
  }

  if (intent.rto && (hasWhen || intent.prepaid || intent.reattempt)) {
    // Mixed signals, and a return can't be undone.
    c.pending = null;
    return missed(c, { key: "deliverOrReturn" });
  }
  if (intent.rto) {
    return confirm(c, { kind: "rto", reason: intent.notOrdered ? "Customer says not ordered" : "Customer refused" });
  }
  if (hasWhen) c.when = { ...c.when, ...intent.when };
  if (intent.prepaid && !hasWritten(c, "prepaid")) return confirm(c, { kind: "prepaid" });
  if (c.pending && answer === "no" && !wantsSomething) {
    const { kind } = c.pending;
    c.pending = null;
    if (kind === "reattempt") c.when = {};
    if (kind === "address") return missed(c, { key: "whatToChange" });
    return missed(c, kind === "reattempt" ? { key: "askWhen" } : defaultQuestion(c));
  }
  if (c.needsAddress && !hasWritten(c, "address") && !c.pending) return missed(c, addressQuestion(c), !wantsSomething && answer === null);
  if (hasWhen || intent.reattempt) {
    c.missed = 0;
    return nextForSlot(c, now);
  }
  // Includes "yes, but call me first": a plain yes is still needed before anything is written.
  if (answer !== null || (c.pending && saysYes(message))) return missed(c, c.question);
  return missed(c, c.question, true);
}

/** The updated address when this message adds to it, otherwise null. */
function readAddress(c: Conversation, message: string, wantsSomething: boolean): AddressDraft | null {
  const missing = missingFields(c.address);
  let asked: AddressField | undefined;
  if (c.needsAddress && !wantsSomething && !c.pending) {
    // Only take an unlabelled answer for a landmark when that is what is left to ask.
    if (missing.length === 1) asked = missing[0];
    else if (c.address.line1 && missing.includes("landmark")) asked = "landmark";
  }
  const read = applyReply(emptyDraft, message, asked);
  const found = read.line1 || read.pincode || (c.needsAddress && (read.landmark || read.rejectedPincode));
  if (!found) return null;
  return applyReply(c.address, message, asked);
}

async function nextForAddress(c: Conversation, deps: FlowDeps): Promise<string> {
  c.pending = null;
  const { line1, landmark, pincode, rejectedPincode } = c.address;

  if (rejectedPincode) return badPincode(c, "badPincode", rejectedPincode);
  if (pincode) {
    // Indian pincodes start with the region. The TMS address needs a city, and only the old one is known.
    if (pincode.slice(0, 2) !== c.oldPincode.slice(0, 2)) return handOver(c, "different_city");
    let served: boolean;
    try {
      served = await deps.tms.isServiceable(pincode);
    } catch {
      return handOver(c, "pincode_check_failed");
    }
    if (!served) {
      c.address = { ...c.address, pincode: null };
      return badPincode(c, "notServed", pincode);
    }
  }
  if (!line1 || !landmark || !pincode) return askNext(c, addressQuestion(c));
  return confirm(c, { kind: "address", address: { line1, landmark, city: c.city, pincode } });
}

function badPincode(c: Conversation, key: "badPincode" | "notServed", pincode: string): string {
  c.badPincodes++;
  if (c.badPincodes >= MAX_BAD_PINCODES) return handOver(c, "pincode_not_accepted");
  c.question = { key: "askPincode" };
  return say(key, c.language, { pincode });
}

function addressQuestion(c: Conversation): Question {
  const missing = missingFields(c.address);
  if (missing.length === 3) return { key: "askAddress" };
  return { key: missing[0] === "line1" ? "askLine1" : missing[0] === "landmark" ? "askLandmark" : "askPincode" };
}

function nextForSlot(c: Conversation, now: Date): string {
  c.pending = null;
  const { date, slot } = c.when;
  if (!date || !slot) return askNext(c, { key: date ? "askSlot" : slot ? "askDay" : "askWhen" });
  const offer = bookableSlot(date, slot, now);
  c.when = { date: offer.date, slot };
  return confirm(c, { kind: "reattempt", date: offer.date, slot }, offer.changed);
}

function confirm(c: Conversation, request: Request, changed = false): string {
  c.missed = 0;
  c.pending = request;
  switch (request.kind) {
    case "reattempt":
      return askNext(c, { key: changed ? "offerInstead" : "confirmSlot", when: { date: request.date, slot: request.slot } });
    case "address":
      return askNext(c, { key: "confirmAddress", values: { ...request.address } });
    case "prepaid":
      return askNext(c, { key: "confirmPrepaid" });
    case "rto":
      return askNext(c, { key: "confirmRto" });
  }
}

async function write(c: Conversation, request: Request, now: Date, { tms, save }: FlowDeps): Promise<string> {
  if (request.kind === "reattempt") {
    // The customer may have taken hours to say yes, so the slot may be gone.
    const offer = bookableSlot(request.date, request.slot, now);
    if (offer.changed) return nextForSlot(c, now);
  }
  // One key per kind of write, and each kind is written once per conversation. So a retry,
  // even after a crash, can never book a second re-attempt.
  const key = `${c.id}-${request.kind}`;
  c.saving = request.kind;
  save?.(c);
  try {
    if (request.kind === "reattempt") await tms.bookReattempt(c.awb, { date: request.date, slot: request.slot }, key);
    if (request.kind === "address") await tms.updateAddress(c.awb, request.address, key);
    if (request.kind === "prepaid") await tms.switchToPrepaid(c.awb, key);
    if (request.kind === "rto") await tms.markRto(c.awb, request.reason, key);
  } catch {
    // It may or may not have been saved. `pending` stays, so the desk can see what was asked for.
    c.saving = null;
    return handOver(c, `${request.kind}_not_saved`);
  }
  c.saving = null;
  c.pending = null;
  c.missed = 0;
  c.writes.push({ request, at: now.getTime() });

  if (request.kind === "reattempt") {
    c.stage = "done";
    return say("doneSlot", c.language, slotValues(request.date, request.slot, c.language));
  }
  if (request.kind === "rto") {
    c.stage = "done";
    return say("doneRto", c.language);
  }
  const done = say(request.kind === "address" ? "doneAddress" : "donePrepaid", c.language);
  const addressLeft = c.needsAddress && !hasWritten(c, "address");
  return `${done} ${addressLeft ? askNext(c, addressQuestion(c)) : nextForSlot(c, now)}`;
}

function hasWritten(c: Conversation, kind: Request["kind"]): boolean {
  return c.writes.some(({ request }) => request.kind === kind);
}

/** Asks again after a message that got no further, or hands over when that keeps happening. */
function missed(c: Conversation, question: Question, offTopic = false): string {
  c.missed++;
  if (c.missed >= MAX_MISSED) return handOver(c, "not_understood");
  const text = askNext(c, question);
  return offTopic ? `${say("redirect", c.language)} ${text}` : text;
}

function handOver(c: Conversation, reason: string): string {
  c.stage = "ops";
  c.opsReason = reason;
  return say("handover", c.language);
}

export function defaultQuestion(c: Conversation): Question {
  if (c.needsAddress && !hasWritten(c, "address")) return addressQuestion(c);
  if (c.reason === "COD_NOT_READY" && !hasWritten(c, "prepaid")) return { key: "payOrLater" };
  if (c.reason === "CUSTOMER_NOT_REACHABLE" || c.reason === "FUTURE_DELIVERY_REQUESTED") return { key: "askWhen" };
  return { key: "deliverOrReturn" };
}

export function askNext(c: Conversation, question: Question): string {
  c.question = question;
  return ask(c, question);
}

function ask(c: Conversation, { key, values, when }: Question): string {
  return say(key, c.language, { ...values, ...(when ? slotValues(when.date, when.slot, c.language) : {}) });
}

export function send(c: Conversation, now: Date, text: string, deskPerson?: string): void {
  c.lastSentAt = now.getTime();
  const at = now.getTime();
  c.log.push(deskPerson ? { from: "desk", text, at, by: deskPerson } : { from: "agent", text, at });
}
