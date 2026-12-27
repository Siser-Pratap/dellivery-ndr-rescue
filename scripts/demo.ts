// Opens the desk screen with made-up customers and a stand-in TMS. Run with:
//   npm run demo
// Nothing is saved or sent, so it is safe to click anything. With DESK_PASSWORD set it asks for
// a sign-in and accepts connections from other computers. render.yaml uses that to put it online.
import { app } from "../src/app.ts";
import { DEMO_MESSAGE_COST_INR, DEMO_NOTICE, demoDesk } from "../src/demo/desk.ts";
import { listen } from "../src/listen.ts";

const desk = await demoDesk();
setInterval(() => void desk.checkAllSilence(), 60_000);

const port = Number(process.env.PORT || 3000);
const password = process.env.DESK_PASSWORD || null;
if (process.env.RENDER && !password) throw new Error("Set DESK_PASSWORD before putting the demo online");
const handle = app(desk, {
  password,
  guestPassword: process.env.GUEST_PASSWORD || null,
  messageCost: DEMO_MESSAGE_COST_INR,
  notice: DEMO_NOTICE,
});
// Without a sign-in it is reachable from this computer only.
listen(handle, { port, ...(password === null && { host: "127.0.0.1" }) });
console.log(`Desk demo: http://localhost:${port}`);
