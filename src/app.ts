import { chatPage } from "./chat/http.ts";
import type { Desk } from "./conversation/desk.ts";
import { deskScreen, type DeskScreenOptions } from "./desk/http.ts";
import type { Handler } from "./http.ts";

/** The customer chat at /chat, and the desk screen everywhere else. Null leaves the desk screen off. */
export function app(desk: Desk, screenOptions: Omit<DeskScreenOptions, "desk"> | null): Handler {
  const chat = chatPage(desk);
  const screen = screenOptions && deskScreen({ desk, ...screenOptions });
  return async (req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    if (/^\/(api\/)?chat(\/|\.|$)/.test(path)) return chat(req, res);
    if (screen) return screen(req, res);
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Not found." }));
  };
}
