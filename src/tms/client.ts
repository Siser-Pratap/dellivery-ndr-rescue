import { RateLimiter, systemClock, type Clock } from "./rate-limiter.ts";
import type { AddressUpdate, NdrEvent, NdrPage, Reattempt } from "./types.ts";

// The TMS allows 30 requests a minute per key. Sweeps get 10, so they can never
// starve the writes and lookups that a customer is waiting on.
const SWEEP_PER_MINUTE = 10;
const INTERACTIVE_PER_MINUTE = 20;

const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 15_000;

/** Carries no response body: it could contain customer details that end up in logs. */
export class TmsError extends Error {
  status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = "TmsError";
    this.status = status;
  }
}

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  clock?: Clock;
}

interface RequestOptions {
  lane?: RateLimiter;
  method?: "GET" | "POST";
  body?: unknown;
  idempotencyKey?: string;
}

export class TmsClient {
  #baseUrl: string;
  #apiKey: string;
  #fetch: typeof fetch;
  #clock: Clock;
  #sweep: RateLimiter;
  #interactive: RateLimiter;

  constructor(options: TmsClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? fetch;
    this.#clock = options.clock ?? systemClock;
    this.#sweep = new RateLimiter(SWEEP_PER_MINUTE, 60_000, this.#clock);
    this.#interactive = new RateLimiter(INTERACTIVE_PER_MINUTE, 60_000, this.#clock);
  }

  async listOpenNdrs(page: number): Promise<NdrPage> {
    const path = `/v1/ndr?status=open&page=${page}&per_page=50`;
    return parseNdrPage(await this.#request(path, { lane: this.#sweep }));
  }

  getShipment(awb: string): Promise<unknown> {
    return this.#request(`/v1/shipments/${encodeURIComponent(awb)}`);
  }

  getPincode(pincode: string): Promise<unknown> {
    return this.#request(`/v1/pincodes/${encodeURIComponent(pincode)}`);
  }

  /** Whether the customer may be messaged about this shipment. The open feed still lists people who opted out. */
  async messagingState(awb: string): Promise<"ok" | "opted_out" | "closed"> {
    const shipment = fields(await this.getShipment(awb));
    if (typeof shipment.opted_out !== "boolean" || typeof shipment.status !== "string") {
      throw new TmsError("Unexpected shipment format", null);
    }
    return shipment.opted_out ? "opted_out" : shipment.status === "NDR" ? "ok" : "closed";
  }

  async isServiceable(pincode: string): Promise<boolean> {
    try {
      const body = await this.getPincode(pincode);
      if (typeof body === "object" && body !== null && "serviceable" in body && typeof body.serviceable === "boolean") {
        return body.serviceable;
      }
    } catch (error) {
      if (error instanceof TmsError && error.status === 404) return false;
      throw error;
    }
    throw new TmsError("Unexpected pincode format", null);
  }

  // Every write needs an idempotency key. Without one the TMS does not dedupe, and a
  // retried re-attempt can put the same shipment on a courier's run twice.
  //
  // When a key comes back with different details, the TMS answers 200 and keeps the first ones.
  // So every reply is checked, and a customer is never told about a change that wasn't saved.

  bookReattempt(awb: string, reattempt: Reattempt, idempotencyKey: string): Promise<unknown> {
    return this.#write(awb, "reattempt", reattempt, idempotencyKey, ({ next_attempt }) => {
      const saved = fields(next_attempt);
      return saved.date === reattempt.date && saved.slot === reattempt.slot;
    });
  }

  updateAddress(awb: string, address: AddressUpdate, idempotencyKey: string): Promise<unknown> {
    return this.#write(awb, "address", address, idempotencyKey, (shipment) => {
      const saved = fields(shipment.address);
      return (["line1", "landmark", "city", "pincode"] as const).every((name) => saved[name] === address[name]);
    });
  }

  switchToPrepaid(awb: string, idempotencyKey: string): Promise<unknown> {
    return this.#write(awb, "payment-mode", { mode: "prepaid" }, idempotencyKey, ({ payment_mode }) => String(payment_mode).startsWith("PREPAID"));
  }

  markRto(awb: string, reason: string, idempotencyKey: string): Promise<unknown> {
    return this.#write(awb, "rto", { reason }, idempotencyKey, ({ status }) => String(status).startsWith("RTO"));
  }

  optOut(awb: string, idempotencyKey: string): Promise<unknown> {
    return this.#write(awb, "opt-out", {}, idempotencyKey, ({ opted_out }) => opted_out === true);
  }

  async #write(
    awb: string,
    action: string,
    body: unknown,
    idempotencyKey: string,
    isSaved: (shipment: Record<string, unknown>) => boolean,
  ): Promise<unknown> {
    if (!idempotencyKey.trim()) throw new Error(`TMS ${action} needs an idempotency key`);
    const path = `/v1/shipments/${encodeURIComponent(awb)}/${action}`;
    const shipment = await this.#request(path, { method: "POST", body, idempotencyKey });
    if (!isSaved(fields(shipment))) throw new TmsError(`TMS ${action} was answered but not saved`, null);
    return shipment;
  }

  async #request(path: string, options: RequestOptions = {}): Promise<unknown> {
    const { lane = this.#interactive, method = "GET", body, idempotencyKey } = options;
    const headers: Record<string, string> = { Authorization: `Bearer ${this.#apiKey}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    for (let attempt = 1; ; attempt++) {
      await lane.acquire();
      let status: number | null = null;
      let waitMs = Math.min(500 * 2 ** (attempt - 1), 8_000);
      try {
        const response = await this.#fetch(this.#baseUrl + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        status = response.status;
        if (response.ok) return await response.json();
        await response.body?.cancel();
        if (status === 429) waitMs = retryAfterMs(response.headers.get("Retry-After"));
      } catch {
        // Network failure, timeout or an unreadable body: retry like a 5xx.
      }

      const retryable = status === null || status < 400 || status === 429 || status >= 500;
      if (!retryable || attempt === MAX_ATTEMPTS) {
        throw new TmsError(`TMS ${method} failed with ${status ?? "no response"} after ${attempt} attempt(s)`, status);
      }
      await this.#clock.sleep(waitMs);
    }
  }
}

function retryAfterMs(header: string | null): number {
  const seconds = Number(header);
  return header && Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 60_000;
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function parseNdrPage(body: unknown): NdrPage {
  const { data, next_page: nextPage } = fields(body);
  if (Array.isArray(data) && (nextPage === null || typeof nextPage === "number")) {
    return { events: data as NdrEvent[], nextPage };
  }
  throw new TmsError("Unexpected NDR page format", null);
}
