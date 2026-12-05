/**
 * The decision half of the MCP server (Spec 85).
 *
 * A decision model (`.dmdf.json`) says how a decision is made: what it reads,
 * what a decision engine is asked, the table that combines the answers, and
 * the person who rules. The tools here read it, check it, draw it, build the
 * request it makes of its engine, and run it from recorded answers.
 *
 * One tool asks an engine, and says so: `run_decision` runs the model from its
 * document and writes one ledger line. Every other tool asks nothing.
 * `decision_request` returns the request and sends nothing; `simulate_decision`
 * and `replay_decision_ledger` evaluate recorded answers with the protocol's
 * evaluator, the same one every other caller uses, so the outcome and the rule
 * trace are the same wherever they are computed. `run_decision` applies its
 * tables with that evaluator too, and its replay form asks no engine either.
 *
 * A decision model travels to the live canvas as a whole document (`emitFull`),
 * as an ERD and a sequence do.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { dirname, isAbsolute, join, resolve } from "path";
import {
  docKindOfPath,
  envAlias,
  evaluateDecisions,
  formatDecisionReplay,
  formatDecisionRun,
  formatDecisionRunRecord,
  formatLedgerReplay,
  isDecisionModelDefinition,
  isDmdfPath,
  normalizeNotes,
  noteText,
  renderMermaidDecisions,
  replayLedger,
  requestGroups,
  safeModel,
  toEngineRequest,
  validateDecisionModel,
  type DecisionModelDefinition,
  type DecisionTransport,
  type DmdValidationError,
} from "@miadi/stateloom-protocol";
import { defaultDecisionOutputPath, renderDecisionToFile, stampedOutputPath } from "@miadi/stateloom-cli/render";
import { decide, pathBeside, replayRecorded, resolveLedgerPath } from "@miadi/stateloom-cli/decision";
import { formatNotes } from "./erd.js";
import { writeFileAtomic } from "./atomicWrite.js";

export interface DecisionHost {
  /** The active document's absolute path. */
  projectFile(): string;
  /** Mirror the whole document to the live bridge room. Best-effort. */
  emitFull(def: DecisionModelDefinition): void;
  /** The refusal for a path outside the permitted document root, if any. */
  outsideRoot(path: string): string | undefined;
  /** What `run_decision` runs with, when it is not the server's own: a test hands a transport that answers from a file. */
  runner?: DecisionRunnerHost;
}

