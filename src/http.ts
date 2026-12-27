import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DeskError } from "./conversation/takeover.ts";

const MAX_BODY_BYTES = 10_000;

export type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
export type Assets = Record<string, { type: string; body: Buffer }>;

/** An error whose message is safe to show to whoever sent the request. */
export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

/** Adds the security headers and turns errors into replies. */
export function safely(handle: Handler): Handler {
  return async (req, res) => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    try {
      await handle(req, res);
    } catch (error) {
      if (res.headersSent) return void res.destroy();
      const status = error instanceof HttpError ? error.status : error instanceof DeskError ? 409 : 500;
      // Only the kind of error is logged: the message could quote customer details.
      if (status === 500) console.error("Request failed:", error instanceof Error ? error.name : "unknown error");
      sendJson(res, { error: status === 500 ? "Something went wrong. Please try again." : (error as Error).message }, status);
    }
  };
}

export function asset(url: URL, type: string) {
  return { type: `${type}; charset=utf-8`, body: readFileSync(url) };
}

/** Sends the page file at this path, or returns false when there is none. */
export function sendAsset(assets: Assets, req: IncomingMessage, res: ServerResponse, path: string): boolean {
  const file = Object.hasOwn(assets, path) ? assets[path] : undefined;
  if (!file || req.method !== "GET") return false;
  res.writeHead(200, { "Content-Type": file.type }).end(file.body);
  return true;
}

export function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
}

export async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  // Another site can't send this type without permission, so it can't act as a signed-in desk person.
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "Send JSON.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "That message is too long.");
    chunks.push(chunk);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof body === "object" && body !== null) return body as Record<string, unknown>;
  } catch {
    // Handled below.
  }
  throw new HttpError(400, "Send JSON.");
}
