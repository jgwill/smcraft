/**
 * The drawing of a decision model (Spec 85): where its elements sit, the scene
 * the canvas and the still image share, the lines, the still image, and one run
 * marked on it — on Episode 564's advance gate (examples/advance-gate) and on
 * small models made here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { LayoutBox } from "../autoLayout.js";
import { emptyDecisionModel, type DecisionModelDefinition } from "../decision/definition.js";
import {
  barsRead,
  decisionAutoLayout,
  decisionEdges,
  decisionGroupBoxes,
  decisionNodeSize,
  decisionRoleWord,
  decisionText,
  DMD_BOX,
  DMD_LEGEND,
  dmdKey,
  dmdRuleKey,
} from "../decision/layout.js";
import { decisionPositions, decisionScene } from "../decision/scene.js";
import { decisionRunMarks } from "../decision/runMarks.js";
import { evaluateDecisions } from "../decision/evaluate.js";
import { replayLedger } from "../decision/ledger.js";
import { renderSvgDecisions } from "../render/svgDecisions.js";
import { decisionElementBoxes, decisionFocusNames, elementAt } from "../stage/boxes.js";
import { parseFocus } from "../system/check.js";
import { validateStep } from "../stage/tour.js";
import { markInputProblem } from "../stage/marks.js";

const file = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../examples/advance-gate/${name}`, import.meta.url)), "utf8");
const gate = (): DecisionModelDefinition => JSON.parse(file("advance-gate.dmdf.json"));
const ledger = (): Record<string, unknown>[] =>
  file("ledger-261114.jsonl")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

const overlap = (a: LayoutBox, b: LayoutBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("layout: every input, decision, knowledge and bar of the advance gate has a box under its focus name", () => {
  const def = gate();
  const boxes = decisionAutoLayout(def);
  const want = [
    ...(def.inputs ?? []).map((i) => dmdKey("input", i.name)),
    ...def.decisions.map((d) => dmdKey("decision", d.name)),
    ...(def.knowledge ?? []).map((k) => dmdKey("knowledge", k.name)),
    ...(def.bars ?? []).map((b) => dmdKey("bar", b.name)),
  ];
  assert.deepEqual(Object.keys(boxes).sort(), [...want].sort());
  assert.ok(boxes["decision:band"] && boxes["input:action"] && boxes["knowledge:SixTriggers"] && boxes["bar:owner_at"]);
  for (const b of Object.values(boxes)) assert.ok(b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0);
});

test("layout: no two boxes overlap, and the same document gives the same boxes", () => {
  const boxes = decisionAutoLayout(gate());
  const keys = Object.keys(boxes);
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      assert.equal(overlap(boxes[keys[i]], boxes[keys[j]]), false, `${keys[i]} overlaps ${keys[j]}`);
    }
  }
  assert.deepEqual(decisionAutoLayout(gate()), boxes);
});

test("layout: a decision sits above everything it requires", () => {
  const def = gate();
  const boxes = decisionAutoLayout(def);
  for (const d of def.decisions) {
    const self = boxes[dmdKey("decision", d.name)];
    for (const r of d.requires ?? []) {
      const below = boxes[dmdKey("decision", r)] ?? boxes[dmdKey("input", r)];
      assert.ok(below, `${d.name} requires ${r}, which has no box`);
      assert.ok(self.y + self.height <= below.y, `${d.name} is not above ${r}`);
    }
  }
});

test("layout: the questions of a written group stand in one row inside its frame", () => {
  const def = gate();
  const boxes = decisionAutoLayout(def);
  const groups = decisionGroupBoxes(def, boxes);
  assert.equal(groups.length, 1);
  const g = groups[0];
  assert.equal(g.focus, "group:gate");
  assert.equal(g.questions.length, 7);
  const ys = new Set(g.questions.map((q) => boxes[dmdKey("decision", q)].y + boxes[dmdKey("decision", q)].height / 2));
  assert.equal(ys.size, 1, "the group's questions are on one line");
  for (const q of g.questions) {
    const b = boxes[dmdKey("decision", q)];
    assert.ok(b.x >= g.box.x && b.y >= g.box.y && b.x + b.width <= g.box.x + g.box.width && b.y + b.height <= g.box.y + g.box.height);
  }
  // Nothing but its questions is inside the frame.
  for (const [key, b] of Object.entries(boxes)) {
    if (g.questions.some((q) => dmdKey("decision", q) === key)) continue;
    assert.equal(overlap(b, g.box), false, `${key} is inside the group's frame`);
  }
});

test("layout: a table's box has one row per rule and one for its failure route", () => {
  const band = gate().decisions.find((d) => d.name === "band")!;
  const text = decisionText(band);
  assert.deepEqual(text.rows.map((r) => r.label), ["1", "2", "3", "4", "fails"]);
  assert.deepEqual(text.rows.map((r) => r.focus), [1, 2, 3, 4].map((n) => dmdRuleKey("band", n)).concat(dmdRuleKey("band", "failure")));
  assert.equal(text.rows[2].then, "→ from advance");
  assert.equal(text.rows[4].then, "→ hold_for_person");
  assert.match(text.lines[0], /^table · first/);
  const person = decisionText(gate().decisions.find((d) => d.name === "ruling")!);
  assert.match(person.lines[0], /^person · /);
  assert.equal(person.rows.length, 0);
});

test("layout: the bars a table's rules read are found from the rules themselves", () => {
  const read = barsRead(gate());
  assert.deepEqual([...read.keys()], ["band"]);
  assert.deepEqual([...read.get("band")!].sort(), ["advance_at", "owner_at", "uncertain_from", "uncertain_to"]);
});

test("layout: a document of any shape gives boxes and never throws", () => {
  const shapes: unknown[] = [
    null,
    undefined,
    {},
    [],
    "text",
    { decisions: "none" },
    { decisions: [null, 3, { name: 7 }, { name: "a", requires: "b" }] },
    { inputs: [{ name: "x" }, { name: "x" }], decisions: [{ name: "x", logic: { kind: "table", rules: "no" } }] },
    // A requirement cycle, and a decision that requires itself.
    { decisions: [{ name: "a", requires: ["b", "a"] }, { name: "b", requires: ["a"] }] },
    { groups: [{ name: "g", questions: ["q", "q", "ghost"] }], decisions: [{ name: "q", logic: { kind: "question", type: "noul" } }] },
    { bars: [{ name: "b" }, { value: 1 }], knowledge: [{ name: "__proto__" }, { name: "k", kind: 4 }], decisions: [{ name: "__proto__" }] },
  ];
  for (const shape of shapes) {
    const def = shape as DecisionModelDefinition;
    assert.doesNotThrow(() => decisionAutoLayout(def));
    assert.doesNotThrow(() => decisionScene(def));
    assert.doesNotThrow(() => renderSvgDecisions(def));
    assert.doesNotThrow(() => decisionRunMarks(def, evaluateDecisions(def, {})));
  }
  assert.deepEqual(decisionAutoLayout(emptyDecisionModel("t", "None")), {});
});

test("layout: many inputs under narrow decisions are laid in two rows, and still do not overlap", () => {
  const def: DecisionModelDefinition = {
    settings: { namespace: "t", name: "Wide" },
    inputs: Array.from({ length: 14 }, (_, i) => ({ name: `input_number_${i}` })),
    decisions: [{ name: "q", logic: { kind: "question", type: "noul", instructions: "?" }, requires: Array.from({ length: 14 }, (_, i) => `input_number_${i}`) }],
  };
  const boxes = decisionAutoLayout(def);
  const rows = new Set(Object.entries(boxes).filter(([k]) => k.startsWith("input:")).map(([, b]) => b.y));
  assert.equal(rows.size, 2);
  const keys = Object.keys(boxes);
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) assert.equal(overlap(boxes[keys[i]], boxes[keys[j]]), false);
});

test("lines: one per requirement, knowledge, authority and bar read, only between elements the document has", () => {
  const def = gate();
  const edges = decisionEdges(def);
  const count = (kind: string): number => edges.filter((e) => e.kind === kind).length;
  assert.equal(count("information"), def.decisions.reduce((n, d) => n + (d.requires ?? []).length, 0));
  assert.equal(count("knowledge"), def.decisions.reduce((n, d) => n + (d.knowledge ?? []).length, 0));
  assert.equal(count("authority"), def.decisions.reduce((n, d) => n + (d.authority ?? []).length, 0));
  assert.equal(count("bar"), 4);
  assert.ok(edges.some((e) => e.from === "decision:advance" && e.to === "decision:band" && e.kind === "information"));
  assert.ok(edges.some((e) => e.from === "input:action" && e.to === "decision:deletes"));
  assert.ok(edges.some((e) => e.from === "knowledge:PersonsWord" && e.to === "decision:ruling" && e.kind === "authority"));
  // A requirement on nothing the document has draws no line.
  const stray = decisionEdges({ settings: { namespace: "t", name: "S" }, decisions: [{ name: "a", requires: ["ghost"], knowledge: ["nobody"] }] } as DecisionModelDefinition);
  assert.deepEqual(stray, []);
});

test("scene: every line has a path, and information runs up into the bottom of the decision that reads it", () => {
  const scene = decisionScene(gate());
  const boxOf = new Map(scene.nodes.map((n) => [n.key, n.box]));
  assert.equal(scene.edges.length, decisionEdges(gate()).length);
  for (const e of scene.edges) {
    assert.match(e.path, /^M -?[\d.]+ -?[\d.]+ /, `${e.from} → ${e.to} has no path`);
    assert.ok(!/NaN|undefined|Infinity/.test(e.path));
    if (e.kind !== "information") continue;
    const s = boxOf.get(e.from)!;
    const t = boxOf.get(e.to)!;
    const nums = e.path.match(/-?[\d.]+/g)!.map(Number);
    assert.equal(nums[1], s.y, "leaves the top of what is read");
    assert.equal(nums[nums.length - 1], t.y + t.height, "enters the bottom of the reader");
  }
  // Knowledge enters from above: its line ends on the decision's top edge.
  const k = scene.edges.find((e) => e.kind === "knowledge" && e.to === "decision:deletes")!;
  const end = k.path.match(/-?[\d.]+/g)!.map(Number);
  assert.equal(end[end.length - 1], boxOf.get("decision:deletes")!.y);
  // The scene's bounds hold everything drawn.
  for (const b of [...scene.nodes.map((n) => n.box), ...scene.groups.map((g) => g.box)]) {
    assert.ok(b.x >= scene.bounds.x && b.y >= scene.bounds.y);
    assert.ok(b.x + b.width <= scene.bounds.x + scene.bounds.width && b.y + b.height <= scene.bounds.y + scene.bounds.height);
  }
});

test("scene: a line that skips a row passes beside the box in its way, never behind it", () => {
  // `advance` is read by `ruling` two rows up, with `band` between them.
  const scene = decisionScene(gate());
  const band = scene.nodes.find((n) => n.key === "decision:band")!.box;
  const skip = scene.edges.find((e) => e.from === "decision:advance" && e.to === "decision:ruling")!;
  const nums = skip.path.match(/-?[\d.]+/g)!.map(Number);
  const points: [number, number][] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) points.push([nums[i], nums[i + 1]]);
  // The path's own points beside the box are outside it.
  const beside = points.filter(([, y]) => y >= band.y && y <= band.y + band.height);
  assert.ok(beside.length >= 2, "the path has points at the box's height");
  for (const [x] of beside) assert.ok(x < band.x || x > band.x + band.width, `x ${x} is behind band`);
});

test("positions: a moved box keeps the layout's size, and a key the document lost is dropped", () => {
  const def = gate();
  const auto = decisionAutoLayout(def);
  const at = decisionPositions(def, { "decision:band": { x: 5, y: 7 }, "decision:gone": { x: 1, y: 1 }, "input:action": { x: Number.NaN, y: 2 } });
  assert.deepEqual(at["decision:band"], { ...auto["decision:band"], x: 5, y: 7 });
  assert.equal(at["decision:gone"], undefined);
  assert.deepEqual(at["input:action"], auto["input:action"]);
  assert.deepEqual(decisionPositions(def), auto);
  // The group's frame follows its questions.
  const moved = decisionPositions(def, { "decision:deletes": { x: -400, y: auto["decision:deletes"].y } });
  assert.ok(decisionGroupBoxes(def, moved)[0].box.x < decisionGroupBoxes(def, auto)[0].box.x);
});

test("still image: one element per focus name, the three kinds of logic told by their border, the same bytes each time", () => {
  const def = gate();
  const svg = renderSvgDecisions(def);
  assert.equal(renderSvgDecisions(def), svg);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="[\d.]+" height="[\d.]+"/);
  for (const key of Object.keys(decisionAutoLayout(def))) assert.ok(svg.includes(`data-focus="${key}"`), `${key} is not drawn`);
  assert.ok(svg.includes('data-focus="group:gate"'));
  assert.ok(svg.includes('data-focus="rule:band.3"') && svg.includes('data-focus="rule:band.failure"'));
  const rectOf = (key: string): string => svg.split(`<g data-focus="${key}">`)[1].split("</g>")[0].split("\n")[1];
  assert.match(rectOf("decision:deletes"), /stroke-dasharray="6 4"/, "a question is dashed");
  assert.doesNotMatch(rectOf("decision:band"), /stroke-dasharray/, "a table is plain");
  assert.match(rectOf("decision:band"), /stroke-width="1.4"/);
  assert.match(rectOf("decision:ruling"), /stroke-width="3"/, "a person's decision is heavy");
  assert.ok(svg.includes("AdvanceGate"));
  assert.ok(svg.includes("gate: one request to the engine"));
  assert.notEqual(renderSvgDecisions(def, { theme: "light" }), svg);
  assert.ok(!renderSvgDecisions(def, { title: false }).includes(">AdvanceGate<"));
});

test("still image: a name is written as text, never as markup", () => {
  const def: DecisionModelDefinition = {
    settings: { namespace: "t", name: '<script>alert("x")</script>' },
    inputs: [{ name: "a<b>&\"c" }],
    decisions: [{ name: "</text><script>", logic: { kind: "table", hit: "first", rules: [{ when: "<img onerror=x>", if: "otherwise", then: "<b>" }] }, requires: ["a<b>&\"c"] }],
  };
  const svg = renderSvgDecisions(def);
  assert.ok(!svg.includes("<script>") && !svg.includes("<img") && !svg.includes("<b>"));
  assert.ok(svg.includes("&lt;script&gt;"));
});

test("run marks: a recorded run marks the rule that decided, what each question gave, and the lines that rule read", () => {
  const def = gate();
  const replay = replayLedger(def, ledger());
  const first = replay.runs[0];
  assert.ok(first.run, "the first recorded run replays");
  const marks = decisionRunMarks(def, first.run);
  const band = first.run!.results.find((r) => r.decision === "band")!;
  assert.equal(band.status, "decided");
  assert.equal(marks.nodes["decision:band"].state, "given");
  assert.equal(marks.nodes["decision:band"].note, `→ ${band.outcome}`);
  assert.equal(marks.rows[dmdRuleKey("band", band.rule!)], "decided");
  for (let n = 1; n < band.rule!; n++) assert.equal(marks.rows[dmdRuleKey("band", n)], "passed");
  assert.equal(marks.rows[dmdRuleKey("band", band.rule! + 1)], undefined, "a rule after the one that decided was not tried");
  assert.match(marks.nodes["decision:deletes"].note, /^yes 0\.\d+$/);
  assert.match(marks.nodes["decision:advance"].note, /^\w+ 0\.\d+$/);
  // The deciding rule read the triggers: their lines into the table are on the run's path.
  const read = Object.keys(band.trace!.find((t) => t.rule === band.rule)!.reads).map((r) => r.split(".")[0]);
  assert.ok(read.length > 0);
  for (const name of read) {
    if (def.decisions.some((d) => d.name === name)) assert.equal(marks.edges[`decision:${name}\u0000decision:band`], true);
  }
  assert.equal(marks.caption, `band: ${band.outcome}`);
  // Drawn: the deciding row carries its mark, and the caption replaces the count line.
  const svg = renderSvgDecisions(def, { marks });
  assert.ok(svg.includes(`▸ ${band.rule}`));
  assert.ok(svg.includes(`>band: ${band.outcome}<`));
});

test("run marks: a person who has not ruled is marked as waiting, a missing answer as failed, a tried bar on its chip", () => {
  const def = gate();
  const empty = decisionRunMarks(def, evaluateDecisions(def, {}));
  assert.deepEqual(empty.nodes["decision:deletes"], { state: "failed", note: "no answer" });
  assert.equal(empty.nodes["decision:ruling"].state, "waits");
  assert.equal(empty.nodes["decision:band"].state, "failed");
  assert.equal(empty.rows[dmdRuleKey("band", "failure")], "decided");
  const tried = decisionRunMarks(def, evaluateDecisions(def, { bars: { owner_at: 0.9 } }));
  assert.deepEqual(tried.nodes["bar:owner_at"], { state: "idle", note: "owner_at = 0.9 (tried)" });
  assert.equal(tried.nodes["bar:advance_at"], undefined);
  assert.deepEqual(decisionRunMarks(def, null), { nodes: {}, rows: {}, edges: {} });
});

test("focus names: every element of a decision model has one, and the stage's grammar reads each", () => {
  const def = gate();
  const names = decisionFocusNames(def);
  assert.equal(new Set(names).size, names.length, "no name is given twice");
  for (const want of ["group:gate", "input:action", "decision:band", "decision:ruling", "knowledge:PersonsWord", "bar:owner_at", "rule:band.1", "rule:band.4", "rule:band.failure"]) {
    assert.ok(names.includes(want), `${want} is missing`);
  }
  assert.equal(names.filter((n) => n.startsWith("rule:")).length, 5);
  for (const name of names) {
    const parsed = parseFocus(name);
    assert.ok(parsed, `${name} is not <kind>:<name>`);
    assert.equal(`${parsed!.kind}:${parsed!.name}`, name);
  }
  assert.equal(parseFocus("verdict:band"), null);
});

test("focus names: the boxes a stage lights are the boxes the drawing draws", () => {
  const def = gate();
  const at = decisionPositions(def);
  const boxes = decisionElementBoxes(def, at);
  const byFocus = new Map(boxes.map((b) => [b.focus, b.box]));
  assert.deepEqual(byFocus.get("decision:band"), at["decision:band"]);
  assert.deepEqual(byFocus.get("group:gate"), decisionGroupBoxes(def, at)[0].box);
  // A rule's box is its row, inside its table.
  const band = at["decision:band"];
  const row = byFocus.get("rule:band.2")!;
  assert.ok(row.y > band.y && row.y + row.height <= band.y + band.height && row.x === band.x && row.width === band.width);
  assert.ok(byFocus.get("rule:band.1")!.y < row.y && row.y < byFocus.get("rule:band.failure")!.y);
});

test("focus names: a step of a walk, a spotlight and a mark may name a decision model's elements", () => {
  const names = decisionFocusNames(gate());
  for (const name of names) {
    assert.deepEqual(validateStep({ focus: name, spotlight: [name], say: "This one." }), [], name);
  }
  assert.equal(validateStep({ focus: "verdict:band", say: "?" }).some((e) => e.ruleId === "T004"), true);
  assert.equal(markInputProblem({ kind: "question", author: { id: "mia", name: "Mia", role: "agent" }, text: "Why 0.5?", elements: ["bar:owner_at", "rule:band.1"] }), null);
  // A tap on the drawing finds the innermost element: a rule's row before its table, a question before its group.
  const at = decisionPositions(gate());
  const boxes = decisionElementBoxes(gate(), at);
  const band = at["decision:band"];
  const row = boxes.find((b) => b.focus === "rule:band.3")!.box;
  assert.equal(elementAt(boxes, row.x + row.width / 2, row.y + row.height / 2), "rule:band.3");
  assert.equal(elementAt(boxes, band.x + 20, band.y + 10), "decision:band");
  const q = at["decision:deletes"];
  assert.equal(elementAt(boxes, q.x + q.width / 2, q.y + q.height / 2), "decision:deletes");
});

test("roles: judgment, policy and a person's ruling are named on each box and in the legend", () => {
  const def = gate();
  assert.equal(decisionRoleWord("question"), "judgment");
  assert.equal(decisionRoleWord("table"), "policy");
  assert.equal(decisionRoleWord("person"), "a person rules");
  assert.equal(decisionRoleWord("constructor"), "");
  assert.equal(decisionRoleWord(undefined), "");
  assert.deepEqual(DMD_LEGEND.map((l) => l.role), ["question", "table", "person"]);

  const svg = renderSvgDecisions(def);
  const groupOf = (key: string): string => svg.split(`<g data-focus="${key}">`)[1].split("</g>")[0];
  assert.match(groupOf("decision:deletes"), />judgment<\/text>/);
  assert.match(groupOf("decision:band"), />policy<\/text>/);
  assert.match(groupOf("decision:ruling"), />a person rules<\/text>/);
  assert.doesNotMatch(groupOf("input:action"), />(judgment|policy|a person rules)<\/text>/);
  for (const entry of DMD_LEGEND) assert.ok(svg.includes(`${entry.border}: ${entry.text.replace(/&/g, "&amp;")}`), entry.role);

  // The header has room for the name and the word, whatever the name's length.
  for (const d of def.decisions) {
    const role = decisionRoleWord(d.logic?.kind);
    const needs = d.name.length * DMD_BOX.nameCharWidth + DMD_BOX.roleGap + role.length * DMD_BOX.roleCharWidth + DMD_BOX.padX * 2;
    assert.ok(decisionNodeSize(d).width >= Math.min(needs, DMD_BOX.maxWidth), `${d.name} has no room for '${role}'`);
  }

  // A run's note takes the word's place: the header then says what the decision gave.
  const run = replayLedger(def, ledger()).runs[0].run!;
  const ran = renderSvgDecisions(def, { marks: decisionRunMarks(def, run) });
  const ranBand = ran.split('<g data-focus="decision:band">')[1].split("</g>")[0];
  assert.doesNotMatch(ranBand, />policy<\/text>/);
  assert.ok(ran.includes("dashed: judgment"), "the legend still names the roles");
});
