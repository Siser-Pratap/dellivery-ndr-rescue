// Opens the desk screen with made-up customers and a stand-in TMS. Run with:
//   npm run demo
// Nothing is saved or sent, so it is safe to click anything. With DESK_PASSWORD set it asks for
// a sign-in and accepts connections from other computers. render.yaml uses that to put it online.
import { app } from "../src/app.ts";
import { Desk } from "../src/conversation/desk.ts";
import { deskReply, finish, takeOver } from "../src/conversation/takeover.ts";
import { listen } from "../src/listen.ts";
import { StandInTms, testEvent } from "./stand-in-tms.ts";

const NR = "CUSTOMER_NOT_REACHABLE";
const MINUTE = 60_000;
const MESSAGE_COST_INR = 0.8;

interface Story {
  name: string;
  reason: string;
  city: string;
  brand: string;
  amount: number;
  minutesAgo: number;
  /** Customer messages, five minutes apart. */
  says: string[];
  failing?: string;
  then?: "silence" | "desk_booked" | "desk_talking" | "unopened";
}

const STORIES: Story[] = [
  { name: "Asha Verma", reason: NR, city: "Delhi", brand: "Plum", amount: 649, minutesAgo: 175, says: ["kal shaam ko aa jao", "haan"] },
  { name: "Rahul Deshmukh", reason: "ADDRESS_ISSUE", city: "Pune", brand: "Boat", amount: 1299, minutesAgo: 160, says: ["House 9, Gandhi Road, near SBI ATM, 411021", "yes", "tomorrow morning", "yes"] },
  { name: "Karthik S", reason: NR, city: "Chennai", brand: "Mamaearth", amount: 520, minutesAgo: 150, says: ["நாளை மாலை", "ஆம்"] },
  { name: "Sunita Yadav", reason: "CUSTOMER_REFUSED", city: "Lucknow", brand: "Plum", amount: 899, minutesAgo: 140, says: ["मैंने यह ऑर्डर नहीं किया", "हाँ"] },
  { name: "Imran Shaikh", reason: "COD_NOT_READY", city: "Mumbai", brand: "Boat", amount: 2199, minutesAgo: 130, says: ["I will pay online", "yes", "tomorrow evening", "yes"] },
  { name: "Neha Gupta", reason: NR, city: "Jaipur", brand: "Sugar", amount: 749, minutesAgo: 170, says: [], then: "silence" },
  { name: "Vikram Rao", reason: "ADDRESS_ISSUE", city: "Hyderabad", brand: "Boat", amount: 1799, minutesAgo: 95, says: ["Flat 12, Lake View Apartments, near City Mall, 560034"] },
  { name: "Pooja Nair", reason: "COD_NOT_READY", city: "Bengaluru", brand: "Mamaearth", amount: 430, minutesAgo: 80, says: ["give me 20% discount then I will take it", "deliver tomorrow afternoon", "yes"] },
  { name: "Manoj Kumar", reason: NR, city: "Patna", brand: "Sugar", amount: 999, minutesAgo: 70, says: ["STOP"] },
  { name: "Divya Iyer", reason: "FUTURE_DELIVERY_REQUESTED", city: "Coimbatore", brand: "Plum", amount: 610, minutesAgo: 60, says: ["tomorrow evening", "yes"], failing: "reattempt" },
  { name: "Arjun Mehta", reason: "CUSTOMER_REFUSED", city: "Mumbai", brand: "Sugar", amount: 1150, minutesAgo: 55, says: ["the box was open last time", "I want to talk to someone"], then: "desk_booked" },
  { name: "Farah Khan", reason: NR, city: "Delhi", brand: "Mamaearth", amount: 380, minutesAgo: 40, says: ["mera bhai le lega kya", "office mein hoon"], then: "desk_talking" },
  { name: "Suresh Pillai", reason: "FUTURE_DELIVERY_REQUESTED", city: "Chennai", brand: "Boat", amount: 1499, minutesAgo: 18, says: ["tomorrow"] },
  { name: "Ritika Sharma", reason: NR, city: "Jaipur", brand: "Plum", amount: 560, minutesAgo: 6, says: [] },
  { name: "Meera Joshi", reason: "ADDRESS_ISSUE", city: "Pune", brand: "Sugar", amount: 845, minutesAgo: 4, says: [], then: "unopened" },
  { name: "Anil Tiwari", reason: NR, city: "Lucknow", brand: "Boat", amount: 1599, minutesAgo: 3, says: [], then: "unopened" },
  { name: "Lakshmi R", reason: "COD_NOT_READY", city: "Chennai", brand: "Plum", amount: 720, minutesAgo: 2, says: [], then: "unopened" },
];

let ago = 0;
const tms = new StandInTms();
const desk = new Desk({ tms, opsContact: "the Dellivery desk" }, () => new Date(Date.now() - ago));

for (const [index, story] of STORIES.entries()) {
  const id = `DEMO-${String(index + 1).padStart(3, "0")}`;
  const event = testEvent(id, story.reason, story.city, null, story.brand);
  ago = story.minutesAgo * MINUTE;
  event.customer = { name: story.name, phone: `(made-up number ${index + 1})`, preferred_language: null };
  event.cod_amount = story.amount;
  event.attempted_at = new Date(Date.now() - ago - (index % 4 === 3 ? 45 : 15) * MINUTE).toISOString();
  if (story.then === "unopened") {
    desk.invite(event);
    continue;
  }
  desk.open(event);
  if (story.failing) tms.failing.add(story.failing);
  for (const message of story.says) {
    ago -= 5 * MINUTE;
    await desk.receive(id, message);
  }
  tms.failing.clear();
  if (story.then === "silence") {
    for (let i = 0; i < 2; i++) {
      ago -= 65 * MINUTE;
      await desk.checkSilence(id);
    }
  } else if (story.then) {
    ago -= 5 * MINUTE;
    await desk.act(id, (c, now) => {
      takeOver(c, "Fatima");
      deskReply(c, "Fatima", story.then === "desk_booked" ? "Sorry about that. We can bring it again tomorrow evening. Is that OK?" : "Haan, aapke bhai le sakte hain. Kis time aayein?", now);
    });
    ago -= 3 * MINUTE;
    await desk.receive(id, story.then === "desk_booked" ? "ok fine" : "shaam 6 baje ke baad");
    if (story.then === "desk_booked") await desk.act(id, (c, now) => finish(c, "Fatima", "reattempt", now));
  }
}
ago = 0;
setInterval(() => void desk.checkAllSilence(), 60_000);

const port = Number(process.env.PORT || 3000);
const password = process.env.DESK_PASSWORD || null;
if (process.env.RENDER && !password) throw new Error("Set DESK_PASSWORD before putting the demo online");
const handle = app(desk, {
  password,
  guestPassword: process.env.GUEST_PASSWORD || null,
  messageCost: MESSAGE_COST_INR,
  notice: "Demo: made-up customers and a made-up message price. Nothing is sent or saved, so please don't type real details. Open a chat link from Not started to be the customer.",
});
// Without a sign-in it is reachable from this computer only.
listen(handle, { port, ...(password === null && { host: "127.0.0.1" }) });
console.log(`Desk demo: http://localhost:${port}`);