/** What `run_decision` reaches outside the document with. Each is the process's own when omitted. */
export interface DecisionRunnerHost {
  /** The transport to the engine, in place of the one built from the binding and the environment's key. */
  transport?: (def: DecisionModelDefinition) => DecisionTransport;
  /** Where the engine's key and STATELOOM_AGENT_NAME are read. `process.env` when omitted. */
  env?: Record<string, string | undefined>;
  /** The `fetch` the engine's transport sends with. */
  fetchImpl?: typeof fetch;
  /** Where `~` leads. */
  home?: string;
  /** Who runs a decision when the call does not say: STATELOOM_AGENT_NAME when omitted. */
  agentName?: string;
}

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
/** A render's answer: its first part is always text, and a png comes with its picture. */
export type RenderResult = {
  content: [{ type: "text"; text: string }, ...({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[]];
  isError?: boolean;
};

const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const KIND_WORDS = {
  machine: "a state machine",
  erd: "an ERD",
  sequence: "a sequence",
  system: "a system",
  decision: "a decision model",
} as const;

export function readDecisionModel(path: string): DecisionModelDefinition | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = normalizeNotes(JSON.parse(readFileSync(path, "utf8")));
    return isDecisionModelDefinition(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeDecisionModel(path: string, def: DecisionModelDefinition): void {
  writeFileAtomic(path, JSON.stringify(def, null, 2) + "\n");
}

const NOT_DECISION = (path: string): string =>
  `The active document ${path} is ${KIND_WORDS[docKindOfPath(path)]}, not a decision model. Use set_project_file to a .dmdf.json document.`;

/** The active decision model, or the refusal that says why there is none. */
function active(host: DecisionHost): DecisionModelDefinition | ToolResult {
  const path = host.projectFile();
  if (!isDmdfPath(path)) return fail(NOT_DECISION(path));
  const def = readDecisionModel(path);
  return def ?? fail(`No decision model at ${path}. Write one with load_definition.`);
}

const isRefusal = (x: DecisionModelDefinition | ToolResult): x is ToolResult => "content" in x;

function counts(written: DecisionModelDefinition): string {
  const def = safeModel(written);
  const of = (kind: string) => def.decisions.filter((d) => d.logic?.kind === kind).length;
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
  return `${n((def.inputs ?? []).length, "input")}, ${n(of("question"), "question")}, ${n(of("table"), "table")}, ${of("person")} ruled by a person`;
}

/** One line for set_project_file / get_project_file when the active document is a DMDF. */
export function decisionSummary(path: string): string {
  const def = readDecisionModel(path);
  if (def) return `existing decision model '${def.settings?.name ?? ""}' ${def.settings?.version ?? "(no version)"} (${counts(def)})`;
  return existsSync(path)
    ? "file exists but is not a readable decision model"
    : "no file yet — load_definition will write it";
}

const formatIssues = (issues: DmdValidationError[]): string =>
  issues.map((e) => `[${e.ruleId}]${e.severity === "warning" ? " (warning)" : ""} ${e.message}`).join("\n");

/** One line per input, knowledge and decision — what validate_decision_model shows under its verdict. */
export function summarizeDecisionModel(written: DecisionModelDefinition): string {
  // Through `safeModel`: a document the rules have just refused is still listed, never thrown on.
  const def = safeModel(written);
  const lines: string[] = [];
  for (const i of def.inputs ?? []) lines.push(`input ${i.name}${i.entity ? ` (the entity ${i.entity})` : ""}`);
  for (const k of def.knowledge ?? []) lines.push(`${k.kind} ${k.name}`);
  for (const b of def.bars ?? []) lines.push(`bar ${b.name} = ${b.value}${b.set_by ? `, set by ${b.set_by}` : ""}`);
  for (const g of requestGroups(def)) lines.push(`request ${g.name}: ${g.questions.join(", ")}`);
  for (const d of def.decisions ?? []) {
    const logic = d.logic;
    const what =
      logic?.kind === "question"
        ? `question, ${logic.type}`
        : logic?.kind === "table"
          ? `table, ${logic.hit}, ${(logic.rules ?? []).length} rule(s)`
          : logic?.kind === "person"
            ? `person: ${logic.who}`
            : "no logic";
    lines.push(`${d.name} — ${what}${d.requires?.length ? `; reads ${d.requires.join(", ")}` : ""}`);
  }
  return lines.join("\n");
}

// ─── The tools that answer by extension (called from server.ts) ──────

export function decisionGetDefinition(host: DecisionHost): ToolResult {
  const def = readDecisionModel(host.projectFile());
  return def ? ok(JSON.stringify(def, null, 2)) : fail(`No decision model at ${host.projectFile()}.`);
}

export function decisionLoadDefinition(host: DecisionHost, json: string): ToolResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    return fail(`Invalid JSON: ${e}`);
  }
  if (!isDecisionModelDefinition(parsed)) {
    return fail(
      `The active document ${host.projectFile()} is a decision model, and this JSON is not one (it needs a "decisions" array, and no "state", "entities", "participants" or "members"). ` +
        `To load another kind of document, set_project_file to a document of that kind first.`,
    );
  }
  const path = host.projectFile();
  const denial = host.outsideRoot(path);
  if (denial) return fail(denial);
  // Checked before it is written, so what the caller reads is about the file that is then on disk.
  const issues = validateDecisionModel(parsed);
  writeDecisionModel(path, parsed);
  host.emitFull(parsed);
  return ok(
    `Loaded decision model → ${path}: ${parsed.settings?.name ?? ""} ${parsed.settings?.version ?? "(no version)"} (${counts(parsed)})` +
      (issues.length ? `\n${formatIssues(issues)}` : ""),
  );
}

/** A png under this size comes back in the answer as a picture. */
const INLINE_IMAGE_LIMIT = 1_500_000;

export async function decisionRender(
  host: DecisionHost,
  opts: { format?: string; path?: string; stamp?: boolean; scale?: number; theme?: "dark" | "light" },
): Promise<RenderResult> {
  const fail = (text: string): RenderResult => ({ content: [{ type: "text", text }], isError: true });
  const doc = host.projectFile();
  const def = readDecisionModel(doc);
  if (!def) return fail(`No decision model at ${doc}.`);
  const format = opts.format ?? "mermaid";
  if (format === "ascii") return fail("A decision model has no ascii drawing: ask for mermaid, svg or png.");
  if (opts.path) {
    const denial = host.outsideRoot(opts.path);
    if (denial) return fail(denial);
  }
  if (format === "svg" || format === "png") {
    // The drawing the canvas shows (`decisionScene`), as a still image: `<name>.dmd.svg` or `.dmd.png`.
    try {
      const result = await renderDecisionToFile(def, { format, out: opts.path, doc, scale: opts.scale, theme: opts.theme, stamp: opts.stamp });
      const size = result.width && result.height ? `, ${result.width}×${result.height}` : "";
      const how = result.backend ? `, drawn by ${result.backend}` : "";
      const note = `Rendered decision model '${def.settings?.name ?? ""}' → ${result.path} (${result.bytes} bytes${size}${how})`;
      if (format === "png" && result.bytes <= INLINE_IMAGE_LIMIT) {
        return {
          content: [
            { type: "text", text: note },
            { type: "image", data: readFileSync(result.path).toString("base64"), mimeType: "image/png" },
          ],
        };
      }
      return { content: [{ type: "text", text: note }] };
    } catch (e) {
      return fail(
        `render_diagram (${format}) failed: ${e instanceof Error ? e.message : String(e)}\n` +
          `An SVG needs no rasterizer: retry with format "svg" (it would land at ${defaultDecisionOutputPath(doc, "svg")}).`,
      );
    }
  }
  if (format !== "mermaid") return fail(`A decision model renders as mermaid, svg or png (asked for ${format}).`);
  // `.dmd.mmd`, so the drawings of documents that share a basename never overwrite each other.
  const out = opts.path
    ? resolve(opts.path)
    : opts.stamp
      ? stampedOutputPath(doc, def.settings?.name, "mermaid", new Date())
      : resolve(doc).replace(/\.dmdf\.json$/i, "") + ".dmd.mmd";
  const text = renderMermaidDecisions(def);
  writeFileSync(out, text, "utf8");
  return {
    content: [
      { type: "text", text: `Rendered decision model '${def.settings?.name ?? ""}' → ${out} (${text.length} bytes)` },
      { type: "text", text },
    ],
  };
}

function decisionNotes(written: DecisionModelDefinition): { target: string | null; notes: string }[] {
  const def = safeModel(written);
  const out: { target: string | null; notes: string }[] = [];
  // `noteText`: a note written by hand as a list of paragraphs is still a note.
  const keep = (target: string | null, value: unknown): void => {
    const text = noteText(value);
    if (text?.trim()) out.push({ target, notes: text });
  };
  keep(null, def.settings.notes);
  for (const list of [def.inputs ?? [], def.knowledge ?? [], def.decisions]) {
    for (const item of list) keep(String(item.name ?? ""), item.notes);
  }
  return out;
}

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const entriesNamed = (list: unknown, name: string): { notes?: string } | undefined =>
  (Array.isArray(list) ? list : []).find((x) => isObject(x) && x.name === name) as { notes?: string } | undefined;

export function decisionGetNotes(host: DecisionHost): ToolResult {
  const def = readDecisionModel(host.projectFile());
  if (!def) return fail(`No decision model at ${host.projectFile()}.`);
  return ok(formatNotes(def.settings?.name ?? "", host.projectFile(), decisionNotes(def)));
}

/** `target` is the name of an input, a knowledge or a decision. Omitted: the whole model. */
export function decisionSetNotes(host: DecisionHost, target: string | undefined, notes: string): ToolResult {
  const def = active(host);
  if (isRefusal(def)) return def;
  const set = (holder: { notes?: string }): void => {
    if (notes.trim()) holder.notes = notes;
    else delete holder.notes;
  };
  let what = "the decision model";
  if (!target) {
    if (!isObject(def.settings)) return fail(`The decision model at ${host.projectFile()} has no settings to keep a note in.`);
    set(def.settings);
  } else {
    const holder = entriesNamed(def.decisions, target) ?? entriesNamed(def.inputs, target) ?? entriesNamed(def.knowledge, target);
    if (!holder) return fail(`'${target}' is not an input, a knowledge or a decision of '${def.settings?.name ?? ""}'.`);
    set(holder);
    what = `'${target}'`;
  }
  writeDecisionModel(host.projectFile(), def);
  host.emitFull(def);
  return ok(`${notes.trim() ? "Saved" : "Cleared"} the notes on ${what}.`);
}

// ─── The ledger ──────────────────────────────────────────────────────

/** Where a model's ledger is read from: the path given, else its snapshot beside the document, else its ledger. */
function ledgerPath(doc: string, def: DecisionModelDefinition, given?: string): string | null {
  const named = given ?? def.rulings?.snapshot ?? def.rulings?.ledger;
  if (!named) return null;
  const home = named === "~" || named.startsWith("~/") ? join(homedir(), named.slice(1)) : named;
  return isAbsolute(home) ? home : resolve(dirname(doc), home);
}

/** Every line of the file in its place, so each keeps the file's own number: `null` for a blank one. */
function readLines(path: string): { lines: unknown[]; unreadable: number[] } {
  const unreadable: number[] = [];
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((raw, i) => {
      if (!raw.trim()) return null;
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        // Counted as neither a run nor a ruling, and named below by its number.
        unreadable.push(i + 1);
        return { kind: "unreadable" };
      }
    });
  return { lines, unreadable };
}

