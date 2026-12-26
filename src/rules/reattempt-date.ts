import type { Slot } from "../tms/types.ts";

// The TMS takes re-attempts from today to 3 days ahead in IST, and never on a Sunday.
const MAX_DAYS_AHEAD = 3;
const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 3_600_000;

export type DateCheck =
  | { ok: true; date: string }
  | { ok: false; reason: "sunday" | "too_late" | "past"; offer: string };

/** The YYYY-MM-DD date in IST, `days` after today. */
export function istDate(now: Date, days = 0): string {
  return new Date(now.getTime() + IST_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}

export function allowedDates(now: Date): string[] {
  const window = Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, days) => istDate(now, days));
  return window.filter((date) => !isSunday(date));
}

/** Checks the date a customer asked for, and picks one to offer instead if it can't be booked. */
export function checkReattemptDate(date: string, now: Date): DateCheck {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toJSON()?.slice(0, 10) !== date) {
    throw new RangeError("Expected a real YYYY-MM-DD date");
  }
  const allowed = allowedDates(now);
  const first = allowed[0]!;
  const last = allowed.at(-1)!;
  if (allowed.includes(date)) return { ok: true, date };
  if (date < istDate(now)) return { ok: false, reason: "past", offer: first };
  // Monday, unless Sunday is the last day of the window. Then Monday can't be booked and Saturday can.
  if (isSunday(date)) return { ok: false, reason: "sunday", offer: allowed.find((day) => day > date) ?? last };
  return { ok: false, reason: "too_late", offer: last };
}

// Assumed: the TMS docs don't give slot times.
const SLOT_ENDS_HOUR: Record<Slot, number> = { morning: 12, afternoon: 17, evening: 21 };

/** Like checkReattemptDate, but also moves a slot that is already over today to the next allowed day. */
export function bookableSlot(date: string, slot: Slot, now: Date): { date: string; changed: boolean } {
  const check = checkReattemptDate(date, now);
  const day = check.ok ? check.date : check.offer;
  const hour = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
  if (day === istDate(now) && hour >= SLOT_ENDS_HOUR[slot]) {
    return { date: allowedDates(now).find((other) => other > day)!, changed: true };
  }
  return { date: day, changed: !check.ok };
}

function isSunday(date: string): boolean {
  return new Date(date).getUTCDay() === 0;
}
