/**
 * The runner — one whole run of a decision model from its document (Spec 85).
 *
 * `runDecision` takes the document as it is stored, the value of each input,
 * and a TRANSPORT: the one thing that reaches an engine. For each request the
 * model makes (one per group) it builds the request, hands it to the transport,
 * and keeps the answers as they were given. Then the tables are applied by the
 * same evaluator every other caller uses, and one ledger line comes back in the
 * format's own shape: it names the definition (name, version, sha256 of the
 * document) and each input by its sha256 and its length.
 *
 * `replayDecision` is the other half: a recorded run goes through the
 * document's tables again, by its id. It takes no transport, so it can ask
 * nothing.
 *
 * Nothing is sent from here, no file is read or written, and no clock is read:
 * the caller gives the transport and the time, and writes the line.
 *
 * Pure — no I/O of its own.
 */
import {
  DMD_INPUT_TYPES,
  decisionOf,
  decisionsInOrder,
  isDecisionModelDefinition,
  own,
  questionsBehind,
  requestGroups,
  safeModel,
  type DecisionModelDefinition,
  type DmdInputType,
  type DmdRequestGroup,
} from "./definition.js";
import { toEngineRequest, type EngineRequest } from "./engine.js";
import { evaluateDecisions, formatDecisionRun, type DecisionRun, type DmdDecisionResult, type DmdResultStatus } from "./evaluate.js";
import { formatLedgerReplayRun, replayLedger, type LedgerReplayRun } from "./ledger.js";
import { sha256Hex, utf8Bytes } from "./sha256.js";
import { validateDecisionModel } from "./validate.js";

/**
 * What one request may weigh. The engine refuses a request past its limits with
 * an error for the whole call, so the runner checks before it sends: one input
 * over the bound stops the one request that carries it, and the run goes on.
 */
export const ENGINE_LIMITS = {
  /** The most one input may weigh, in UTF-8 bytes. */
  MAX_INPUT_BYTES: 64_000,
  /** The most one request may weigh as JSON, in UTF-8 bytes. */
  MAX_REQUEST_BYTES: 256_000,
  /** The most questions one request may hold. */
  MAX_QUESTIONS: 64,
} as const;

/** What a transport gives back for one request. Anything else it carries is not read. */
export interface EngineResponse {
  /** Each question's answer, by name, in the engine's own shape. */
  answers?: Record<string, unknown> | null;
  /** The model that answered, when the engine says. */
  model?: string | null;
  /** The engine's own id for the call. */
  run_id?: string | null;
  /** What the engine charged for the request's input, when it says. */
  paid_input_tokens?: number | null;
  /** False when nothing left the host: a file answered, or the request was only shown. */
  sent?: boolean;
}

export interface DecisionTransportContext {
  /** The request's name: a group of the document, or one the loom made. */
  group: string;
  questions: string[];
  definition: { name: string; version: string | null; sha256: string };
}

/**
 * The one thing that reaches an engine. The runner hands it one request per
 * group and waits. It may throw: the request is then recorded as failed, and
 * an error that carries `sent: false` says nothing left the host.
 */
export type DecisionTransport = (request: EngineRequest, context: DecisionTransportContext) => EngineResponse | Promise<EngineResponse>;

export interface RunDecisionOptions {
  transport: DecisionTransport;
  /** When the run is made, as ISO text. The runner reads no clock. */
  at: string;
  /** Who runs it. */
  by?: string | null;
  /** What is decided, in a few words. */
  subject?: string | null;
  /** The run's id. `decisionId(name, at)` when omitted. */
  id?: string;
  /** The provider's model, in place of the document's binding. */
  model?: string;
  /** How far to turn the options of each question that rotates: the count of runs before this one. */
  rotation?: number;
  /** Other bounds than `ENGINE_LIMITS`. */
  limits?: { maxInputBytes?: number; maxRequestBytes?: number; maxQuestions?: number };
}

