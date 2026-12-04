/**
 * One run of a decision model as marks on its drawing (Spec 85): what each
 * decision gave, which rule of a table decided, and which lines the deciding
 * rule read.
 *
 * The marks are computed from a `DecisionRun`, which the evaluator already made
 * from recorded answers. Nothing here asks an engine, and nothing here decides:
 * a person's decision with no ruling is marked as waiting, never as given.
 *
 * Every mark is keyed by a focus name, so the drawing that shows a run and the
 * stage that lights an element name the same thing.
 *
 * Pure.
 */
import { safeModel, type DecisionModelDefinition } from "./definition.js";
import type { DecisionRun, DmdDecisionResult } from "./evaluate.js";
import { dmdKey, dmdRuleKey } from "./layout.js";

/** `given`: it has an outcome or an answer. `waits`: a person has not ruled. `failed`: no outcome. `idle`: not run. */
export type DmdNodeState = "given" | "waits" | "failed" | "idle";

export interface DmdNodeMark {
  state: DmdNodeState;
  /** A few words for the box: `yes 0.85`, `→ hold_for_person`, `awaits a ruling`. */
  note: string;
}

/** `decided`: the rule that gave the outcome. `passed`: tried, and did not hold. */
export type DmdRowState = "decided" | "passed";

export interface DmdRunMarks {
  /** One line for the whole run. */
  caption?: string;
  /** By element key: `decision:band`, `bar:owner_at`. */
  nodes: Record<string, DmdNodeMark>;
  /** By rule key: `rule:band.2`, `rule:band.failure`. */
  rows: Record<string, DmdRowState>;
  /** The lines the deciding rule read, by `from` + U+0000 + `to`. */
  edges: Record<string, true>;
}

const num = (v: number): string => (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : "?");

function noteOf(r: DmdDecisionResult): DmdNodeMark {
  switch (r.status) {
    case "answered": {
      const a = r.answer;
      if (a?.type === "noul") return { state: "given", note: `yes ${num(a.yes)}` };
      if (a?.type === "choice") return { state: "given", note: `${a.choice} ${num(a.confidence)}` };
      if (a?.type === "score") return { state: "given", note: `score ${num(a.score)}` };
      return { state: "given", note: "answered" };
    }
    case "decided":
      return { state: "given", note: `→ ${r.outcome ?? (r.outcomes ?? []).join(", ")}` };
    case "ruled":
      return { state: "given", note: `ruled ${r.outcome ?? ""}`.trim() };
    case "awaiting_owner":
      return { state: "waits", note: r.kind === "person" ? "awaits a ruling" : "awaits a person" };
    case "failed":
      return { state: "failed", note: r.outcome ? `fails → ${r.outcome}` : "fails" };
    case "missing":
      return { state: "failed", note: "no answer" };
    case "invalid":
      return { state: "failed", note: "answer not valid" };
    case "no_rule":
      return { state: "failed", note: "no rule holds" };
    case "conflict":
      return { state: "failed", note: "rules conflict" };
    case "not_evaluable":
      return { state: "idle", note: "not run: words only" };
    default:
      return { state: "failed", note: "error" };
  }
}

/** The marks of `run` on `model`'s drawing. */
export function decisionRunMarks(model: DecisionModelDefinition, run: DecisionRun | null | undefined): DmdRunMarks {
  const def = safeModel(model);
  const marks: DmdRunMarks = { nodes: {}, rows: {}, edges: {} };
  if (!run || !Array.isArray(run.results)) return marks;
  const decisions = new Set(def.decisions.map((d) => d.name));
  const inputs = new Set((def.inputs ?? []).map((i) => i?.name));

  for (const r of run.results) {
    if (!r || typeof r.decision !== "string") continue;
    const key = dmdKey("decision", r.decision);
    marks.nodes[key] = noteOf(r);
    if (r.kind !== "table") continue;
    const decided = new Set<number>(r.status === "decided" ? (r.rule !== undefined ? [r.rule] : (r.rules ?? [])) : []);
    for (const t of r.trace ?? []) {
      if (decided.has(t.rule)) marks.rows[dmdRuleKey(r.decision, t.rule)] = "decided";
      else if (t.held === false) marks.rows[dmdRuleKey(r.decision, t.rule)] = "passed";
      if (!decided.has(t.rule)) continue;
      for (const read of Object.keys(t.reads ?? {})) {
        const head = read.split(".")[0];
        const from = decisions.has(head) ? dmdKey("decision", head) : inputs.has(head) ? dmdKey("input", head) : null;
        if (from) marks.edges[`${from}\u0000${key}`] = true;
      }
    }
    if (r.status === "failed") marks.rows[dmdRuleKey(r.decision, "failure")] = "decided";
  }

  // A bar tried at another value says so on its chip.
  for (const b of def.bars ?? []) {
    if (!b || typeof b.name !== "string") continue;
    const tried = run.bars?.[b.name];
    if (typeof tried === "number" && tried !== b.value) marks.nodes[dmdKey("bar", b.name)] = { state: "idle", note: `${b.name} = ${num(tried)} (tried)` };
  }

  const last = [...run.results].reverse().find((r) => r.kind === "table" && r.status !== "not_evaluable");
  if (last) marks.caption = `${last.decision}: ${noteOf(last).note.replace(/^→ /, "")}`;
  return marks;
}
