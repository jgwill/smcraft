/**
 * A run of a decision model, on files (Spec 85): the document read from disk,
 * the values from `name=value` and `name=@file`, the transport chosen, and the
 * one ledger line appended where the run says. `smcx decide` and the MCP
 * server's `run_decision` are both this, so the two cannot disagree.
 *
 * The run itself is the protocol's `runDecision`. What is here is what a pure
 * function cannot do: read a file, read the clock, and write the line.
 *
 * Three things a run needs before anything is sent, and it is refused without
 * them: a ledger to write to, who runs it, and something that answers (the
 * engine's key in the environment, or an answers file). A dry run needs none:
 * it builds each request, shows its size, sends nothing and writes nothing.
 *
 * `replayRecorded` is the other half: recorded runs, by their ids, through the
 * document's tables. It asks no engine and writes nothing.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  bindingOf,
  decisionId,
  isDecisionModelDefinition,
  isDmdfPath,
  replayDecision,
  requestGroups,
  runDecision,
  safeModel,
  sha256Hex,
  type DecisionModelDefinition,
  type DecisionReplay,
  type DecisionRunProblem,
  type DecisionRunRecord,
  type DecisionTransport,
  type EngineRequest,
} from "@miadi/stateloom-protocol";
import { engineTransport, fileTransport, resolveEngine } from "./transports.js";

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A path under the home when it starts with `~`. */
const underHome = (path: string, home: string): string => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);

// ── The values ───────────────────────────────────────────────────────────────

/**
 * Input values from `name=value` and `name=@file` (the file's text, without
 * the blank space around it). Each is read as the type its input declares: a
 * `number` input becomes a number, a `boolean` one true or false, and any
 * other stays the text it is. A name the model does not have is passed on:
 * the runner refuses it and lists the model's inputs.
 */
export function parseValues(args: readonly string[], def: DecisionModelDefinition, cwd: string = process.cwd(), home: string = homedir()): Record<string, unknown> {
  const types = new Map((safeModel(def).inputs ?? []).map((i) => [i.name, i.type]));
  const out: Record<string, unknown> = {};
  for (const arg of args) {
    const cut = arg.indexOf("=");
    if (cut <= 0) throw new Error(`\`${arg}\` is not name=value (or name=@file)`);
    const name = arg.slice(0, cut);
    let text = arg.slice(cut + 1);
    if (Object.hasOwn(out, name)) throw new Error(`\`${name}\` is given twice`);
    if (text.startsWith("@")) {
      const file = resolve(cwd, underHome(text.slice(1), home));
      try {
        text = readFileSync(file, "utf8").trim();
      } catch (e) {
        throw new Error(`the file for \`${name}\` cannot be read: ${file} (${message(e)})`);
      }
    }
    const type = types.get(name);
    if (type === "number") {
      const n = Number(text);
      if (!text.trim() || !Number.isFinite(n)) throw new Error(`\`${name}\` is a number, and ${JSON.stringify(text.slice(0, 40))} is not one`);
      out[name] = n;
    } else if (type === "boolean") {
      if (text !== "true" && text !== "false") throw new Error(`\`${name}\` is true or false, and ${JSON.stringify(text.slice(0, 40))} is neither`);
      out[name] = text === "true";
    } else out[name] = text;
  }
  return out;
}

// ── The ledger ───────────────────────────────────────────────────────────────

/** A path as a document or a caller wrote it, made whole: under the home for `~`, and beside the document when it has no root. */
export function pathBeside(doc: string, named: string, home: string = homedir()): string {
  const path = underHome(named, home);
  return isAbsolute(path) ? path : resolve(dirname(doc), path);
}

/**
 * Where a run is written: the path given, else the document's `rulings.ledger`.
 * Null when neither names one. A snapshot is a copy to read, and a run is
 * never written to it.
 */
export function resolveLedgerPath(doc: string, def: DecisionModelDefinition, given?: string, home: string = homedir()): string | null {
  const named = given ?? safeModel(def).rulings?.ledger;
  return typeof named === "string" && named ? pathBeside(doc, named, home) : null;
}