/** One request of a run, as the line keeps it. */
export interface DecisionRunRequest {
  group: string;
  questions: string[];
  /** Whether the request may have left the host. */
  sent: boolean;
  model: string | null;
  run_id: string | null;
  /** The request's size as JSON, in UTF-8 bytes. Null when it was not weighed: it could not be built, or an input was over its bound. */
  request_bytes: number | null;
  paid_input_tokens?: number;
  /** Why it was not answered. */
  error?: string;
}

export type DecisionRunProblemCode =
  | "input_over_limit"
  | "request_over_limit"
  | "too_many_questions"
  | "no_value"
  | "request_not_built"
  | "transport_failed"
  | "no_answer"
  | "invalid_answer";

export interface DecisionRunProblem {
  code: DecisionRunProblemCode;
  /** The request it stopped or touched. */
  group: string;
  input?: string;
  question?: string;
  message: string;
}

/** A run's line of the ledger, in the format's own shape. */
export interface DecisionLedgerLine {
  kind: "decision";
  id: string;
  at: string;
  by: string | null;
  subject: string | null;
  definition: { name: string; version: string | null; sha256: string };
  /** Each input given, by the sha256 of its whole value and its length in characters. */
  inputs: Record<string, { sha256: string; length: number }>;
  /** The inputs a table reads, so the line replays. No other value is kept. */
  values: Record<string, unknown>;
  engine: DecisionRunRequest[];
  /** The order each choice's options were sent in, when a question rotates. */
  option_order?: Record<string, string[]>;
  /** Each question's answer as the engine gave it. Null: it was asked for and never came. */
  answers: Record<string, unknown>;
  /** Each table's outcome. A table that collects gives a list. */
  outcomes: Record<string, string | string[]>;
  /** What each table and each person's decision is in this run. */
  status: Record<string, DmdResultStatus>;
  /** The rule that decided each table, from 1. Null when none did. */
  rule: Record<string, number | null>;
}

export interface DecisionRunRecord {
  /** Every request was answered, every answer could be read and every table gave an outcome or waits on its owner. */
  ok: boolean;
  /** Why nothing was run. Nothing was sent, and there is no line. */
  refused?: string;
  run: DecisionRun | null;
  line: DecisionLedgerLine | null;
  problems: DecisionRunProblem[];
}

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** A run's id: the capitals of the model's name, then the time to the millisecond. */
export function decisionId(name: string, at: string): string {
  const prefix = String(name ?? "").replace(/[^A-Z]/g, "").toLowerCase() || "dm";
  return `${prefix}-${String(at).replace(/[^0-9]/g, "").slice(0, 17)}`;
}

/** A value as the text that is hashed and measured: a text as it is, anything else as JSON writes it. */
function textOf(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
}

/** What a decision gives a question that waits on it: a noul's yes, a choice's option, a score, a table's outcome, a ruling. */
function valueOf(r: DmdDecisionResult | undefined): unknown {
  if (!r) return undefined;
  if (r.kind === "question") {
    if (r.status !== "answered" || !r.answer) return undefined;
    return r.answer.type === "noul" ? r.answer.yes : r.answer.type === "choice" ? r.answer.choice : r.answer.score;
  }
  if (r.status === "awaiting_owner") return undefined;
  return r.outcomes ?? r.outcome;
}

/**
 * One whole run. Never throws, whatever the document, the values or the
 * transport do: what stops the run before anything is sent is `refused`, and
 * what stops one request is a problem of that request, kept on the line.
 */
