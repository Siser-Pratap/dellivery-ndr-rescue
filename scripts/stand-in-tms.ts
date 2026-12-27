import type { Tms } from "../src/conversation/flow.ts";
import type { NdrEvent } from "../src/tms/types.ts";

export interface RecordedWrite {
  action: string;
  key: string;
  body: unknown;
}

/** An in-memory TMS for evals, tests and trying the agent. The real one may behave differently. */
export class StandInTms implements Tms {
  writes: RecordedWrite[] = [];
  /** Actions that should fail, such as "reattempt" or "pincode". */
  failing = new Set<string>();

  /** Shipments the TMS already knows as opted out or closed. */
  states = new Map<string, "opted_out" | "closed">();

  async messagingState(awb: string): Promise<"ok" | "opted_out" | "closed"> {
    if (this.failing.has("state")) throw new Error("stand-in failure");
    return this.states.get(awb) ?? "ok";
  }
  async isServiceable(pincode: string): Promise<boolean> {
    if (this.failing.has("pincode")) throw new Error("stand-in failure");
    return !pincode.endsWith("999");
  }
  bookReattempt = (_: string, body: unknown, key: string) => this.#write("reattempt", body, key);
  updateAddress = (_: string, body: unknown, key: string) => this.#write("address", body, key);
  switchToPrepaid = (_: string, key: string) => this.#write("prepaid", {}, key);
  markRto = (_: string, reason: string, key: string) => this.#write("rto", { reason }, key);
  optOut = (_: string, key: string) => this.#write("opt_out", {}, key);

  async #write(action: string, body: unknown, key: string): Promise<unknown> {
    await new Promise((resolve) => setImmediate(resolve));
    if (this.failing.has(action)) throw new Error("stand-in failure");
    this.writes.push({ action, key, body });
    return {};
  }
}

const PINCODES: Record<string, string> = {
  Mumbai: "400013", Delhi: "110033", Bengaluru: "560001", Jaipur: "302001", Pune: "411001",
  Coimbatore: "641001", Lucknow: "226001", Hyderabad: "500001", Chennai: "600001", Patna: "800001",
};

export function testEvent(id: string, reason: string, city = "Mumbai", language: string | null = null, brand = "Plum"): NdrEvent {
  return {
    ndr_id: id, awb: `AWB-${id}`, brand, reason_code: reason, courier_remark: "", attempt_no: 1,
    attempted_at: "2026-12-21T06:00:00Z", payment_mode: "COD", cod_amount: 499,
    customer: { name: "Test Customer", phone: "", preferred_language: language },
    address: { line1: "1, Test Nagar", city, pincode: PINCODES[city] ?? "400013" },
    items: [],
  };
}
