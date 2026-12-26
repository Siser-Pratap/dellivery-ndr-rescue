import { setTimeout as delay } from "node:timers/promises";

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<unknown>;
}

export const systemClock: Clock = { now: Date.now, sleep: (ms) => delay(ms) };

/** Allows at most `limit` calls in any rolling window. Callers are served in order. */
export class RateLimiter {
  #sent: number[] = [];
  #queue: Promise<void> = Promise.resolve();
  #limit: number;
  #windowMs: number;
  #clock: Clock;

  constructor(limit: number, windowMs = 60_000, clock: Clock = systemClock) {
    this.#limit = limit;
    this.#windowMs = windowMs;
    this.#clock = clock;
  }

  acquire(): Promise<void> {
    const turn = this.#queue.then(() => this.#take());
    this.#queue = turn.catch(() => {});
    return turn;
  }

  async #take(): Promise<void> {
    for (;;) {
      const now = this.#clock.now();
      this.#sent = this.#sent.filter((at) => now - at < this.#windowMs);
      const oldest = this.#sent[0];
      if (oldest === undefined || this.#sent.length < this.#limit) {
        this.#sent.push(now);
        return;
      }
      await this.#clock.sleep(oldest + this.#windowMs - now);
    }
  }
}