export async function runDecision(
  document: string | Uint8Array,
  values: Record<string, unknown> | null,
  options: RunDecisionOptions,
): Promise<DecisionRunRecord> {
  const refuse = (refused: string): DecisionRunRecord => ({ ok: false, refused, run: null, line: null, problems: [] });
  const opts: RunDecisionOptions = isObject(options) ? options : ({} as RunDecisionOptions);

  // ── The document, as it is stored ──────────────────────────────────────────
  let parsed: unknown;
  try {
    const text = typeof document === "string" ? document : new TextDecoder("utf-8").decode(document);
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    return refuse(`The document cannot be read as JSON: ${message(e)}`);
  }
  if (!isDecisionModelDefinition(parsed)) {
    return refuse('The document is not a decision model (it needs a "decisions" list, and no "state", "entities", "participants" or "members").');
  }
  const def = safeModel(parsed);
  const name = typeof def.settings.name === "string" ? def.settings.name : "";
  const errors = validateDecisionModel(parsed).filter((e) => e.severity !== "warning");
  if (errors.length) {
    return refuse(`${errors.length} problem(s) in '${name}', so it is not run and nothing was sent: ${errors.map((e) => `[${e.ruleId}] ${e.message}`).join("; ")}`);
  }
  if (typeof opts.at !== "string" || !ISO_TIME.test(opts.at) || Number.isNaN(Date.parse(opts.at))) {
    return refuse(`\`at\` is not a time in ISO form (2026-12-04T05:06:07.089Z): ${JSON.stringify(opts.at)}`);
  }

  // ── The values: every input a decision requires, and nothing the model does not name ──
  const given = isObject(values) ? values : {};
  const inputs = (def.inputs ?? []).filter((i) => typeof i.name === "string" && i.name);
  const inputNames = inputs.map((i) => i.name);
  const has = (n: string): boolean => own(given, n) !== undefined && own(given, n) !== null;
  const unknown = Object.keys(given).filter((k) => !inputNames.includes(k));
  if (unknown.length) {
    return refuse(
      `${unknown.map((k) => `\`${k}\``).join(", ")} ${unknown.length === 1 ? "is not an input" : "are not inputs"} of '${name}' (its inputs: ${inputNames.join(", ") || "none"}). Nothing was sent.`,
    );
  }
  const required = new Set(def.decisions.flatMap((d) => d.requires ?? []));
  const absent = inputNames.filter((n) => required.has(n) && !has(n));
  if (absent.length) return refuse(`'${name}' needs a value for: ${absent.join(", ")}. A missing value is not sent as an empty one, and nothing was sent.`);
  for (const input of inputs) {
    if (!has(input.name) || !DMD_INPUT_TYPES.includes(input.type as DmdInputType)) continue;
    const v = given[input.name];
    if (typeof v !== input.type || (typeof v === "number" && !Number.isFinite(v))) {
      return refuse(`The input \`${input.name}\` is a ${input.type}, and the value given is ${typeof v === "object" ? "an object" : `a ${typeof v}`}. Nothing was sent.`);
    }
  }
  const inputValues: Record<string, unknown> = Object.fromEntries(inputNames.filter(has).map((n) => [n, given[n]]));

  const definition = {
    name,
    version: typeof def.settings.version === "string" && def.settings.version.trim() ? def.settings.version : null,
    sha256: sha256Hex(document),
  };
  // A bound the caller gives is a number above zero, or it is the runner's own: nothing turns a bound off.
  const bound = (asked: number | undefined, fallback: number): number => (typeof asked === "number" && Number.isFinite(asked) && asked > 0 ? asked : fallback);
  const maxInputBytes = bound(opts.limits?.maxInputBytes, ENGINE_LIMITS.MAX_INPUT_BYTES);
  const maxRequestBytes = bound(opts.limits?.maxRequestBytes, ENGINE_LIMITS.MAX_REQUEST_BYTES);
  const maxQuestions = bound(opts.limits?.maxQuestions, ENGINE_LIMITS.MAX_QUESTIONS);

  // ── The requests, each when what it waits on is known ──────────────────────
  const answers: Record<string, unknown> = {};
  const engine: DecisionRunRequest[] = [];
  const problems: DecisionRunProblem[] = [];
  const optionOrder: Record<string, string[]> = {};
  /** The questions whose request is behind us, answered or not. */
  const asked = new Set<string>();
  /** A decision is settled once every question it rests on has been asked: only then is its value the run's. */
  const settled = (decision: string): boolean => {
    const behind = questionsBehind(def, decision);
    if (decisionOf(def, decision)?.logic?.kind === "question") behind.add(decision);
    return [...behind].every((q) => asked.has(q));
  };
  /** The decisions a request's questions wait on. */
  const waitsOn = (g: DmdRequestGroup): string[] => [
    ...new Set(g.questions.flatMap((q) => decisionOf(def, q)?.requires ?? []).filter((r) => !inputNames.includes(r) && decisionOf(def, r))),
  ];

  const ask = async (g: DmdRequestGroup, known: Map<string, unknown>): Promise<void> => {
    const entry: DecisionRunRequest = { group: g.name, questions: [...g.questions], sent: false, model: null, run_id: null, request_bytes: null };
    engine.push(entry);
    const stop = (found: Omit<DecisionRunProblem, "group">[]): void => {
      for (const f of found) problems.push({ code: f.code, group: g.name, ...(f.input ? { input: f.input } : {}), message: f.message });
      entry.error = found.map((f) => f.message).join("; ");
      for (const q of g.questions) answers[q] = null;
    };

    const lacking = waitsOn(g).filter((d) => !known.has(d));
    if (lacking.length) {
      return stop([{ code: "no_value", message: `the request \`${g.name}\` waits on ${lacking.map((d) => `\`${d}\``).join(", ")}, which gave no value in this run; it was not sent` }]);
    }
    let request: EngineRequest;
    try {
      request = toEngineRequest(def, { ...inputValues, ...Object.fromEntries(known) }, { group: g.name, model: opts.model, rotation: opts.rotation });
    } catch (e) {
      return stop([{ code: "request_not_built", message: `the request \`${g.name}\` could not be built, and was not sent: ${message(e)}` }]);
    }
    // Each input is weighed as the engine receives it. One over the bound stops this request, and only this one.
    const heavy = Object.entries(request.state)
      .map(([input, v]) => ({ input, bytes: utf8Bytes(textOf(v)).length }))
      .filter((w) => w.bytes > maxInputBytes);
    if (heavy.length) {
      return stop(
        heavy.map((w) => ({
          code: "input_over_limit" as const,
          input: w.input,
          message: `the input \`${w.input}\` is ${w.bytes} bytes, over the ${maxInputBytes} the engine takes for one input; the request \`${g.name}\` was not sent`,
        })),
      );
    }
    if (g.questions.length > maxQuestions) {
      return stop([{ code: "too_many_questions", message: `the request \`${g.name}\` holds ${g.questions.length} questions, over the ${maxQuestions} the engine takes; it was not sent` }]);
    }
    entry.request_bytes = utf8Bytes(JSON.stringify(request)).length;
    if (entry.request_bytes > maxRequestBytes) {
      return stop([{ code: "request_over_limit", message: `the request \`${g.name}\` is ${entry.request_bytes} bytes of JSON, over the ${maxRequestBytes} the engine takes; it was not sent` }]);
    }
    for (const [q, question] of Object.entries(request.questions)) {
      const logic = decisionOf(def, q)?.logic;
      if (logic?.kind === "question" && logic.rotate && isObject(question.criteria)) optionOrder[q] = Object.keys(question.criteria);
    }

    let response: EngineResponse;
    try {
      response = await opts.transport(request, { group: g.name, questions: [...g.questions], definition: { ...definition } });
    } catch (e) {
      // The request was handed over: it may have left the host, unless the transport says it did not.
      entry.sent = !(isObject(e) && e.sent === false);
      return stop([{ code: "transport_failed", message: `the request \`${g.name}\` was not answered: ${message(e)}` }]);
    }
    if (!isObject(response) || !isObject(response.answers)) {
      entry.sent = !(isObject(response) && response.sent === false);
      return stop([{ code: "transport_failed", message: `the transport gave no answers for the request \`${g.name}\`` }]);
    }
    entry.sent = response.sent !== false;
    entry.model = typeof response.model === "string" && response.model ? response.model : (request.model ?? null);
    entry.run_id = typeof response.run_id === "string" && response.run_id ? response.run_id : null;
    if (typeof response.paid_input_tokens === "number" && Number.isFinite(response.paid_input_tokens)) entry.paid_input_tokens = response.paid_input_tokens;
    for (const q of g.questions) {
      const answer = own(response.answers, q);
      answers[q] = answer === undefined ? null : answer;
      if (answers[q] === null) problems.push({ code: "no_answer", group: g.name, question: q, message: `the engine gave no answer to \`${q}\`` });
    }
  };

  let waiting = requestGroups(def).filter((g) => g.questions.length);
  const groupOf = new Map(waiting.flatMap((g) => g.questions.map((q) => [q, g.name] as const)));
  while (waiting.length) {
    const ready = waiting.filter((g) => waitsOn(g).every(settled));
    // Requirements that go in a circle are refused by the rules (D004), so something is always ready.
    if (!ready.length) break;
    waiting = waiting.filter((g) => !ready.includes(g));
    const so_far = evaluateDecisions(def, { values: inputValues, answers });
    const known = new Map<string, unknown>();
    for (const r of so_far.results) {
      const v = valueOf(r);
      if (v !== undefined && settled(r.decision)) known.set(r.decision, v);
    }
    for (const g of ready) {
      await ask(g, known);
      for (const q of g.questions) asked.add(q);
    }
  }
  for (const g of waiting) await ask(g, new Map());

  // ── The tables, applied by the evaluator every caller uses ─────────────────
  const run = evaluateDecisions(def, { values: inputValues, answers });
  for (const r of run.results) {
    if (r.kind === "question" && r.status === "invalid") {
      problems.push({
        code: "invalid_answer",
        group: groupOf.get(r.decision) ?? r.decision,
        question: r.decision,
        message: `the answer to \`${r.decision}\` breaks its contract, and no number is read from it: ${(r.failures ?? []).join("; ")}`,
      });
    }
  }

  // ── The line ───────────────────────────────────────────────────────────────
  const tableReads = new Set(def.decisions.filter((d) => d.logic?.kind === "table").flatMap((d) => d.requires ?? []));
  const outcomes: Record<string, string | string[]> = {};
  const status: Record<string, DmdResultStatus> = {};
  const rule: Record<string, number | null> = {};
  for (const r of run.results) {
    if (r.kind !== "table" && r.kind !== "person") continue;
    status[r.decision] = r.status;
    if (r.kind === "table") rule[r.decision] = r.rule ?? null;
    if (r.outcomes) outcomes[r.decision] = [...r.outcomes];
    else if (r.outcome !== undefined) outcomes[r.decision] = r.outcome;
  }
  const line: DecisionLedgerLine = {
    kind: "decision",
    id: typeof opts.id === "string" && opts.id ? opts.id : decisionId(name, opts.at),
    at: opts.at,
    by: typeof opts.by === "string" && opts.by ? opts.by : null,
    subject: typeof opts.subject === "string" && opts.subject ? opts.subject : null,
    definition,
    inputs: Object.fromEntries(
      Object.entries(inputValues).map(([n, v]) => {
        const text = textOf(v);
        return [n, { sha256: sha256Hex(text), length: text.length }];
      }),
    ),
    values: Object.fromEntries(Object.entries(inputValues).filter(([n]) => tableReads.has(n))),
    engine,
    ...(Object.keys(optionOrder).length ? { option_order: optionOrder } : {}),
    answers: Object.fromEntries(
      decisionsInOrder(def)
        .filter((d) => d.logic?.kind === "question" && Object.hasOwn(answers, d.name))
        .map((d) => [d.name, answers[d.name]]),
    ),
    outcomes,
    status,
    rule,
  };
  const settledWell = run.results.every((r) => r.kind === "question" || r.status === "decided" || r.status === "awaiting_owner" || r.status === "ruled");
  return { ok: problems.length === 0 && settledWell && !run.problem, run, line, problems };
}

