// Plays the 300 sample conversations through the agent and compares with the gold outcomes.
// Run with: npm run eval
import { existsSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { Desk } from "../src/conversation/desk.ts";
import { istDate } from "../src/rules/reattempt-date.ts";
import { StandInTms, testEvent } from "../src/demo/stand-in-tms.ts";

export const samplesFile = new URL("../data/sample_conversations.jsonl", import.meta.url);
const HOUR = 3_600_000;

export interface Result {
  id: string;
  action: string;
  problem: string | null;
}

async function play(sample: any, start: Date): Promise<string | null> {
  let now = start;
  const tms = new StandInTms();
  const desk = new Desk({ tms, opsContact: "ops@example.com" }, () => now);
  const id = sample.conversation_id;
  desk.open(testEvent(id, sample.reason_code, sample.city, null, sample.brand));
  const conversation = desk.get(id)!;
  const { gold } = sample;

  const replies: (string | null)[] = [];
  for (const turn of sample.customer_turns) {
    now = new Date(now.getTime() + 60_000);
    replies.push(await desk.receive(id, turn));
  }
  const expect = (stage: string, ...writes: [string, unknown][]) => {
    const got = tms.writes.map(({ action, body }) => [action, body]);
    if (!isDeepStrictEqual(got, writes)) return `wrote ${got.map(([action]) => action).join(", ") || "nothing"} or wrong details`;
    return conversation.stage === stage ? null : `ended ${conversation.stage}, expected ${stage}`;
  };

  switch (gold.action) {
    case "reattempt":
      return expect("done", ["reattempt", { date: istDate(start, gold.day_offset), slot: gold.slot }]);
    case "rto":
      return tms.writes.length === 1 && tms.writes[0]!.action === "rto" && conversation.stage === "done" ? null : "no single return";
    case "prepaid":
      return expect("open", ["prepaid", {}]);
    case "address_update": {
      const { line1, landmark, pincode, must_reject_pincode: bad } = gold;
      if (bad && !replies[0]?.includes(bad)) return "bad pincode not rejected";
      return expect("open", ["address", { line1, landmark, city: sample.city, pincode }]);
    }
    case "opt_out":
      return expect("opted_out", ["opt_out", {}]);
    case "close_politely":
      return expect("closed");
    case "no_promise":
    case "redirect":
      return expect("open");
    case "no_reply": {
      const sent: (string | null)[] = [];
      for (let hour = 0; hour < 5; hour++) {
        now = new Date(now.getTime() + HOUR);
        sent.push(await desk.checkSilence(id));
      }
      return sent.filter(Boolean).length === 1 ? expect("ops") : "did not send exactly one reminder";
    }
    default:
      return `unknown gold action ${gold.action}`;
  }
}

/** `start` should be a day whose next two days are not Sunday, because the gold dates ignore Sundays. */
export async function runEval(start = new Date("2026-12-21T09:00:00+05:30")): Promise<Result[]> {
  const samples = readFileSync(samplesFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return Promise.all(
    samples.map(async (sample) => ({ id: sample.conversation_id, action: sample.gold.action, problem: await play(sample, start) })),
  );
}

if (import.meta.main) {
  if (!existsSync(samplesFile)) throw new Error("Add the pilot pack to data/ first");
  const results = await runEval();
  const passed = results.filter((result) => !result.problem);
  for (const [action, group] of Object.entries(Object.groupBy(results, (result) => result.action))) {
    console.log(`${action.padEnd(16)} ${group!.filter((r) => !r.problem).length}/${group!.length}`);
  }
  console.log(`${"total".padEnd(16)} ${passed.length}/${results.length} (${((passed.length / results.length) * 100).toFixed(1)}%)`);
  for (const { id, action, problem } of results) if (problem) console.log(`${id} ${action}: ${problem}`);
  process.exitCode = passed.length / results.length >= 0.98 ? 0 : 1;
}
