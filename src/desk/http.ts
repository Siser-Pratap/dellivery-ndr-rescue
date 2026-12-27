import { createHash, timingSafeEqual } from "node:crypto";
import type { Desk } from "../conversation/desk.ts";
import type { Conversation } from "../conversation/flow.ts";
import { checkedInTms, DeskError, deskReply, finish, handBack, needsDesk, outcome, takeOver } from "../conversation/takeover.ts";
import type { ChatLink } from "../conversation/store.ts";
import { asset, HttpError, readJson, safely, sendAsset, sendJson, type Assets, type Handler } from "../http.ts";
import { metrics } from "./metrics.ts";

const MAX_LISTED = 200;
export const MIN_PASSWORD_LENGTH = 12;

export interface DeskScreenOptions {
  desk: Desk;
  /** Everyone on the desk shares it and signs in with their own name. Null turns sign-in off: made-up data only. */
  password: string | null;
  messageCost: number | null;
  /** Shown at the top of the screen. */
  notice: string | null;
}

/** Serves the desk screen and the API behind it. */
export function deskScreen(options: DeskScreenOptions): Handler {
  const { desk, password, messageCost, notice } = options;
  if (password !== null && password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`The desk password needs at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const assets: Assets = {
    "/": asset(new URL("./screen/index.html", import.meta.url), "text/html"),
    "/desk.css": asset(new URL("./screen/desk.css", import.meta.url), "text/css"),
    "/desk.js": asset(new URL("./screen/desk.js", import.meta.url), "text/javascript"),
  };

  return safely(async (req, res) => {
    const who = password === null ? "Demo desk" : signedInName(req.headers.authorization, password);
    if (!who) {
      res.setHeader("WWW-Authenticate", 'Basic realm="NDR desk: your name and the desk password", charset="UTF-8"');
      throw new HttpError(401, "Sign in with your name and the desk password.");
    }

    const url = new URL(req.url ?? "/", "http://desk");
    if (sendAsset(assets, req, res, url.pathname)) return;

    const [, api, resource, rawId, action, extra] = url.pathname.split("/");
    if (api !== "api" || extra !== undefined) throw new HttpError(404, "Not found.");

    if (resource === "links" && action === "copied" && req.method === "POST") {
      await readJson(req);
      const link = desk.link(decodeId(rawId));
      if (!link) throw new HttpError(404, "Chat link not found.");
      if (!desk.get(link.id) && !(await desk.canMessage(link))) {
        throw new HttpError(409, "Don't send this link: the customer asked us to stop, or the delivery problem is already closed.");
      }
      desk.markCopied(link, who);
      return sendJson(res, {});
    }
    if (resource !== "conversations") throw new HttpError(404, "Not found.");

    if (rawId === undefined && req.method === "GET") {
      const all = desk.all();
      const unopened = desk.unopenedLinks();
      const found = url.searchParams.get("filter") === "unopened" ? listLinks(unopened, url.searchParams) : list(all, url.searchParams);
      return sendJson(res, { me: who, notice, messageCost, metrics: metrics(all, messageCost), unopened: unopened.length, ...found });
    }
    const conversation = desk.get(decodeId(rawId));
    if (!conversation) throw new HttpError(404, "Conversation not found.");
    if (action === undefined && req.method === "GET") return sendJson(res, detail(conversation, desk.link(conversation.id)));
    if (action === undefined || req.method !== "POST") throw new HttpError(404, "Not found.");

    const body = await readJson(req);
    await desk.act(conversation.id, (c, now) => {
      switch (action) {
        case "take-over": return takeOver(c, who);
        case "reply": return deskReply(c, who, typeof body.text === "string" ? body.text : "", now);
        case "hand-back": return handBack(c, who, now);
        case "checked": return checkedInTms(c);
        case "finish": {
          const { result } = body;
          if (result !== "reattempt" && result !== "rto" && result !== "none") throw new HttpError(400, "Unknown result.");
          return finish(c, who, result, now);
        }
        default: throw new HttpError(404, "Not found.");
      }
    });
    sendJson(res, detail(conversation, desk.link(conversation.id)));
  });
}

/** The name from the browser's sign-in box, or null when the password is wrong or the name is blank. */
function signedInName(header: string | undefined, password: string): string | null {
  const encoded = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header ?? "")?.[1];
  if (!encoded) return null;
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return null;
  const hash = (text: string) => createHash("sha256").update(text).digest();
  if (!timingSafeEqual(hash(decoded.slice(colon + 1)), hash(password))) return null;
  return decoded.slice(0, colon).trim().slice(0, 60) || null;
}

function decodeId(raw: string | undefined): string {
  try {
    return decodeURIComponent(raw ?? "");
  } catch {
    throw new HttpError(404, "Conversation not found.");
  }
}

function found(params: URLSearchParams, ...numbers: string[]): boolean {
  const search = (params.get("search") ?? "").trim().toLowerCase();
  return numbers.some((number) => number.toLowerCase().includes(search));
}

function listLinks(links: ChatLink[], params: URLSearchParams) {
  const matches = links.filter(({ id, event }) => found(params, event.awb, id));
  // Links nobody has copied yet come first, then the most recent failed attempt.
  matches.sort((a, b) => Number(Boolean(a.copied)) - Number(Boolean(b.copied)) || b.event.attempted_at.localeCompare(a.event.attempted_at));
  const items = matches.slice(0, MAX_LISTED).map(({ id, token, copied, event }) => ({
    id, token, copied, awb: event.awb, customerName: event.customer.name, phone: event.customer.phone,
    reason: event.reason_code, attemptedAt: event.attempted_at,
  }));
  return { total: matches.length, links: items };
}

function list(all: Conversation[], params: URLSearchParams) {
  const filter = params.get("filter") ?? "all";
  const matches = all.filter((c) => {
    if (!found(params, c.awb, c.id)) return false;
    if (filter === "desk") return needsDesk(c);
    if (filter === "open") return c.stage === "open";
    if (filter === "finished") return !needsDesk(c) && c.stage !== "open";
    return true;
  });
  const lastAt = (c: Conversation) => c.log.at(-1)!.at;
  // Conversations nobody has picked up come first, longest wait at the top. The rest are newest first.
  const unclaimed = (c: Conversation) => needsDesk(c) && !c.takenBy;
  matches.sort((a, b) => Number(unclaimed(b)) - Number(unclaimed(a)) || (unclaimed(a) ? lastAt(a) - lastAt(b) : lastAt(b) - lastAt(a)));
  return { total: matches.length, items: matches.slice(0, MAX_LISTED).map(summary) };
}

function summary(c: Conversation) {
  const last = c.log.at(-1)!;
  return {
    id: c.id,
    awb: c.awb,
    customerName: c.customerName,
    brand: c.brand,
    city: c.city,
    stage: c.stage,
    needsDesk: needsDesk(c),
    opsReason: c.opsReason,
    takenBy: c.takenBy,
    outcome: outcome(c),
    last: { from: last.from, text: last.text.slice(0, 120), at: last.at },
  };
}

function detail(c: Conversation, link: ChatLink | undefined) {
  const { phone, codAmount, attemptNo, reason, language, oldLine1, oldPincode, pending, saving, writes, log } = c;
  return { ...summary(c), token: link?.token, phone, codAmount, attemptNo, reason, language, oldLine1, oldPincode, pending, saving, writes, log };
}
