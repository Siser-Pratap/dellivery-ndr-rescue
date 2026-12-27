import type { Desk } from "../conversation/desk.ts";
import { demoDesk } from "./desk.ts";

const MAX_DESKS = 50;
const SILENCE_CHECK_MS = 60_000;

/**
 * One demo desk per guest, in memory only. Guests can try everything without seeing real
 * customers or each other. The one unused for longest goes first when there are too many.
 */
export class GuestDesks {
  #desks = new Map<string, Promise<Desk>>();
  #ready = new Map<string, Desk>();

  constructor() {
    setInterval(() => {
      for (const desk of this.#ready.values()) void desk.checkAllSilence();
    }, SILENCE_CHECK_MS).unref();
  }

  get(id: string): Promise<Desk> {
    const known = this.#desks.get(id);
    // Put back at the end, so the first one is always the one unused for longest.
    if (known) this.#desks.delete(id);
    const desk = known ?? demoDesk().then((made) => {
      if (this.#desks.has(id)) this.#ready.set(id, made);
      return made;
    });
    this.#desks.set(id, desk);
    if (this.#desks.size > MAX_DESKS) this.#drop(this.#desks.keys().next().value!);
    return desk;
  }

  /** The guest desk that a chat link belongs to. */
  withLink(token: string): Desk | undefined {
    return [...this.#ready.values()].find((desk) => desk.linkFor(token));
  }

  #drop(id: string): void {
    this.#desks.delete(id);
    this.#ready.delete(id);
  }
}
