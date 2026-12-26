// Answers the open TMS questions in docs/discovery-note.md against the sandbox.
// Uses fresh test NDRs only. Run with: npm run probe
import { setTimeout as delay } from "node:timers/promises";
import { RateLimiter } from "../src/tms/rate-limiter.ts";

const baseUrl = process.env.TMS_BASE_URL?.replace(/\/+$/, "");
const apiKey = process.env.TMS_API_KEY;
if (!baseUrl || !apiKey) throw new Error("Set TMS_BASE_URL and TMS_API_KEY in .env first");

// Just under the TMS limit of 30 a minute. The scenarios below share it.
const limiter = new RateLimiter(28);
const run = Date.now().toString(36);

type Reply = { status: number; body: any };

async function call(method: string, path: string, body?: unknown, key?: string): Promise<Reply> {
  for (let attempt = 1; attempt <= 6; attempt++) {
    await limiter.acquire();
    const response = await fetch(baseUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key ? { "Idempotency-Key": `${run}-${key}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (response && response.status < 500 && response.status !== 429) {
      const text = await response.text();
      try {
        return { status: response.status, body: JSON.parse(text) };
      } catch {
        return { status: response.status, body: text };
      }
    }
    await delay(response?.status === 429 ? Number(response.headers.get("Retry-After") ?? 60) * 1000 : 500 * attempt);
  }
  throw new Error(`${method} ${path} kept failing`);
}

/** The next `count` allowed re-attempt dates in IST, skipping Sundays. */
function dates(count: number): string[] {
  const out: string[] = [];
  for (let offset = 1; out.length < count; offset++) {
    const day = new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000);
    if (day.getUTCDay() !== 0) out.push(day.toISOString().slice(0, 10));
  }
  return out;
}

function findAwb(value: any): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (typeof value.awb === "string") return value.awb;
  return Object.values(value).map(findAwb).find(Boolean);
}

async function scenario(name: string, reason: string, steps: (path: string) => Promise<Reply[]>) {
  const lines = [`\n## ${name}`];
  try {
    const created = await call("POST", "/v1/sandbox/ndr", {
      reason_code: reason,
      language: "en",
      customer_name: "Test Customer",
    });
    const awb = findAwb(created.body);
    if (!awb) throw new Error(`No awb in reply: ${created.status} ${JSON.stringify(created.body)}`);
    const path = `/v1/shipments/${awb}`;
    const replies = await steps(path);
    replies.push(await call("GET", path));
    lines.push(...replies.map((r, i) => `${i + 1}. ${r.status} ${JSON.stringify(r.body)}`));
  } catch (error) {
    lines.push(`FAILED: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
  console.log(lines.join("\n"));
}

const [first, second] = dates(2) as [string, string];
const address = { line1: "Flat 1, Test Apartments", landmark: "Test Bank", city: "Bengaluru", pincode: "560038" };

// Scenarios use separate shipments, so they can run together. Steps within one are ordered.
await Promise.all([
  call("GET", "/v1/ndr?status=open&page=1&per_page=1").then(({ status, body }) =>
    console.log(`\n## NDR page fields\n${status} ${Object.keys(body).join(", ")}`),
  ),
  ...["560038", "999999"].map((pincode) =>
    call("GET", `/v1/pincodes/${pincode}`).then(({ status, body }) =>
      console.log(`\n## Pincode ${pincode}\n${status} ${JSON.stringify(body)}`),
    ),
  ),
  scenario("Idempotency key reused: same details, then different", "CUSTOMER_NOT_REACHABLE", async (path) => [
    await call("POST", `${path}/reattempt`, { date: first, slot: "morning" }, "reuse"),
    await call("POST", `${path}/reattempt`, { date: first, slot: "morning" }, "reuse"),
    await call("POST", `${path}/reattempt`, { date: second, slot: "evening" }, "reuse"),
  ]),
  scenario("Slot changed after confirming, with a new key", "CUSTOMER_NOT_REACHABLE", async (path) => [
    await call("POST", `${path}/reattempt`, { date: first, slot: "morning" }, "slot-1"),
    await call("POST", `${path}/reattempt`, { date: second, slot: "evening" }, "slot-2"),
  ]),
  scenario("Address update, then a re-attempt", "ADDRESS_ISSUE", async (path) => [
    await call("POST", `${path}/address`, address, "address"),
    await call("GET", path),
    await call("POST", `${path}/reattempt`, { date: first, slot: "morning" }, "address-slot"),
  ]),
  scenario("Prepaid switch, then a re-attempt", "COD_NOT_READY", async (path) => [
    await call("POST", `${path}/payment-mode`, { mode: "prepaid" }, "prepaid"),
    await call("GET", path),
    await call("POST", `${path}/reattempt`, { date: first, slot: "morning" }, "prepaid-slot"),
  ]),
]);
