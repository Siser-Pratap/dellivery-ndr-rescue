import type { Desk } from "../conversation/desk.ts";
import { openingLanguage } from "../conversation/language.ts";
import type { ChatLink } from "../conversation/store.ts";
import { guard } from "../rules/guard.ts";
import { asset, HttpError, readJson, safely, sendAsset, sendJson, type Assets, type Handler } from "../http.ts";

const MAX_MESSAGE_LENGTH = 1000;
const MAX_MESSAGES_PER_MINUTE = 15;
/** How long a request waits for the agent's answer. A slower one shows up when the page next refreshes. */
const REPLY_WAIT_MS = 1500;

interface Waiting {
  id: string;
  text: string;
  at: number;
}

/**
 * The customer's chat page. The secret in the link stands in for a sign-in. It sits after
 * the "#", which browsers never send, so it can't end up in server or proxy logs.
 */
export function chatPage(deskWithLink: (token: string) => Desk | undefined): Handler {
  const assets: Assets = {
    "/chat": asset(new URL("./page/index.html", import.meta.url), "text/html"),
    "/chat.css": asset(new URL("./page/chat.css", import.meta.url), "text/css"),
    "/chat.js": asset(new URL("./page/chat.js", import.meta.url), "text/javascript"),
  };
  /** Messages being handled now, by link. */
  const inProgress = new Map<string, Waiting[]>();

  return safely(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://chat").pathname;
    if (sendAsset(assets, req, res, path)) return;

    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const desk = token ? deskWithLink(token) : undefined;
    const link = token && desk?.linkFor(token);
    if (!desk || !link) throw new HttpError(404, "This link isn't valid.");
    const show = (link: ChatLink) => view(desk, link, inProgress.get(link.token) ?? []);

    if (path === "/api/chat" && req.method === "GET") return sendJson(res, show(link));
    if (req.method !== "POST") throw new HttpError(404, "Not found.");
    const body = await readJson(req);
    // Opening is a separate POST, so an app that previews the link can't start the conversation.
    if (path === "/api/chat/open") {
      await desk.openLink(link);
      return sendJson(res, show(link));
    }
    if (path !== "/api/chat/messages") throw new HttpError(404, "Not found.");

    const { id: messageId, text } = body;
    if (typeof text !== "string" || !text.trim() || typeof messageId !== "string" || !/^[\w-]{8,64}$/.test(messageId)) {
      throw new HttpError(400, "Write a message first.");
    }
    if (text.length > MAX_MESSAGE_LENGTH) throw new HttpError(413, "That message is too long.");
    const conversation = desk.get(link.id);
    if (!conversation || desk.hasEnded(link)) throw new HttpError(409, "This conversation isn't open.");

    const waiting = inProgress.get(link.token) ?? [];
    // The page tries again after a lost connection, perhaps while the first try is still going.
    if (waiting.some(({ id }) => id === messageId)) return sendJson(res, show(link));
    const since = Date.now() - 60_000;
    const recent = conversation.log.filter(({ from, at }) => from === "customer" && at > since).length;
    // STOP always gets through, however many messages came before it.
    const isStop = conversation.stage !== "opted_out" && guard(text) === "opt_out";
    if (!isStop && waiting.length + recent >= MAX_MESSAGES_PER_MINUTE) {
      throw new HttpError(429, "Please wait a minute before sending more.");
    }
    inProgress.set(link.token, [...waiting, { id: messageId, text: text.trim(), at: Date.now() }]);
    let answered = false;
    const reply = desk.receive(link.id, text.trim(), messageId).finally(() => {
      answered = true;
      const left = inProgress.get(link.token)!.filter(({ id }) => id !== messageId);
      if (left.length) inProgress.set(link.token, left);
      else inProgress.delete(link.token);
    });
    const { promise: waited, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, REPLY_WAIT_MS);
    await Promise.race([reply, waited]).finally(() => clearTimeout(timer));
    if (!answered) {
      reply.catch((error) => console.error("Late reply failed:", error instanceof Error ? error.name : "unknown error"));
    }
    sendJson(res, show(link));
  });
}

/** Only what the customer may see: no desk names, reasons or stored details. */
function view(desk: Desk, link: ChatLink, waiting: Waiting[]) {
  const c = desk.get(link.id);
  const { brand, customer, address } = link.event;
  const ended = desk.hasEnded(link);
  const log = ended ? [] : (c?.log ?? []);
  const logged = new Set(log.map(({ id }) => id));
  return {
    brand,
    language: c?.language ?? openingLanguage(customer.preferred_language, address.city),
    ended,
    canWrite: !ended && (c ? c.stage !== "opted_out" : !desk.hasOptedOut(customer.phone)),
    /** The agent is still working on an answer. */
    working: waiting.length > 0,
    messages: [
      ...log.map(({ from, text, at, id }) => ({ from: from === "customer" ? "customer" : "us", text, at, id })),
      ...waiting.filter(({ id }) => !logged.has(id)).map(({ id, text, at }) => ({ from: "customer", text, at, id })),
    ],
  };
}
