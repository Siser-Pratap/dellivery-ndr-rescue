import type { TmsClient } from "./client.ts";
import type { NdrEvent } from "./types.ts";

/**
 * Sweeps the whole open NDR feed, because the webhook is known to drop events.
 * Seen ids live in memory only, so a restart reports every open event as new.
 */
export class NdrPoller {
  #client: Pick<TmsClient, "listOpenNdrs">;
  #onNew: (event: NdrEvent) => Promise<void> | void;
  #onSweep: (open: Set<string>) => void;
  #seen = new Set<string>();

  constructor(client: Pick<TmsClient, "listOpenNdrs">, onNew: (event: NdrEvent) => Promise<void> | void, onSweep: (open: Set<string>) => void = () => {}) {
    this.#onSweep = onSweep;
    this.#client = client;
    this.#onNew = onNew;
  }

  /** Returns how many new events were handed over. */
  async sweep(): Promise<number> {
    let found = 0;
    const open = new Set<string>();
    for (let page: number | null = 1; page !== null; ) {
      const { events, nextPage } = await this.#client.listOpenNdrs(page);
      for (const event of events) {
        open.add(event.ndr_id);
        if (this.#seen.has(event.ndr_id)) continue;
        await this.#onNew(event);
        // Marked only after a successful handover, so a failure is retried next sweep.
        this.#seen.add(event.ndr_id);
        found++;
      }
      page = nextPage;
    }
    // Only reached when every page was read.
    this.#onSweep(open);
    return found;
  }
}