/** Every line of a ledger in its place, so each keeps the file's own number: `null` for a blank one. */
export function readLedgerLines(path: string): { lines: unknown[]; unreadable: number[] } {
  const unreadable: number[] = [];
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((raw, i) => {
      if (!raw.trim()) return null;
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        unreadable.push(i + 1);
        return { kind: "unreadable" };
      }
    });
  return { lines, unreadable };
}

function appendLine(path: string, line: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  // A ledger whose last line was left without its end gets it first: a line is never joined to another.
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  appendFileSync(path, `${before && !before.endsWith("\n") ? "\n" : ""}${JSON.stringify(line)}\n`, "utf8");
}

// ── The document ─────────────────────────────────────────────────────────────

type Loaded = { doc: string; bytes: Buffer; def: DecisionModelDefinition; name: string } | { refused: string };

function loadDocument(path: string): Loaded {
  const doc = resolve(path);
  if (!isDmdfPath(doc)) return { refused: `${doc} is not a decision model (.dmdf.json).` };
  if (!existsSync(doc)) return { refused: `no decision model at ${doc}` };
  let bytes: Buffer;
  let parsed: unknown;
  try {
    bytes = readFileSync(doc);
    parsed = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    return { refused: `the document ${doc} cannot be read: ${message(e)}` };
  }
  if (!isDecisionModelDefinition(parsed)) return { refused: `${doc} does not hold a decision model (it needs a "decisions" list).` };
  const def = safeModel(parsed);
  return { doc, bytes, def, name: typeof def.settings.name === "string" ? def.settings.name : "" };
}

// ── A run ────────────────────────────────────────────────────────────────────

export interface DecideOptions {
  /** The `.dmdf.json` document. */
  doc: string;
  /** Input values, already of their type. */
  values?: Record<string, unknown>;
  /** Input values as `name=value` and `name=@file`. They win over `values`. */
  valueArgs?: readonly string[];
  /** What is decided, in a few words. */
  subject?: string;
  /** Who runs it. */
  by?: string;
  /** Where the line is written: absolute, under `~`, or beside the document. The document's `rulings.ledger` when omitted. */
  ledger?: string;
  /** A file that answers in place of the engine (`fileTransport`). Nothing is sent. */
  answers?: string;
  /** Build each request and show its size. Nothing is sent and nothing is written. */
  dry?: boolean;
  /** The provider's model, in place of the document's binding. */
  model?: string;
  /** Another bound on one input than the runner's own, in UTF-8 bytes. */
  maxInputBytes?: number;
  /** A transport of the caller's own, in place of the engine's and of a file. */
  transport?: DecisionTransport;
  /** Where the key is read. `process.env` when omitted. */
  env?: Record<string, string | undefined>;
  /** The `fetch` the engine's transport sends with. */
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Where `@file` and `answers` are looked for when they have no root. */
  cwd?: string;
  home?: string;
  /** Which surface names the options in a refusal: `--ledger` in a terminal, `ledger` through the MCP server. */
  surface?: "cli" | "mcp";
}

/** One request of a dry run: what would be sent, and its size. */
export interface DryRequest {
  group: string;
  questions: string[];
  /** Whether the request could be built and is within the engine's bounds. */
  built: boolean;
  request_bytes: number | null;
  /** About how many tokens the request is: its bytes over four. */
  estimated_tokens: number | null;
  /** Why it was not built, when it was not. */
  note?: string;
  request?: EngineRequest;
}

export interface DecideResult {
  record: DecisionRunRecord;
  /** Where the line was written. Null for a dry run and for a run that was refused. */
  ledger: string | null;
  written: boolean;
  dry: boolean;
  transport: "engine" | "file" | "dry" | "given";
  /** A dry run's requests. Empty otherwise. */
  requests: DryRequest[];
  /** Why a run that was made could not be kept. Its line is still in `record`. */
  write_error?: string;
}

/** A problem that is about the request itself, and so shows in a dry run. */
const OF_THE_REQUEST: DecisionRunProblem["code"][] = ["input_over_limit", "request_over_limit", "too_many_questions", "request_not_built"];

