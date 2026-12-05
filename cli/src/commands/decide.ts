/**
 * `smcx decide` — run a decision from its document (Spec 85).
 *
 *   smcx --doc gate.dmdf.json decide action=@a.txt amount=12 --subject "…" --by <who> [--ledger F]
 *   smcx --doc gate.dmdf.json decide --replay <decision id>… [--ledger F]
 *
 * A run sends each group of questions to the decision engine, applies the
 * document's tables and appends one line to the ledger. A replay takes the
 * answers a run recorded through the tables again: it asks no engine and
 * writes nothing.
 *
 * Exit 0: the run was made and written, or every replay gives what was
 * recorded. Exit 1: nothing was run (a value, the ledger, who runs it or the
 * key is missing, or an id is not in the ledger). Exit 3: the run was made and
 * written, and a request was not answered or a table gave no outcome; or a
 * replay does not give what was recorded.
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { envAlias, formatDecisionReplay, formatDecisionRunRecord, isDmdfPath } from "@miadi/stateloom-protocol";
import { decide, replayRecorded } from "../decision/index.js";

export interface DecideCommandOpts {
  /** The document, from --doc. */
  doc: string;
  /** What followed the command: `name=value`, `name=@file`, and the document when it is named first. */
  args: string[];
  value?: string[];
  subject?: string;
  by?: string;
  /** The presence label (--name): who runs it when --by is not given. */
  name?: string;
  ledger?: string;
  answers?: string;
  dry?: boolean;
  model?: string;
  maxInputBytes?: number;
  replay?: string[];
  json?: boolean;
}

const out = (s: string): void => void process.stdout.write(s.endsWith("\n") ? s : `${s}\n`);
const err = (s: string): void => void process.stderr.write(`decide: ${s}\n`);

/** A path the shell gave: under the home for `~`, else from where the command runs. */
const fromHere = (path: string): string => resolve(path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

export async function decideCommand(opts: DecideCommandOpts): Promise<number> {
  // The document may be named first, in place of --doc.
  const named = opts.args.find((a) => !a.includes("=") && isDmdfPath(a));
  const doc = named ? resolve(named) : opts.doc;
  const valueArgs = [...opts.args.filter((a) => a !== named), ...(opts.value ?? [])];
  const ledger = opts.ledger ? fromHere(opts.ledger) : undefined;

  if (opts.replay?.length) {
    if (valueArgs.length) {
      err(`a replay takes the answers its run recorded, and no value (${valueArgs.length} given)`);
      return 1;
    }
    const report = replayRecorded({ doc, ids: opts.replay, ledger });
    if (opts.json) out(JSON.stringify(report, null, 2));
    if (report.refused) {
      err(report.refused);
      return 1;
    }
    if (!opts.json) {
      for (const r of report.replays) out(formatDecisionReplay(r));
      const rest = [
        report.different ? `${report.different} differ` : "",
        report.not_replayable ? `${report.not_replayable} cannot be replayed` : "",
        report.no_outcome ? `${report.no_outcome} recorded no outcome` : "",
        report.not_found.length ? `${report.not_found.length} not in the ledger` : "",
      ].filter(Boolean);
      out(`${report.same} of ${report.asked} recorded run(s) give the outcome their line recorded${rest.length ? `, ${rest.join(", ")}` : ""}`);
      out(`ledger: ${report.ledger} · no engine was asked and nothing was written`);
    }
    if (report.unreadable.length) err(`${report.unreadable.length} line(s) of the ledger are not JSON and were not read: ${report.unreadable.join(", ")}`);
    if (report.not_found.length) return 1;
    return report.same === report.asked ? 0 : 3;
  }

  const result = await decide({
    doc,
    valueArgs,
    subject: opts.subject,
    by: opts.by ?? opts.name ?? envAlias("AGENT_NAME"),
    ledger,
    answers: opts.answers ? fromHere(opts.answers) : undefined,
    dry: opts.dry,
    model: opts.model,
    maxInputBytes: opts.maxInputBytes,
  });
  const { record } = result;
  if (opts.json) {
    out(
      JSON.stringify(
        { ok: record.ok, ...(record.refused ? { refused: record.refused } : {}), dry: result.dry, transport: result.transport, written: result.written, ledger: result.ledger, line: record.line, problems: record.problems, run: record.run, ...(result.dry ? { requests: result.requests } : {}) },
        null,
        2,
      ),
    );
  }
  if (record.refused) {
    err(record.refused);
    return 1;
  }
  for (const p of record.problems) err(p.message);
  if (result.dry) {
    if (!opts.json) {
      for (const r of result.requests) {
        out(
          r.built && !r.note
            ? `dry: request ${r.group}: ${r.questions.join(", ")} · ${r.request_bytes} bytes, about ${r.estimated_tokens} tokens · nothing was sent`
            : `dry: request ${r.group}: ${r.questions.join(", ")} · not built: ${r.note ?? "it waits on an answer"}`,
        );
      }
      out("dry: nothing was sent and nothing was written");
    }
    return record.ok ? 0 : 3;
  }
  if (!opts.json) {
    out(formatDecisionRunRecord(record));
    if (result.written) out(`ledger: ${result.ledger}`);
  }
  if (result.write_error) {
    err(result.write_error);
    return 1;
  }
  return record.ok ? 0 : 3;
}
