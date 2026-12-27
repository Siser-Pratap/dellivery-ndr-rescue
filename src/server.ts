import { setTimeout as delay } from "node:timers/promises";
import { app } from "./app.ts";
import { Desk } from "./conversation/desk.ts";
import { ConversationStore } from "./conversation/store.ts";
import { listen } from "./listen.ts";
import { TmsClient } from "./tms/client.ts";
import { NdrPoller } from "./tms/poller.ts";

const port = Number(process.env.PORT || 3000);
const SANDBOX_URL = "https://d2fx6o52qv8n2b.cloudfront.net";
const baseUrl = process.env.TMS_BASE_URL || SANDBOX_URL;
const apiKey = process.env.TMS_API_KEY;
const deskPassword = process.env.DESK_PASSWORD;

const SWEEP_PAUSE_MS = 60_000;
const SILENCE_CHECK_MS = 60_000;

const status = { polling: Boolean(apiKey), lastSweepAt: null as string | null, eventsSeen: 0 };

const tms = new TmsClient({ baseUrl, apiKey: apiKey ?? "" });
const store = new ConversationStore(process.env.DATABASE_PATH || "data/desk.db");
const desk = new Desk({ tms, opsContact: process.env.OPS_CONTACT || "" }, undefined, store);
const handle = app(
  desk,
  deskPassword
    ? {
        password: deskPassword,
        // Guests see every customer, so they are only let in while the TMS holds test data.
        guestPassword: baseUrl.replace(/\/+$/, "") === SANDBOX_URL ? process.env.GUEST_PASSWORD || null : null,
        messageCost: messageCost(process.env.MESSAGE_COST_INR),
        notice: (process.env.RENDER ? "TMS sandbox: chats are lost when this free server sleeps or restarts. " : "") + "Chat links aren't sent automatically. Copy them from Not started and send them to customers.",
      }
    : null,
);

listen(handle, { port, health: () => status });

if (!deskPassword) console.warn("DESK_PASSWORD is not set, so the desk screen is off");

setInterval(() => {
  desk.checkAllSilence().catch((error) => console.error("Silence check failed:", error instanceof Error ? error.name : "unknown error"));
}, SILENCE_CHECK_MS);

if (apiKey) {
  const poller = new NdrPoller(tms, (event) => {
    desk.invite(event);
    status.eventsSeen++;
  }, (open) => desk.syncOpen(open));
  for (;;) {
    try {
      const found = await poller.sweep();
      status.lastSweepAt = new Date().toISOString();
      console.log(`Sweep finished: ${found} new event(s)`);
    } catch (error) {
      console.error("Sweep failed:", error instanceof Error ? error.message : "unknown error");
    }
    await delay(SWEEP_PAUSE_MS);
  }
} else {
  console.warn("TMS_API_KEY is not set, so polling is off");
}

function messageCost(value: string | undefined): number | null {
  if (!value) return null;
  const cost = Number(value);
  if (!Number.isFinite(cost) || cost < 0) throw new Error("MESSAGE_COST_INR must be a number of rupees");
  return cost;
}
