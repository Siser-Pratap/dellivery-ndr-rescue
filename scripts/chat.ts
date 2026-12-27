// Chat with the agent in the terminal, against a stand-in TMS. Run with:
//   npm run chat -- ADDRESS_ISSUE Pune
import { createInterface } from "node:readline/promises";
import { Desk } from "../src/conversation/desk.ts";
import { StandInTms, testEvent } from "../src/demo/stand-in-tms.ts";

const [reason = "CUSTOMER_NOT_REACHABLE", city = "Mumbai", language = null] = process.argv.slice(2);
const tms = new StandInTms();
const desk = new Desk({ tms, opsContact: process.env.OPS_CONTACT || "(ops contact not set)" });
const event = testEvent("CHAT", reason, city, language);

console.log(`agent: ${desk.open(event)}`);
const input = createInterface({ input: process.stdin, output: process.stdout });
input.setPrompt("you: ");
input.prompt();
for await (const line of input) {
  if (line.trim()) {
    const before = tms.writes.length;
    const reply = await desk.receive(event.ndr_id, line);
    for (const { action, body } of tms.writes.slice(before)) console.log(`  [TMS] ${action} ${JSON.stringify(body)}`);
    console.log(reply === null ? `  [agent stays quiet: ${desk.get(event.ndr_id)!.stage}]` : `agent: ${reply}`);
  }
  input.prompt();
}