export async function decide(opts: DecideOptions): Promise<DecideResult> {
  const home = opts.home ?? homedir();
  const cwd = opts.cwd ?? process.cwd();
  const dry = opts.dry === true;
  const mcp = opts.surface === "mcp";
  const word = (cli: string, tool: string): string => (mcp ? `\`${tool}\`` : cli);
  const kind: DecideResult["transport"] = dry ? "dry" : opts.transport ? "given" : opts.answers ? "file" : "engine";
  const refused = (why: string): DecideResult => ({
    record: { ok: false, refused: why, run: null, line: null, problems: [] },
    ledger: null,
    written: false,
    dry,
    transport: kind,
    requests: [],
  });

  const loaded = loadDocument(opts.doc);
  if ("refused" in loaded) return refused(loaded.refused);
  const { doc, bytes, def, name } = loaded;

  let values: Record<string, unknown>;
  try {
    values = { ...(opts.values ?? {}), ...parseValues(opts.valueArgs ?? [], def, cwd, home) };
  } catch (e) {
    return refused(`${message(e)}. Nothing was sent.`);
  }

  // A run that will be written says where and by whom before anything is sent.
  const ledger = resolveLedgerPath(doc, def, opts.ledger, home);
  if (!dry) {
    if (!ledger) return refused(`'${name}' names no ledger (rulings.ledger): pass one with ${word("--ledger", "ledger")}. Nothing was sent.`);
    if (!opts.by?.trim()) {
      return refused(`say who runs it: ${mcp ? "`by` (or STATELOOM_AGENT_NAME)" : "--by <who> (or --name, or STATELOOM_AGENT_NAME)"}. Nothing was sent.`);
    }
  }

  // The transport: nothing for a dry run, the caller's, a file, or the engine.
  const shown = new Map<string, EngineRequest>();
  let transport: DecisionTransport;
  if (dry) {
    transport = (request, context) => {
      shown.set(context.group, request);
      return { answers: {}, model: "dry", sent: false };
    };
  } else if (opts.transport) {
    transport = opts.transport;
  } else if (opts.answers) {
    try {
      transport = fileTransport(resolve(cwd, underHome(opts.answers, home)));
    } catch (e) {
      return refused(`${message(e)}. Nothing was sent.`);
    }
  } else {
    const env = opts.env ?? process.env;
    const engine = resolveEngine(bindingOf(def), env);
    // Without a key no question can be asked: that is a run not made, never a run that failed.
    if ("error" in engine && requestGroups(def).some((g) => g.questions.length)) {
      return refused(`${engine.error} ${word("--answers <file>", "answers_file")} answers from a file, and ${word("--dry", "dry")} shows the requests. Nothing was sent.`);
    }
    transport = engineTransport(bindingOf(def), { env, fetchImpl: opts.fetchImpl });
  }

  // The runs the ledger already holds: how far a rotating question has turned, and the ids taken.
  let earlier: Record<string, unknown>[] = [];
  if (ledger && existsSync(ledger)) {
    try {
      earlier = readLedgerLines(ledger).lines.filter((l): l is Record<string, unknown> => isObject(l) && l.kind === "decision");
    } catch (e) {
      return refused(`the ledger ${ledger} cannot be read: ${message(e)}. Nothing was sent.`);
    }
  }
  const at = (opts.now?.() ?? new Date()).toISOString();
  const taken = new Set(earlier.map((l) => l.id));
  const base = decisionId(name, at);
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;

  const record = await runDecision(bytes, values, {
    transport,
    at,
    by: opts.by,
    subject: opts.subject,
    id,
    model: opts.model,
    rotation: earlier.length,
    ...(opts.maxInputBytes !== undefined ? { limits: { maxInputBytes: opts.maxInputBytes } } : {}),
  });
  if (!record.line || record.refused) return refused(record.refused ?? "Nothing was run.");

  if (dry) {
    const problems = record.problems.filter((p) => OF_THE_REQUEST.includes(p.code));
    const requests: DryRequest[] = record.line.engine.map((e) => {
      const request = shown.get(e.group);
      return {
        group: e.group,
        questions: e.questions,
        built: request !== undefined,
        request_bytes: e.request_bytes,
        estimated_tokens: e.request_bytes === null ? null : Math.ceil(e.request_bytes / 4),
        ...(e.error ? { note: e.error } : {}),
        ...(request ? { request } : {}),
      };
    });
    // A dry run decides nothing: it has no run and no line, only what would be sent.
    return { record: { ok: problems.length === 0, run: null, line: null, problems }, ledger: null, written: false, dry, transport: kind, requests };
  }

  try {
    appendLine(ledger as string, record.line);
  } catch (e) {
    // The run was made and could not be kept: the caller still gets its line, and is told.
    return { record: { ...record, ok: false }, ledger: ledger as string, written: false, dry, transport: kind, requests: [], write_error: `the line could not be written to ${ledger}: ${message(e)}` };
  }
  return { record, ledger: ledger as string, written: true, dry, transport: kind, requests: [] };
}