/** A run as lines a person can read: each decision, then each request and what became of it, then the line's id. */
export function formatDecisionRunRecord(record: DecisionRunRecord): string {
  if (!record.run || !record.line) return record.refused ?? "Nothing was run.";
  const lines = [formatDecisionRun(record.run)];
  for (const e of record.line.engine) {
    const what = e.error
      ? `not answered: ${e.error}`
      : `answered by ${e.model ?? "an unnamed model"}${e.run_id ? ` (run ${e.run_id})` : ""}${e.paid_input_tokens !== undefined ? `, ${e.paid_input_tokens} input tokens paid` : ""}`;
    lines.push(`request ${e.group}: ${e.questions.join(", ")} · ${what} · ${e.sent ? `sent, ${e.request_bytes} bytes` : "nothing was sent"}`);
  }
  const d = record.line.definition;
  lines.push(`${record.line.id} · ${d.name} ${d.version ?? "(no version)"} · sha256 ${d.sha256.slice(0, 12)}…`);
  return lines.join("\n");
}

export interface DecisionReplay {
  id: string;
  /** Whether the ledger holds a run with this id. */
  found: boolean;
  /** The replayed run, with its rule trace and its rulings in force. Null when not found. */
  run: LedgerReplayRun | null;
  /** The sha256 of the document the run pinned, when its line holds one. */
  pinned_sha256: string | null;
  /** Whether the document replayed through is the one the run pinned. Null when either hash is not known. */
  document_matches: boolean | null;
}