// ─── Tool registration ───────────────────────────────────────────────

const rulingShape = z.object({
  outcome: z.string().describe("What was ruled: one of the person decision's outcomes"),
  by: z.string().describe("Who ruled. A ruling is a person's, never a computed step"),
  words: z.string().optional().describe("Their words, verbatim"),
  at: z.string().optional(),
});

export function registerDecisionTools(server: McpServer, host: DecisionHost): void {
  server.tool(
    "validate_decision_model",
    "Validate the active decision model (.dmdf.json) against rules D001–D007 and D009–D022 (names, requirements, questions and their criteria, tables and their hit policy, the rule language, the failure route, the person's decision, the binding, the bars, the rulings) and list what it holds. An issue marked (warning) is a model the loom reads and draws and does less with: a table written in words only is drawn and not run. Whether the events and entities it names exist is a question about the system: check_system answers it (D008).",
    {},
    async () => {
      const def = active(host);
      if (isRefusal(def)) return def;
      const issues = validateDecisionModel(def);
      const errors = issues.filter((e) => e.severity !== "warning");
      const name = def.settings?.name ?? "";
      const body = summarizeDecisionModel(def) || "(empty)";
      if (errors.length) {
        return fail(`${errors.length} problem(s) in '${name}'${issues.length > errors.length ? `, ${issues.length - errors.length} warning(s)` : ""}:\n${formatIssues(issues)}\n\n${body}`);
      }
      return ok(`Decision model '${name}' ${def.settings?.version ?? ""} is valid${issues.length ? `, with ${issues.length} warning(s):\n${formatIssues(issues)}` : "."}\n${body}`);
    },
  );

  server.tool(
    "decision_request",
    "Build the request the active decision model makes of its decision engine, and send nothing: `state` holds the inputs the questions of one group require, `questions` holds those questions with their type, instructions and criteria. `values` gives each input's value by name. `group` names which request (the model's first when omitted): the questions of one group see the same state and are answered independently, and a question that needs another's answer is a later request whose `values` carry that answer. `rotation` turns the options of each question that rotates (pass the count of earlier runs); `option_order` gives a recorded order per question instead. `model` overrides the document's binding. A table and a person's decision are never in a request.",
    {
      values: z.record(z.string(), z.unknown()).optional(),
      group: z.string().optional(),
      model: z.string().optional(),
      rotation: z.number().int().optional(),
      option_order: z.record(z.string(), z.array(z.string())).optional(),
    },
    async ({ values, group, model, rotation, option_order }) => {
      const def = active(host);
      if (isRefusal(def)) return def;
      try {
        const request = toEngineRequest(def, values ?? {}, { group, model, rotation, optionOrder: option_order });
        const size = JSON.stringify(request).length;
        return {
          content: [
            {
              type: "text" as const,
              text: `Request of '${def.settings?.name ?? ""}' ${def.settings?.version ?? "(no version)"}: ${Object.keys(request.questions).length} question(s), ${size} characters. Nothing was sent.`,
            },
            { type: "text" as const, text: JSON.stringify(request, null, 2) },
          ],
        };
      } catch (e) {
        return fail(message(e));
      }
    },
  );

  server.tool(
    "simulate_decision",
    "Run the active decision model from recorded answers, asking no engine. `answers` gives each question's answer by name, in the engine's own shape: a noul { type: 'noul', noul: 0.74 }, a choice { type: 'choice', choice, confidence, probabilities }, a score { type: 'score', score, confidence, probabilities }. `values` gives the inputs a table reads. `rulings` gives a person's recorded ruling by decision name; without one the person's decision is awaiting_owner, and nothing computed stands in for it. `bars` tries other bar values without changing the document. Returns each decision's result as text, then the same run as JSON: for a table its outcome, the rule that decided it and what each rule read. A question with no answer sends the tables that read it to their failure route.",
    {
      answers: z.record(z.string(), z.unknown()).optional(),
      values: z.record(z.string(), z.unknown()).optional(),
      rulings: z.record(z.string(), rulingShape).optional(),
      bars: z.record(z.string(), z.number()).optional(),
    },
    async ({ answers, values, rulings, bars }) => {
      const def = active(host);
      if (isRefusal(def)) return def;
      const run = evaluateDecisions(def, { answers, values, rulings, bars });
      return {
        content: [
          { type: "text" as const, text: formatDecisionRun(run) },
          { type: "text" as const, text: JSON.stringify(run, null, 2) },
        ],
      };
    },
  );

  server.tool(
    "replay_decision_ledger",
    "Replay the recorded runs of the active decision model's ledger through the model, asking no engine, and say for each whether the tables give the outcome the line recorded, with the rule that decided it and the rulings in force. `ledger` is a .jsonl path (relative to the document, absolute, or under ~); omitted, the document's rulings.snapshot beside it, else its rulings.ledger. A line that lacks something a table reads is reported as not replayable with the field it lacks, and nothing is put in its place. The count of rulings in force is given against rulings.bar_after, with how many rulings agree with what the replay gives for the decisions they answered. A ruling that cannot stand (no such run, no outcome, nobody named) and a withdrawal that finds no ruling are reported with their line and not counted. `bars` tries other bar values on the same recorded answers; the document is never changed, and setting a bar stays a person's act. `json: true` adds the whole replay, every run with its rule trace.",
    {
      ledger: z.string().optional(),
      bars: z.record(z.string(), z.number()).optional(),
      json: z.boolean().optional(),
    },
    async ({ ledger, bars, json }) => {
      const def = active(host);
      if (isRefusal(def)) return def;
      const path = ledgerPath(host.projectFile(), def, ledger);
      if (!path) return fail(`'${def.settings?.name ?? ""}' names no ledger (rulings.snapshot or rulings.ledger): pass \`ledger\`.`);
      const denial = host.outsideRoot(path);
      if (denial) return fail(denial);
      if (!existsSync(path)) return fail(`No ledger at ${path}.`);
      let read: { lines: unknown[]; unreadable: number[] };
      try {
        read = readLines(path);
      } catch (e) {
        return fail(`The ledger ${path} cannot be read: ${message(e)}`);
      }
      const replay = replayLedger(def, read.lines, { bars });
      const text =
        `Ledger ${path}\n${formatLedgerReplay(replay)}` +
        (read.unreadable.length ? `\n${read.unreadable.length} line(s) are not JSON and were not read: ${read.unreadable.join(", ")}` : "");
      return {
        content: [
          { type: "text" as const, text },
          ...(json ? [{ type: "text" as const, text: JSON.stringify(replay, null, 2) }] : []),
        ],
        // Trying other bars is a question, and a different outcome is its answer, not a failure.
        ...(replay.different > 0 && !bars ? { isError: true } : {}),
      };
    },
  );

  server.tool(
    "run_decision",
    "Run the active decision model from its document, and write one ledger line. For each group of questions it builds the request, sends it to the decision engine, reads the answers, applies the tables, and appends ONE line to the ledger in the format's own shape: the definition's name, version and the sha256 of the document, each input's sha256 and length, the answers as the engine gave them, each table's outcome and the rule that decided it. This is the one decision tool that asks an engine: a run is paid for, and its key is read from the environment variable the binding names. `values` gives each input's value by name, and `value_files` a file's text for an input (name to path). `by` says who runs it (default STATELOOM_AGENT_NAME) and `subject` what is decided, in a few words. `ledger` is where the line goes (relative to the document, absolute, or under ~); omitted, the document's rulings.ledger. `answers_file` answers from a JSON file in place of the engine ({ answers: { question: … } }, or { groups: { request: { answers } } }), and `dry: true` builds each request and shows its size: neither sends anything, and a dry run writes nothing. An input over the engine's bound (64000 bytes; `max_input_bytes` sets another) stops the one request that carries it: the tables that read its answers take their failure route, the line says why, and the answer is marked as an error. Only the inputs a table reads are kept as values on the line; a text is named by its hash. `replay` takes one or several decision ids instead of values: the answers those runs recorded go through this document's tables again, with no engine asked and nothing written, each compared with the outcome its line recorded. Use it to try a new version of the document on recorded judgment before it is used.",
    {
      values: z.record(z.string(), z.unknown()).optional(),
      value_files: z.record(z.string(), z.string()).optional(),
      subject: z.string().optional(),
      by: z.string().optional(),
      ledger: z.string().optional(),
      answers_file: z.string().optional(),
      dry: z.boolean().optional(),
      model: z.string().optional(),
      max_input_bytes: z.number().int().positive().optional(),
      replay: z.union([z.string(), z.array(z.string())]).optional(),
    },
    async ({ values, value_files, subject, by, ledger, answers_file, dry, model, max_input_bytes, replay }) => {
      const def = active(host);
      if (isRefusal(def)) return def;
      const doc = host.projectFile();
      const runner = host.runner ?? {};
      const home = runner.home ?? homedir();
      const beside = (path: string): string => pathBeside(doc, path, home);

      if (replay !== undefined) {
        const ids = Array.isArray(replay) ? replay : [replay];
        if (!ids.length) return fail("`replay` names no decision id.");
        if (values || value_files) return fail("A replay takes the answers its run recorded, and no value: call it with `replay` and `ledger` alone.");
        // The ledger given, else the document's own when that file is there, else its snapshot: the one that is read is one a document may be at.
        const named = (ledger ? [ledger] : [def.rulings?.ledger, def.rulings?.snapshot]).filter((p): p is string => typeof p === "string" && p !== "").map(beside);
        const chosen = named.find((p) => existsSync(p)) ?? named[0];
        const denial = chosen ? host.outsideRoot(chosen) : undefined;
        if (denial) return fail(denial);
        const report = replayRecorded({ doc, ids, ledger: chosen, home });
        if (report.refused) return fail(report.refused);
        const rest = [
          report.different ? `${report.different} differ` : "",
          report.not_replayable ? `${report.not_replayable} cannot be replayed` : "",
          report.no_outcome ? `${report.no_outcome} recorded no outcome` : "",
          report.not_found.length ? `${report.not_found.length} not in the ledger` : "",
        ].filter(Boolean);
        const text =
          `${report.replays.map(formatDecisionReplay).join("\n")}\n` +
          `${report.same} of ${report.asked} recorded run(s) give the outcome their line recorded${rest.length ? `, ${rest.join(", ")}` : ""}\n` +
          `Ledger ${report.ledger} · no engine was asked and nothing was written` +
          (report.unreadable.length ? `\n${report.unreadable.length} line(s) are not JSON and were not read: ${report.unreadable.join(", ")}` : "");
        const only = report.replays.length === 1 ? report.replays[0].run?.run : undefined;
        return {
          content: [{ type: "text" as const, text }, ...(only ? [{ type: "text" as const, text: formatDecisionRun(only) }] : [])],
          ...(report.same === report.asked ? {} : { isError: true }),
        };
      }

      // Every file the run reads or writes is one a document may be at.
      const written = resolveLedgerPath(doc, def, ledger, home);
      const files = Object.entries(value_files ?? {}).map(([name, path]) => [name, beside(path)] as const);
      for (const path of [written, answers_file ? beside(answers_file) : null, ...files.map(([, path]) => path)]) {
        const denial = path ? host.outsideRoot(path) : undefined;
        if (denial) return fail(denial);
      }
      const result = await decide({
        doc,
        values,
        valueArgs: files.map(([name, path]) => `${name}=@${path}`),
        subject,
        by: by ?? runner.agentName ?? envAlias("AGENT_NAME", runner.env ?? process.env),
        ledger: written ?? undefined,
        answers: answers_file ? beside(answers_file) : undefined,
        dry,
        model,
        maxInputBytes: max_input_bytes,
        transport: runner.transport?.(def),
        env: runner.env,
        fetchImpl: runner.fetchImpl,
        home,
        surface: "mcp",
      });
      const { record } = result;
      if (record.refused) return fail(record.refused);
      const problems = record.problems.map((p) => p.message);
      if (result.dry) {
        const lines = result.requests.map((r) =>
          r.built && !r.note
            ? `dry: request ${r.group}: ${r.questions.join(", ")} · ${r.request_bytes} bytes, about ${r.estimated_tokens} tokens · nothing was sent`
            : `dry: request ${r.group}: ${r.questions.join(", ")} · not built: ${r.note ?? "it waits on an answer"}`,
        );
        return {
          content: [
            { type: "text" as const, text: [...problems, ...lines, "dry: nothing was sent and nothing was written"].join("\n") },
            { type: "text" as const, text: JSON.stringify(Object.fromEntries(result.requests.filter((r) => r.request).map((r) => [r.group, r.request])), null, 2) },
          ],
          ...(record.ok ? {} : { isError: true }),
        };
      }
      const text = [...problems, formatDecisionRunRecord(record), result.written ? `ledger: ${result.ledger}` : (result.write_error ?? "the line was not written")].join("\n");
      return {
        content: [
          { type: "text" as const, text },
          { type: "text" as const, text: JSON.stringify(record.line, null, 2) },
        ],
        ...(record.ok && result.written ? {} : { isError: true }),
      };
    },
  );
}
