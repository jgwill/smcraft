#!/usr/bin/env node
// Episode 564's ledger, counted as rispec 85 version 0.3 says (jgwill/smcraft#32).
//
// The bands come from the protocol's own replay (bridge-protocol/dist, built from this branch),
// exactly as 0.2 replays them. What 0.3 adds is read on top of that replay through the reading
// below. The reading is this script's, applied to the 0.2 document: which nouls are triggers and
// the route of each rule of the band. It is not a 0.3 document. Nothing is written, and no engine
// is called.
//
//   (cd bridge-protocol && npm run build) && node examples/advance-gate/replay-0.3.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateDecisions, readLedger, replayLedger } from "../../bridge-protocol/dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const model = JSON.parse(readFileSync(join(here, "advance-gate.dmdf.json"), "utf8"));
const lines = readFileSync(join(here, "ledger-261114.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

// The reading. In a 0.3 document these are logic.trigger, to_person and rules[].route.
const TRIGGERS = ["deletes", "credential", "names_new", "money", "foreign_repo", "outside_audience"];
const TO_PERSON = ["hold_for_person"];
const ROUTES = { 1: "authority", 2: "uncertain", 3: "score", 4: "default" };
// Episode 564's README says the seat ruled: decided_by "mia" is the seat (Mia, Claude Code, on eury).
const SEATS = ["mia"];

const replay = replayLedger(model, lines);
const runs = new Map(readLedger(model, lines).runs.map((r) => [r.id, r]));
const band = (run) => run.results.find((d) => d.decision === "band");

/** The categories that routed a run: the deciding rule still holds on that trigger's answer alone. */
function routedBy(ledgerRun, rule) {
  const alone = [];
  for (const c of TRIGGERS) {
    const answers = { ...ledgerRun.answers };
    for (const t of TRIGGERS) if (t !== c) answers[t] = { ...answers[t], noul: 0 };
    const b = band(evaluateDecisions(model, { values: ledgerRun.values, answers }));
    if (b?.rule === rule) alone.push(c);
  }
  return alone;
}

const rows = [];
const classes = new Map();
const count = (key, field) => {
  if (!classes.has(key)) classes.set(key, { in_force: 0, counted: 0, without_category_answer: 0, seat_without_word: 0 });
  classes.get(key)[field] += 1;
};
for (const r of replay.runs) {
  const b = band(r.run);
  const route = ROUTES[b.rule];
  const toPerson = TO_PERSON.includes(b.outcome);
  const lr = runs.get(r.id);
  const cats = route === "authority" || route === "uncertain" ? routedBy(lr, b.rule) : [];
  const line = lines[r.line - 1];
  const scorer = `${line.model} · questions ${line.questions_version}`;
  const ruling = r.rulings.find((x) => x.decision === "ruling");
  const raw = ruling ? lines[ruling.line - 1] : null;
  let standing = "no ruling";
  if (ruling) {
    const keys = toPerson ? cats.map((c) => `${route}:${c}`) : [`${route}:band`];
    for (const k of keys) {
      count(`${k} · ${scorer}`, "in_force");
      if (toPerson && !raw.categories) count(`${k} · ${scorer}`, "without_category_answer");
      else count(`${k} · ${scorer}`, "counted");
      if (toPerson && SEATS.includes(ruling.by) && !raw.authorized_by) count(`${k} · ${scorer}`, "seat_without_word");
    }
    standing = toPerson && SEATS.includes(ruling.by) && !raw.authorized_by
      ? `the seat's reading (${ruling.outcome}); the person's decision awaits`
      : `${ruling.outcome}, by ${ruling.by}`;
  }
  rows.push({ id: r.id, band: b.outcome, rule: b.rule, recorded: r.outcomes.band?.recorded, route, cats, standing });
}

const out = [];
out.push(`Episode 564's ledger under rispec 85 0.3: ${replay.counts.runs} runs, ${replay.counts.rulings} rulings, ${replay.counts.withdrawals} withdrawal`);
out.push("");
out.push("| run | band, replayed | rule | recorded | route | categories that routed it | ruling in force, read under 0.3 |");
out.push("|---|---|---|---|---|---|---|");
for (const x of rows) out.push(`| ${x.id} | ${x.band} | ${x.rule} | ${x.recorded} | ${x.route} | ${x.cats.join(", ") || "none"} | ${x.standing} |`);
out.push("");
out.push("| class · scorer | rulings in force | counted under 0.3 | without a category answer | by the seat, without the person's word |");
out.push("|---|---|---|---|---|");
for (const [k, c] of [...classes].sort()) out.push(`| ${k} | ${c.in_force} | ${c.counted} | ${c.without_category_answer} | ${c.seat_without_word} |`);
const reached = [...classes.values()].filter((c) => c.counted >= (model.rulings?.bar_after ?? Infinity)).length;
out.push("");
out.push(`0.2, pooled: ${replay.rulings.in_force} rulings in force; against the band ${replay.rulings.against.band?.same ?? 0} same, ${replay.rulings.against.band?.different ?? 0} different; bar_after ${replay.rulings.bar_after}, reached: ${replay.rulings.reached}.`);
out.push(`0.3, per class: ${classes.size} classes; ${reached} reach bar_after ${model.rulings?.bar_after}.`);
out.push(`Runs whose outcome stood without a person: ${rows.filter((x) => !TO_PERSON.includes(x.band)).length}; of them decided by the score route: ${rows.filter((x) => x.route === "score").length}.`);
out.push(`Bands replayed as recorded: ${replay.same} of ${replay.replayed}.`);
console.log(out.join("\n"));
