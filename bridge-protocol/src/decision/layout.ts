/**
 * Where each element of a decision model sits before anyone has dragged it, and
 * what each box says — pure geometry and text (Spec 85).
 *
 * One layout for every drawing of a decision model: the canvas, the designer's
 * stage layer and the still image `smcx render` writes all read these boxes, so
 * they agree on where an element is.
 *
 * The drawing is DMN's decision requirements diagram, read from the bottom up,
 * as `renderMermaidDecisions` draws it: what a decision reads is below it.
 *
 * - The inputs are the bottom row. When there are more than `inputsPerRow` and
 *   one row of them would be much wider than the decisions, they are laid in
 *   two rows, the second half a step aside.
 * - A decision sits one layer above the highest thing it requires.
 * - The questions of a group the document writes stay side by side, and the
 *   group is a box around them (`decisionGroupBoxes`).
 * - Knowledge stands in a column at the right, each entry beside the decisions
 *   that use it. The bars stand in a column at the left, each beside the tables
 *   whose rules read it. Their lines are routed in `routeDecisionEdges`.
 *
 * Every element is keyed by its focus name (`input:action`, `decision:band`,
 * `knowledge:JevStudy`, `bar:owner_at`), which is also what a stage lights and
 * a mark points at. Inputs and decisions share one set of names, knowledge has
 * its own, so the kind is part of the key.
 *
 * Pure: same definition, same boxes, every time. Never throws on a document,
 * whatever it holds: it is read through `safeModel`.
 */
import type { LayoutBox } from "../autoLayout.js";
import { parseRule, ruleRefs } from "./expression.js";
import {
  decisionsInOrder,
  outcomesOf,
  requestGroups,
  safeModel,
  type DecisionModelDefinition,
  type DmdDecision,
} from "./definition.js";

export type DmdElementKind = "input" | "decision" | "knowledge" | "bar" | "group" | "rule";

export const DMD_ELEMENT_KINDS: readonly DmdElementKind[] = ["input", "decision", "knowledge", "bar", "group", "rule"];

/** The key of one element, which is its focus name. */
export function dmdKey(kind: DmdElementKind, name: string): string {
  return `${kind}:${name}`;
}

/** A rule's focus name: `rule:<decision>.<n>`, n from 1 as the rule trace counts. The failure route is `rule:<decision>.failure`. */
export function dmdRuleKey(decision: string, rule: number | "failure"): string {
  return `rule:${decision}.${rule}`;
}

/** The row and box geometry the layout and every drawing share. */
export const DMD_BOX = {
  /** The band that holds an element's name. */
  headerHeight: 28,
  /** Each line of words under the name. */
  lineHeight: 15,
  /** One rule of a table. */
  rowHeight: 20,
  /** Between the lines and the first rule. */
  rowGap: 6,
  padBottom: 9,
  padX: 12,
  /** The column that holds a rule's number, and the room kept before where it leads. */
  rowLabelWidth: 32,
  rowThenGap: 16,
  charWidth: 6.4,
  nameCharWidth: 8.2,
  /** The role word at the right of a decision's header: its letter width at 10px, and the room before it. */
  roleCharWidth: 5.6,
  roleGap: 14,
  minWidth: 150,
  maxWidth: 560,
  inputHeight: 32,
  inputMinWidth: 86,
  inputMaxWidth: 240,
  knowledgeHeight: 44,
  barHeight: 26,
  /** Room a group's box keeps around its questions, and above them for its name. */
  groupPad: 14,
  groupLabel: 20,
} as const;

export interface DecisionLayoutOptions {
  hSpacing?: number;
  vSpacing?: number;
  /** Past this many inputs, they are laid in two rows. */
  inputsPerRow?: number;
}

