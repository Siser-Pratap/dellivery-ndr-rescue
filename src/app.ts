import { chatPage } from "./chat/http.ts";
import type { Desk } from "./conversation/desk.ts";
import { GuestDesks } from "./demo/guests.ts";
import { deskScreen, type DeskScreenOptions } from "./desk/http.ts";
import type { Handler } from "./http.ts";

/** The customer chat at /chat, and the desk screen everywhere else. Null leaves the desk screen off. */
export function app(desk: Desk, screenOptions: Omit<DeskScreenOptions, "desk" | "guests"> | null): Handler {
  const guests = new GuestDesks();
  const chat = chatPage((token) => (desk.linkFor(token) ? desk : guests.withLink(token)));
  const screen = screenOptions && deskScreen({ desk, guests, ...screenOptions });
  return async (req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    if (/^\/(api\/)?chat(\/|\.|$)/.test(path)) return chat(req, res);
    if (screen) return screen(req, res);
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Not found." }));
  };
}