// ── A replay ─────────────────────────────────────────────────────────────────

export interface ReplayOptions {
  doc: string;
  /** The ids of the recorded runs to replay. */
  ids: readonly string[];
  /** The ledger to read: absolute, under `~`, or beside the document. Omitted: the document's `rulings.ledger` when that file exists, else its `rulings.snapshot`. */
  ledger?: string;
  /** Other bar values to try on the recorded answers. The document is not changed. */
  bars?: Record<string, number>;
  home?: string;
}

export interface ReplayReport {
  /** Why nothing was replayed. */
  refused?: string;
  ledger: string | null;
  /** How many ids were asked for. */
  asked: number;
  /** Runs whose tables give every outcome their line recorded. */
  same: number;
  different: number;
  /** Runs whose line lacks something a table reads. */
  not_replayable: number;
  /** Runs replayed whose line recorded no outcome to compare. */
  no_outcome: number;
  /** The ids the ledger does not hold. */
  not_found: string[];
  /** The ledger's lines that are not JSON, by number. */
  unreadable: number[];
  replays: DecisionReplay[];
}

/** Recorded runs, by id, through the document's tables. No engine is asked and nothing is written. */
export function replayRecorded(opts: ReplayOptions): ReplayReport {
  const home = opts.home ?? homedir();
  const empty = { ledger: null, asked: opts.ids.length, same: 0, different: 0, not_replayable: 0, no_outcome: 0, not_found: [], unreadable: [], replays: [] };
  const loaded = loadDocument(opts.doc);
  if ("refused" in loaded) return { ...empty, refused: loaded.refused };
  const { doc, bytes, def, name } = loaded;

  const named = [opts.ledger ?? def.rulings?.ledger, opts.ledger ? undefined : def.rulings?.snapshot]
    .filter((p): p is string => typeof p === "string" && p !== "")
    .map((p) => pathBeside(doc, p, home));
  if (!named.length) return { ...empty, refused: `'${name}' names no ledger (rulings.ledger or rulings.snapshot): pass one.` };
  const ledger = named.find((p) => existsSync(p));
  if (!ledger) return { ...empty, ledger: named[0], refused: `no ledger at ${named.join(", nor at ")}` };

  let read: { lines: unknown[]; unreadable: number[] };
  try {
    read = readLedgerLines(ledger);
  } catch (e) {
    return { ...empty, ledger, refused: `the ledger ${ledger} cannot be read: ${message(e)}` };
  }
  const sha256 = sha256Hex(bytes);
  const replays = opts.ids.map((id) => replayDecision(def, read.lines, id, { bars: opts.bars, sha256 }));
  const replayed = replays.filter((r) => r.found && r.run?.replayable);
  return {
    ledger,
    asked: opts.ids.length,
    same: replayed.filter((r) => r.run?.same === true).length,
    different: replayed.filter((r) => r.run?.same === false).length,
    not_replayable: replays.filter((r) => r.found && !r.run?.replayable).length,
    no_outcome: replayed.filter((r) => r.run?.same === null).length,
    not_found: replays.filter((r) => !r.found).map((r) => r.id),
    unreadable: read.unreadable,
    replays,
  };
}
