import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { TmsClient } from "./tms/client.ts";
import { NdrPoller } from "./tms/poller.ts";

const port = Number(process.env.PORT || 3000);
const baseUrl = process.env.TMS_BASE_URL || "https://d2fx6o52qv8n2b.cloudfront.net";
const apiKey = process.env.TMS_API_KEY;

const SWEEP_PAUSE_MS = 60_000;

const status = { polling: Boolean(apiKey), lastSweepAt: null as string | null, eventsSeen: 0 };

createServer((req, res) => {
  const found = req.method === "GET" && req.url === "/health";
  res.writeHead(found ? 200 : 404, { "Content-Type": "application/json" });
  res.end(JSON.stringify(found ? { ok: true, ...status } : { error: "not_found" }));
}).listen(port, () => console.log(`Listening on port ${port}`));

if (apiKey) {
  const poller = new NdrPoller(new TmsClient({ baseUrl, apiKey }), () => {
    // Conversations will start here.
    status.eventsSeen++;
  });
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
