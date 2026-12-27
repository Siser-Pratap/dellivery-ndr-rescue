import type { Desk } from "../conversation/desk.ts";
import { openingLanguage } from "../conversation/language.ts";
import type { ChatLink } from "../conversation/store.ts";
import { asset, HttpError, readJson, safely, sendAsset, sendJson, type Assets, type Handler } from "../http.ts";

const MAX_MESSAGE_LENGTH = 1000;
const MAX_MESSAGES_PER_MINUTE = 15;

/**
 * The customer's chat page. The secret in the link stands in for a sign-in. It sits after
 * the "#", which browsers never send, so it can't end up in server or proxy logs.
 */
export function chatPage(desk: Desk): Handler {
  const assets: Assets = {
    "/chat": asset(new URL("./page/index.html", import.meta.url), "text/html"),
    "/chat.css": asset(new URL("./page/chat.css", import.meta.url), "text/css"),
    "/chat.js": asset(new URL("./page/chat.js", import.meta.url), "text/javascript"),
  };
  /** Messages being handled now, by conversation. */
  const inProgress = new Map<string, number>();

  return safely(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://chat").pathname;
    if (sendAsset(assets, req, res, path)) return;

    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const link = token && desk.linkFor(token);
    if (!link) throw new HttpError(404, "This link isn't valid.");

    if (path === "/api/chat" && req.method === "GET") return sendJson(res, view(desk, link));
    if (req.method !== "POST") throw new HttpError(404, "Not found.");
    const body = await readJson(req);
    // Opening is a separate POST, so an app that previews the link can't start the conversation.
    if (path === "/api/chat/open") {
      desk.openLink(link);
      return sendJson(res, view(desk, link));
    }
    if (path !== "/api/chat/messages") throw new HttpError(404, "Not found.");

    const { id: messageId, text } = body;
    if (typeof text !== "string" || !text.trim() || typeof messageId !== "string" || !/^[\w-]{8,64}$/.test(messageId)) {
      throw new HttpError(400, "Write a message first.");
    }
    if (text.length > MAX_MESSAGE_LENGTH) throw new HttpError(413, "That message is too long.");
    const conversation = desk.get(link.id);
    if (!conversation) throw new HttpError(409, "Open the conversation first.");

    const waiting = inProgress.get(link.id) ?? 0;
    const since = Date.now() - 60_000;
    const recent = conversation.log.filter(({ from, at }) => from === "customer" && at > since).length;
    if (waiting + recent >= MAX_MESSAGES_PER_MINUTE) throw new HttpError(429, "Please wait a minute before sending more.");
    inProgress.set(link.id, waiting + 1);
    try {
      await desk.receive(link.id, text.trim(), messageId);
    } finally {
      const left = inProgress.get(link.id)! - 1;
      if (left) inProgress.set(link.id, left);
      else inProgress.delete(link.id);
    }
    sendJson(res, view(desk, link));
  });
}

/** Only what the customer may see: no desk names, reasons or stored details. */
function view(desk: Desk, link: ChatLink) {
  const c = desk.get(link.id);
  const { brand, customer, address } = link.event;
  return {
    brand,
    language: c?.language ?? openingLanguage(customer.preferred_language, address.city),
    canWrite: c ? c.stage !== "opted_out" : !desk.hasOptedOut(customer.phone),
    messages: (c?.log ?? []).map(({ from, text, at, id }) => ({ from: from === "customer" ? "customer" : "us", text, at, id })),
  };
}