/**
 * One recorded run, by its id, through the document's tables again. The
 * answers are the line's. There is no transport here, so nothing can be asked:
 * a change of policy is tried on recorded judgment before it is used.
 *
 * `lines` is the whole ledger, parsed, with `null` for a line left out. The
 * rulings and withdrawals that name the run are read with it. `sha256` is the
 * hash of the document replayed through, to say whether it is the one the run
 * pinned. `bars` tries other bar values on the same answers.
 */
export function replayDecision(
  model: DecisionModelDefinition,
  lines: readonly unknown[],
  id: string,
  opts: { bars?: Record<string, number> | null; sha256?: string } = {},
): DecisionReplay {
  const def = safeModel(model);
  const key = typeof def.rulings?.key === "string" && def.rulings.key ? def.rulings.key : "decision_id";
  // Every other line is left out as `null`, so the ones kept keep the ledger's own numbers.
  const kept = lines.map((l) => (isObject(l) && (l.kind === "decision" ? l.id === id : l[key] === id) ? l : null));
  const run = replayLedger(def, kept, { bars: opts.bars }).runs[0] ?? null;
  if (!run) return { id, found: false, run: null, pinned_sha256: null, document_matches: null };
  const line = lines[run.line - 1];
  const pinned = isObject(line) && isObject(line.definition) && typeof line.definition.sha256 === "string" ? line.definition.sha256 : null;
  return { id, found: true, run, pinned_sha256: pinned, document_matches: pinned === null || !opts.sha256 ? null : pinned === opts.sha256 };
}

/** A replayed run as one line a person can read. */
export function formatDecisionReplay(replay: DecisionReplay): string {
  if (!replay.found || !replay.run) return `no run ${replay.id} in the ledger`;
  const other = replay.document_matches === false ? ` · replayed through another document than the one the run pinned (sha256 ${String(replay.pinned_sha256).slice(0, 12)}…)` : "";
  return `${formatLedgerReplayRun(replay.run)}${other}`;
}