export const DECISION_LAYOUT_DEFAULTS: Required<DecisionLayoutOptions> = { hSpacing: 34, vSpacing: 78, inputsPerRow: 6 };

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const words = (text: unknown): string =>
  String(text ?? "")
    .replace(/[\n\r\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** One rule of a table as its row is written: its number, its words, and where it leads. */
export interface DmdRowText {
  /** The row's focus name. */
  focus: string;
  /** `1`, `2`, … or `fails`. */
  label: string;
  /** The rule in words, cut to fit. */
  text: string;
  /** `→ hold_for_person`, or `→ from advance`. */
  then: string;
  /** The rule's number from 1. Absent on the failure route. */
  rule?: number;
  failure?: boolean;
}

/** What a decision's box says under its name. */
export interface DmdNodeText {
  lines: string[];
  rows: DmdRowText[];
}

const WHEN_CHARS = 60;
const THEN_CHARS = 26;

/** The words of a decision's box: its logic, then a table's rules. Shared by every drawing, so they read alike. */
export function decisionText(d: DmdDecision): DmdNodeText {
  const logic = d?.logic;
  const lines: string[] = [];
  const rows: DmdRowText[] = [];
  if (logic?.kind === "question") {
    if (logic.type === "choice") lines.push(`question · choice: ${clip(Object.keys(logic.options ?? {}).map(words).join(", "), 46)}`);
    else if (logic.type === "score") lines.push(`question · score, ${(logic.levels ?? []).length} levels`);
    else lines.push(`question · ${words(logic.type) || "no type"}`);
  } else if (logic?.kind === "table") {
    lines.push(`table · ${words(logic.hit) || "no hit policy"}`);
    (logic.rules ?? []).forEach((rule, i) => {
      const then = typeof rule?.from === "string" && rule.from ? `→ from ${words(rule.from)}` : `→ ${words(rule?.then) || "?"}`;
      rows.push({
        focus: dmdRuleKey(d.name, i + 1),
        label: String(i + 1),
        text: clip(words(rule?.when) || words(rule?.if) || "(no words)", WHEN_CHARS),
        then: clip(then, THEN_CHARS),
        rule: i + 1,
      });
    });
    if (logic.failure && typeof logic.failure.then === "string") {
      rows.push({
        focus: dmdRuleKey(d.name, "failure"),
        label: "fails",
        text: "no valid answer",
        then: clip(`→ ${words(logic.failure.then)}`, THEN_CHARS),
        failure: true,
      });
    }
  } else if (logic?.kind === "person") {
    lines.push(`person · ${clip(words(logic.who) || "nobody named", 44)}`);
    const outcomes = outcomesOf(d);
    if (outcomes.length) lines.push(clip(`rules ${outcomes.map(words).join(", ")}`, 52));
  } else {
    lines.push("no logic");
  }
  const events = [...new Set([...Object.values(d?.events ?? {}), ...(d?.event ? [d.event] : [])].map(words).filter(Boolean))];
  if (events.length) lines.push(clip(`fires ${events.join(", ")}${d.machine ? ` of ${words(d.machine)}` : ""}`, 52));
  return { lines, rows };
}

/** The text of one bar's chip. */
export function barText(bar: { name?: unknown; value?: unknown }): string {
  const value = typeof bar?.value === "number" && Number.isFinite(bar.value) ? String(bar.value) : "?";
  return `${words(bar?.name)} = ${value}`;
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.ceil(n)));

/**
 * The three roles a reader tells apart on the drawing: a judgment (a question
 * the engine answers), policy (a table, which code applies by rule, with the
 * bars it reads) and a person's ruling. The word stands in the box's header,
 * so the role is read without a legend.
 */
export const DMD_ROLE_WORDS = { question: "judgment", table: "policy", person: "a person rules" } as const;

export type DmdRole = keyof typeof DMD_ROLE_WORDS;

/** The role word of a decision's logic kind, or "" when it has none yet. */
export function decisionRoleWord(logic: unknown): string {
  return typeof logic === "string" && Object.prototype.hasOwnProperty.call(DMD_ROLE_WORDS, logic) ? DMD_ROLE_WORDS[logic as DmdRole] : "";
}

/** What the legend of every drawing says, one entry per role. */
export const DMD_LEGEND: readonly { role: DmdRole; border: string; text: string }[] = [
  { role: "question", border: "dashed", text: "judgment: a question the engine answers" },
  { role: "table", border: "plain", text: "policy: a table decides by rule, from the bars it reads" },
  { role: "person", border: "heavy", text: "a person rules" },
];

export function decisionNodeSize(d: DmdDecision): { width: number; height: number } {
  const text = decisionText(d);
  const role = decisionRoleWord(d?.logic?.kind);
  const widest = Math.max(
    // The name, then its role word at the right of the header.
    words(d?.name).length * DMD_BOX.nameCharWidth + (role ? DMD_BOX.roleGap + role.length * DMD_BOX.roleCharWidth : 0),
    ...text.lines.map((l) => l.length * DMD_BOX.charWidth),
    ...text.rows.map((r) => DMD_BOX.rowLabelWidth + (r.text.length + r.then.length) * DMD_BOX.charWidth + DMD_BOX.rowThenGap),
  );
  return {
    width: clamp(widest + DMD_BOX.padX * 2, DMD_BOX.minWidth, DMD_BOX.maxWidth),
    height:
      DMD_BOX.headerHeight +
      text.lines.length * DMD_BOX.lineHeight +
      (text.rows.length ? DMD_BOX.rowGap + text.rows.length * DMD_BOX.rowHeight : 0) +
      DMD_BOX.padBottom,
  };
}

export function inputNodeSize(name: string): { width: number; height: number } {
  return { width: clamp(words(name).length * 7.6 + 30, DMD_BOX.inputMinWidth, DMD_BOX.inputMaxWidth), height: DMD_BOX.inputHeight };
}

export function knowledgeNodeSize(name: string): { width: number; height: number } {
  return { width: clamp(words(name).length * 7.6 + 34, 110, 260), height: DMD_BOX.knowledgeHeight };
}

export function barNodeSize(bar: { name?: unknown; value?: unknown }): { width: number; height: number } {
  return { width: clamp(barText(bar).length * 6.8 + 22, 80, 260), height: DMD_BOX.barHeight };
}

/** The bars each table's rules read, by table name. A rule that does not parse reads none. */
export function barsRead(model: DecisionModelDefinition): Map<string, string[]> {
  const def = safeModel(model);
  const bars = new Set((def.bars ?? []).map((b) => b?.name).filter((n): n is string => typeof n === "string" && !!n));
  const out = new Map<string, string[]>();
  for (const d of def.decisions) {
    if (d.logic?.kind !== "table" || typeof d.name !== "string") continue;
    const read: string[] = [];
    for (const rule of d.logic.rules ?? []) {
      if (typeof rule?.if !== "string") continue;
      const parsed = parseRule(rule.if);
      if (!parsed.ok) continue;
      for (const ref of ruleRefs(parsed.ast)) if (bars.has(ref.name) && !ref.path.length && !read.includes(ref.name)) read.push(ref.name);
    }
    if (read.length) out.set(d.name, read);
  }
  return out;
}

export type DmdEdgeKind = "information" | "knowledge" | "authority" | "bar";

/** One line of the drawing, between two elements by key. */
export interface DmdEdge {
  from: string;
  to: string;
  kind: DmdEdgeKind;
}

/**
 * Every line the drawing holds: an information requirement (what is read → the
 * decision that reads it), knowledge and authority (→ the decision), and a bar
 * (→ the table whose rules read it). Only between elements the document has.
 */
export function decisionEdges(model: DecisionModelDefinition): DmdEdge[] {
  const def = safeModel(model);
  const inputs = new Set((def.inputs ?? []).map((i) => i?.name).filter((n): n is string => typeof n === "string" && !!n));
  const decisions = new Set(def.decisions.map((d) => d?.name).filter((n): n is string => typeof n === "string" && !!n));
  const knowledge = new Set((def.knowledge ?? []).map((k) => k?.name).filter((n): n is string => typeof n === "string" && !!n));
  const out: DmdEdge[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string, kind: DmdEdgeKind): void => {
    const id = `${kind}\u0000${from}\u0000${to}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ from, to, kind });
  };
  for (const d of def.decisions) {
    if (typeof d?.name !== "string" || !d.name) continue;
    const to = dmdKey("decision", d.name);
    for (const r of d.requires ?? []) {
      if (r === d.name) continue;
      // A decision wins over an input of the same name (D002 refuses the pair): one line, never two.
      if (decisions.has(r)) add(dmdKey("decision", r), to, "information");
      else if (inputs.has(r)) add(dmdKey("input", r), to, "information");
    }
  }
  for (const d of def.decisions) {
    if (typeof d?.name !== "string" || !d.name) continue;
    for (const k of d.knowledge ?? []) if (knowledge.has(k)) add(dmdKey("knowledge", k), dmdKey("decision", d.name), "knowledge");
  }
  for (const d of def.decisions) {
    if (typeof d?.name !== "string" || !d.name) continue;
    for (const a of d.authority ?? []) if (knowledge.has(a)) add(dmdKey("knowledge", a), dmdKey("decision", d.name), "authority");
  }
  for (const [table, bars] of barsRead(def)) for (const b of bars) add(dmdKey("bar", b), dmdKey("decision", table), "bar");
  return out;
}

interface Slot {
  key: string;
  width: number;
  height: number;
  /** The declared group a question is in. */
  group?: string;
  x: number;
  y: number;
}

const uniqueNamed = <T extends { name?: unknown }>(list: readonly T[] | undefined): (T & { name: string })[] => {
  const seen = new Set<string>();
  const out: (T & { name: string })[] = [];
  for (const item of list ?? []) {
    if (!item || typeof item.name !== "string" || !item.name || seen.has(item.name)) continue;
    seen.add(item.name);
    out.push(item as T & { name: string });
  }
  return out;
};

/**
 * The boxes of a decision model's inputs, decisions, knowledge and bars, by key.
 * A group's box is not here: it follows its questions (`decisionGroupBoxes`).
 */
export function decisionAutoLayout(model: DecisionModelDefinition, options: DecisionLayoutOptions = {}): Record<string, LayoutBox> {
  const def = safeModel(model);
  const hSpacing = options.hSpacing ?? DECISION_LAYOUT_DEFAULTS.hSpacing;
  const vSpacing = options.vSpacing ?? DECISION_LAYOUT_DEFAULTS.vSpacing;
  const perRow = Math.max(1, options.inputsPerRow ?? DECISION_LAYOUT_DEFAULTS.inputsPerRow);

  const inputs = uniqueNamed(def.inputs);
  const decisions = uniqueNamed(decisionsInOrder(def));
  const decisionNames = new Set(decisions.map((d) => d.name));
  const drawnInputs = inputs.filter((i) => !decisionNames.has(i.name));
  const inputNames = new Set(drawnInputs.map((i) => i.name));

  // 1. Layers: a decision is one above the highest decision it requires, and never below 1.
  const layerOf = new Map<string, number>();
  for (const d of decisions) {
    let layer = 1;
    for (const r of d.requires ?? []) if (r !== d.name && layerOf.has(r)) layer = Math.max(layer, layerOf.get(r)! + 1);
    layerOf.set(d.name, layer);
  }
  const groupOf = new Map<string, string>();
  for (const g of requestGroups(def)) if (g.declared) for (const q of g.questions) if (!groupOf.has(q)) groupOf.set(q, g.name);

  const top = Math.max(0, ...layerOf.values());
  const layers: Slot[][] = Array.from({ length: top + 1 }, () => []);
  // Document order, the members of a group brought beside its first member.
  const documentOrder = uniqueNamed(def.decisions);
  for (const d of documentOrder) {
    const layer = layers[layerOf.get(d.name) ?? 1];
    const slot: Slot = { key: dmdKey("decision", d.name), ...decisionNodeSize(d), group: groupOf.get(d.name), x: 0, y: 0 };
    const mate = slot.group === undefined ? -1 : layer.map((s) => s.group).lastIndexOf(slot.group);
    if (mate >= 0) layer.splice(mate + 1, 0, slot);
    else layer.push(slot);
  }
  layers[0] = drawnInputs.map((i) => ({ key: dmdKey("input", i.name), ...inputNodeSize(i.name), x: 0, y: 0 }));

  // 2. Order within a layer by where its neighbours sit, a group moving as one block.
  const below = new Map<string, string[]>();
  const above = new Map<string, string[]>();
  for (const d of decisions) {
    const to = dmdKey("decision", d.name);
    for (const r of d.requires ?? []) {
      if (r === d.name) continue;
      const from = decisionNames.has(r) ? dmdKey("decision", r) : inputNames.has(r) ? dmdKey("input", r) : null;
      if (!from) continue;
      below.set(to, [...(below.get(to) ?? []), from]);
      above.set(from, [...(above.get(from) ?? []), to]);
    }
  }
  const place = new Map<string, number>();
  const index = (): void => {
    for (const layer of layers) layer.forEach((s, i) => place.set(s.key, (i + 0.5) / layer.length));
  };
  const mean = (keys: string[] | undefined): number | null => {
    const at = (keys ?? []).map((k) => place.get(k)).filter((n): n is number => n !== undefined);
    return at.length ? at.reduce((a, b) => a + b, 0) / at.length : null;
  };
  const reorder = (layer: Slot[], side: Map<string, string[]>): void => {
    const own = new Map(layer.map((s, i) => [s.key, mean(side.get(s.key)) ?? (i + 0.5) / layer.length]));
    const blockKey = new Map<string, number>();
    const blocks = new Map<string, Slot[]>();
    layer.forEach((s, i) => {
      const id = s.group === undefined ? `\u0000${i}` : `g\u0000${s.group}`;
      blocks.set(id, [...(blocks.get(id) ?? []), s]);
    });
    for (const [id, members] of blocks) blockKey.set(id, members.reduce((sum, s) => sum + own.get(s.key)!, 0) / members.length);
    const ordered = [...blocks.entries()].sort((a, b) => blockKey.get(a[0])! - blockKey.get(b[0])!);
    layer.length = 0;
    for (const [, members] of ordered) layer.push(...members.sort((a, b) => own.get(a.key)! - own.get(b.key)!));
  };
  index();
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let i = 1; i < layers.length; i++) {
      reorder(layers[i], below);
      index();
    }
    for (let i = layers.length - 2; i >= 0; i--) {
      reorder(layers[i], above);
      index();
    }
  }

  // 3. Rows, top first: the decisions' layers, each packed left to right. A group keeps room for its frame.
  const pad = DMD_BOX.groupPad;
  const pack = (row: Slot[]): number => {
    let x = 0;
    row.forEach((s, i) => {
      const prev = row[i - 1];
      if (i > 0) x += hSpacing + (prev.group !== s.group ? (prev.group !== undefined ? pad : 0) + (s.group !== undefined ? pad : 0) : 0);
      else if (s.group !== undefined) x += pad;
      s.x = x;
      x += s.width;
    });
    const last = row[row.length - 1];
    return x + (last?.group !== undefined ? pad : 0);
  };
  const rows: Slot[][] = [];
  for (let i = layers.length - 1; i >= 1; i--) if (layers[i].length) rows.push(layers[i]);
  const widths = rows.map(pack);

  // 4. The inputs under them: one row while it is no wider than the decisions, else two, the second half a step aside.
  const inputRow = layers[0];
  let stagger: Slot[] | null = null;
  if (inputRow.length) {
    const oneRow = pack(inputRow);
    if (inputRow.length > perRow && oneRow > Math.max(900, ...widths.map((w) => w * 1.3))) {
      const first = inputRow.filter((_, i) => i % 2 === 0);
      stagger = inputRow.filter((_, i) => i % 2 === 1);
      rows.push(first, stagger);
      widths.push(pack(first), pack(stagger));
    } else {
      rows.push(inputRow);
      widths.push(oneRow);
    }
  }
  const widest = Math.max(0, ...widths);
  rows.forEach((row, r) => {
    let shift = (widest - widths[r]) / 2;
    if (row === stagger && row.length) shift += Math.min(60, (row[0].width + hSpacing) / 2);
    for (const s of row) s.x += shift;
  });

  // 5. Rows stacked from the top. A row that holds a group keeps the height of its label.
  let y = 0;
  rows.forEach((row, r) => {
    const grouped = row.some((s) => s.group !== undefined);
    const height = Math.max(...row.map((s) => s.height));
    if (grouped) y += DMD_BOX.groupLabel + pad;
    for (const s of row) s.y = y + (height - s.height) / 2;
    y += height + (grouped ? pad : 0);
    const next = rows[r + 1];
    // The two rows of inputs are one band: they sit close.
    y += next && next === stagger ? 26 : vSpacing;
  });

  const placed = new Map<string, Slot>();
  for (const row of rows) for (const s of row) placed.set(s.key, s);
  const centreY = (keys: string[]): number | null => {
    const at = keys.map((k) => placed.get(k)).filter((s): s is Slot => !!s);
    return at.length ? at.reduce((sum, s) => sum + s.y + s.height / 2, 0) / at.length : null;
  };
  const left = Math.min(0, ...[...placed.values()].map((s) => s.x - (s.group !== undefined ? pad : 0)));
  const right = Math.max(0, ...[...placed.values()].map((s) => s.x + s.width + (s.group !== undefined ? pad : 0)));

  // 6. A column beside the rows: each entry at the height of what it serves, pushed down past the one before it.
  const column = (entries: { slot: Slot; wanted: number | null }[], x: (s: Slot) => number): void => {
    const ordered = entries
      .map((e, i) => ({ ...e, i }))
      .sort((a, b) => (a.wanted ?? Infinity) - (b.wanted ?? Infinity) || a.i - b.i);
    let cursor = 0;
    for (const { slot, wanted } of ordered) {
      slot.x = x(slot);
      slot.y = Math.max(cursor, wanted === null ? cursor : wanted - slot.height / 2);
      cursor = slot.y + slot.height + 14;
      placed.set(slot.key, slot);
    }
  };
  const users = new Map<string, string[]>();
  for (const d of decisions) {
    for (const k of [...(d.knowledge ?? []), ...(d.authority ?? [])]) users.set(k, [...(users.get(k) ?? []), dmdKey("decision", d.name)]);
  }
  column(
    uniqueNamed(def.knowledge).map((k) => ({
      slot: { key: dmdKey("knowledge", k.name), ...knowledgeNodeSize(k.name), x: 0, y: 0 },
      wanted: centreY(users.get(k.name) ?? []),
    })),
    () => right + 80,
  );
  const readers = new Map<string, string[]>();
  for (const [table, bars] of barsRead(def)) for (const b of bars) readers.set(b, [...(readers.get(b) ?? []), dmdKey("decision", table)]);
  const barSlots = uniqueNamed(def.bars).map((b) => ({
    slot: { key: dmdKey("bar", b.name), ...barNodeSize(b), x: 0, y: 0 } as Slot,
    wanted: centreY(readers.get(b.name) ?? []),
  }));
  column(barSlots, (s) => left - 70 - s.width);

  // 7. Everything moved so the drawing starts at a margin.
  const all = [...placed.values()];
  const minX = Math.min(0, ...all.map((s) => s.x - (s.group !== undefined ? pad : 0)));
  const minY = Math.min(0, ...all.map((s) => s.y - (s.group !== undefined ? pad + DMD_BOX.groupLabel : 0)));
  const boxes: Record<string, LayoutBox> = {};
  for (const s of all) {
    boxes[s.key] = { x: Math.round(s.x - minX + 40), y: Math.round(s.y - minY + 40), width: s.width, height: s.height };
  }
  return boxes;
}

export interface DmdGroupBox {
  name: string;
  /** `group:<name>`. */
  focus: string;
  questions: string[];
  box: LayoutBox;
}

/** The box of each group the document writes, around its questions wherever they now sit. */
export function decisionGroupBoxes(model: DecisionModelDefinition, positions: Readonly<Record<string, LayoutBox>>): DmdGroupBox[] {
  const out: DmdGroupBox[] = [];
  for (const g of requestGroups(safeModel(model))) {
    if (!g.declared) continue;
    const boxes = g.questions.map((q) => positions[dmdKey("decision", q)]).filter((b): b is LayoutBox => !!b);
    if (!boxes.length) continue;
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const r = Math.max(...boxes.map((b) => b.x + b.width));
    const b = Math.max(...boxes.map((b) => b.y + b.height));
    out.push({
      name: g.name,
      focus: dmdKey("group", g.name),
      questions: g.questions,
      box: {
        x: x - DMD_BOX.groupPad,
        y: y - DMD_BOX.groupPad - DMD_BOX.groupLabel,
        width: r - x + DMD_BOX.groupPad * 2,
        height: b - y + DMD_BOX.groupPad * 2 + DMD_BOX.groupLabel,
      },
    });
  }
  return out;
}

/** Where a table's row sits inside its box: the band of rule `index` (from 0, the failure route last). */
export function decisionRowBox(box: LayoutBox, lines: number, index: number): LayoutBox {
  return {
    x: box.x,
    y: box.y + DMD_BOX.headerHeight + lines * DMD_BOX.lineHeight + DMD_BOX.rowGap + index * DMD_BOX.rowHeight,
    width: box.width,
    height: DMD_BOX.rowHeight,
  };
}
