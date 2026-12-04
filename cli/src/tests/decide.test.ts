/**
 * `smcx decide` (Spec 85): one run of a decision model from its document, and
 * its replay by decision id.
 *
 * Nothing here reaches an engine. A run is answered from a file
 * (examples/refund-desk/answers.json, where everything is made up), and the
 * one test of the engine's own transport hands it a `fetch` that answers from
 * that file too. Every ledger is written under a temporary directory, and each
 * process is given that directory as its home, with no key in its environment.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_LIMITS, type DecisionLedgerLine, type DecisionModelDefinition, type EngineRequest } from "@miadi/stateloom-protocol";
import {
  ENGINE_PROVIDERS,
  decide,
  engineTransport,
  fileTransport,
  parseValues,
  replayRecorded,
  resolveEngine,
  resolveLedgerPath,
} from "../decision/index.js";

const EXAMPLE = fileURLToPath(new URL("../../../examples/refund-desk", import.meta.url));
const BIN = fileURLToPath(new URL("../index.js", import.meta.url));
const NOW = (): Date => new Date("2026-12-04T05:06:07.089Z");

interface Scratch {
  dir: string;
  home: string;
  doc: string;
  answers: string;
  ledger: string;
  /** Run `smcx` with this scratch as its home and no key in its environment. */
  smcx(...args: string[]): { code: number | null; out: string; err: string };
  lines(path?: string): DecisionLedgerLine[];
}

/** A scratch copy of the example, and a home of its own: no run here can write beside the repository or under the real home. */
function scratch(): Scratch {
  const dir = mkdtempSync(join(tmpdir(), "smcx-decide-"));
  const home = join(dir, "home");
  mkdirSync(home);
  for (const f of ["refund-desk.dmdf.json", "answers.json", "message.txt", "order.txt"]) copyFileSync(join(EXAMPLE, f), join(dir, f));
  const ledger = join(dir, "ledger.jsonl");
  return {
    dir,
    home,
    doc: join(dir, "refund-desk.dmdf.json"),
    answers: join(dir, "answers.json"),
    ledger,
    smcx: (...args) => {
      const r = spawnSync(process.execPath, [BIN, ...args], {
        encoding: "utf8",
        cwd: dir,
        env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, JEV_AI_BASE_URL: "http://127.0.0.1:9", TYPESAFE_BASE_URL: "http://127.0.0.1:9" },
      });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
    lines: (path = ledger) =>
      readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as DecisionLedgerLine),
  };
}

const def = (s: Scratch): DecisionModelDefinition => JSON.parse(readFileSync(s.doc, "utf8"));
const sha = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

// ── The parts ────────────────────────────────────────────────────────────────

test("parseValues: name=value and name=@file, each read as the type its input declares", () => {
  const s = scratch();
  const values = parseValues(["message=@message.txt", "order=Order 9 = one lamp", "amount=12"], def(s), s.dir);
  assert.deepEqual(values, {
    message: readFileSync(join(s.dir, "message.txt"), "utf8").trim(),
    order: "Order 9 = one lamp",
    amount: 12,
  });
  assert.throws(() => parseValues(["message"], def(s), s.dir), /`message` is not name=value/);
  assert.throws(() => parseValues(["amount=twelve"], def(s), s.dir), /`amount` is a number, and "twelve" is not one/);
  assert.throws(() => parseValues(["message=@nowhere.txt"], def(s), s.dir), /the file for `message` cannot be read: .*nowhere\.txt/);
  assert.throws(() => parseValues(["message=a", "message=b"], def(s), s.dir), /`message` is given twice/);
  // A name the model does not have is left for the runner to refuse, with the model's inputs listed.
  assert.deepEqual(parseValues(["mesage=m"], def(s), s.dir), { mesage: "m" });
});

test("resolveLedgerPath: the path given, else the document's own, beside the document or under the home", () => {
  const model = { rulings: { ledger: "~/.miadi/decisions/desk.jsonl", snapshot: "desk.ledger.jsonl" } } as unknown as DecisionModelDefinition;
  assert.equal(resolveLedgerPath("/d/desk.dmdf.json", model, undefined, "/h"), "/h/.miadi/decisions/desk.jsonl");
  assert.equal(resolveLedgerPath("/d/desk.dmdf.json", model, "runs.jsonl", "/h"), "/d/runs.jsonl");
  assert.equal(resolveLedgerPath("/d/desk.dmdf.json", model, "/abs/runs.jsonl", "/h"), "/abs/runs.jsonl");
  assert.equal(resolveLedgerPath("/d/desk.dmdf.json", { rulings: { ledger: "kept/desk.jsonl" } } as unknown as DecisionModelDefinition, undefined, "/h"), "/d/kept/desk.jsonl");
  // A snapshot is a copy to read. A run is never written to it.
  assert.equal(resolveLedgerPath("/d/desk.dmdf.json", { rulings: { snapshot: "desk.ledger.jsonl" } } as unknown as DecisionModelDefinition, undefined, "/h"), null);
});

test("fileTransport: answers from a file, for every request or request by request, and says nothing was sent", async () => {
  const s = scratch();
  const context = { group: "desk", questions: ["asks_refund", "category"], definition: { name: "RefundDesk", version: "1.0.0", sha256: "" } };
  const request = { state: {}, questions: {} } as EngineRequest;
  const whole = await fileTransport(s.answers)(request, context);
  assert.deepEqual([whole.sent, whole.model, Object.keys(whole.answers ?? {})], [false, "answers-from-a-file", ["asks_refund", "category", "within_policy"]]);

  const byGroup = join(s.dir, "by-group.json");
  writeFileSync(byGroup, JSON.stringify({ groups: { desk: { answers: { asks_refund: { type: "noul", noul: 0.2 } }, run_id: "r-1" }, within_policy: { error: "the file says this request failed" } } }));
  const one = await fileTransport(byGroup)(request, context);
  assert.deepEqual([one.sent, one.run_id, one.answers], [false, "r-1", { asks_refund: { type: "noul", noul: 0.2 } }]);
  assert.throws(() => fileTransport(byGroup)(request, { ...context, group: "within_policy" }), (e: Error & { sent?: boolean }) => /the file says this request failed/.test(e.message) && e.sent === false);
  assert.throws(() => fileTransport(byGroup)(request, { ...context, group: "other" }), /holds no answers for the request `other`/);
  assert.throws(() => fileTransport(join(s.dir, "nowhere.json")), /the answers file cannot be read/);
  writeFileSync(byGroup, "[1, 2]");
  assert.throws(() => fileTransport(byGroup), /holds neither `answers` nor `groups`/);
});

test("engineTransport: one POST to the service that issued the key, answered here from a file, and never resent", async () => {
  const s = scratch();
  const recorded = JSON.parse(readFileSync(s.answers, "utf8"));
  const binding = { model: "jev-1.14.0", credentials: "JEV_AI_API_KEY" };
  const request = { state: { message: "m" }, model: "jev-1.14.0", questions: { asks_refund: { type: "noul", instructions: "?" } } } as EngineRequest;
  const context = { group: "desk", questions: ["asks_refund"], definition: { name: "RefundDesk", version: "1.0.0", sha256: "" } };
  const calls: { url: string; init: RequestInit }[] = [];
  /** A `fetch` that never leaves this process: it answers from the file. */
  const answering = (status = 200, body: unknown = { model: "jev-1.14.0", answers: recorded.answers }) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status, headers: { "x-jev-run-id": "run-7", "x-jev-paid-input-tokens-used": "15" } });
    }) as typeof fetch;

  const env = { JEV_AI_API_KEY: "a-key-made-up-for-this-test" };
  const response = await engineTransport(binding, { env, fetchImpl: answering() })(request, context);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://jev-ai.pro/api/v1/systemone");
  assert.equal(calls[0].init.method, "POST");
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, "Bearer a-key-made-up-for-this-test");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), request);
  assert.deepEqual([response.sent, response.model, response.run_id, response.paid_input_tokens], [true, "jev-1.14.0", "run-7", 15]);
  assert.deepEqual(response.answers, recorded.answers);

  // A key goes to the service that issued it, and to no other.
  assert.deepEqual(ENGINE_PROVIDERS.map((p) => p.key), ["JEV_AI_API_KEY", "TYPESAFE_API_KEY"]);
  assert.equal((resolveEngine({ credentials: "TYPESAFE_API_KEY" }, { TYPESAFE_API_KEY: "k", JEV_AI_API_KEY: "j" }) as { url: string }).url, "https://api.typesafe.ai/v1/systemone");
  assert.equal((resolveEngine({}, { TYPESAFE_API_KEY: "k" }) as { url: string }).url, "https://api.typesafe.ai/v1/systemone");
  assert.equal((resolveEngine(binding, { JEV_AI_API_KEY: "j", JEV_AI_BASE_URL: "http://localhost:1/api/" }) as { url: string }).url, "http://localhost:1/api/v1/systemone");

  // No key, or a key the runner knows no service for: refused before anything is sent, and the error says nothing left.
  calls.length = 0;
  await assert.rejects(
    async () => engineTransport(binding, { env: {}, fetchImpl: answering() })(request, context),
    (e: Error & { sent?: boolean }) => /no JEV_AI_API_KEY in the environment/.test(e.message) && e.sent === false,
  );
  await assert.rejects(
    async () => engineTransport({ credentials: "SOME_OTHER_KEY" }, { env: { SOME_OTHER_KEY: "x" }, fetchImpl: answering() })(request, context),
    (e: Error & { sent?: boolean }) => /names SOME_OTHER_KEY, and the runner knows no engine for it/.test(e.message) && e.sent === false,
  );
  assert.equal(calls.length, 0);

  // A refusal by the engine is said with its status, and the request is not sent again.
  await assert.rejects(
    async () => engineTransport(binding, { env, fetchImpl: answering(422, { error: { message: "state too large" } }) })(request, context),
    /422 from https:\/\/jev-ai\.pro\/api\/v1\/systemone: state too large \(the request body, state, model or questions are invalid; do not resend it unchanged\) \[run run-7\]/,
  );
  assert.equal(calls.length, 1);
  // The key is in no error.
  await assert.rejects(
    async () =>
      engineTransport(binding, {
        env,
        fetchImpl: (async () => {
          throw new Error("connect ECONNREFUSED");
        }) as typeof fetch,
      })(request, context),
    (e: Error) => /no answer from https:\/\/jev-ai\.pro\/api\/v1\/systemone \(connect ECONNREFUSED\); the outcome is uncertain/.test(e.message) && !e.message.includes("made-up"),
  );
});

// ── A run, as a function ─────────────────────────────────────────────────────

test("decide: a run answered from a file writes one line to the ledger given, and a second run gets its own id", async () => {
  const s = scratch();
  const args = { doc: s.doc, valueArgs: ["message=@message.txt", "order=@order.txt", "amount=12"], cwd: s.dir, subject: "the charger", by: "a-test", ledger: s.ledger, answers: s.answers, now: NOW, home: s.home };
  const first = await decide(args);
  assert.deepEqual([first.record.ok, first.written, first.ledger, first.transport], [true, true, s.ledger, "file"]);
  const [line] = s.lines();
  assert.equal(JSON.stringify(line), JSON.stringify(first.record.line));
  assert.deepEqual(line.definition, { name: "RefundDesk", version: "1.0.0", sha256: sha(readFileSync(s.doc)) });
  assert.deepEqual(line.outcomes, { handling: "refund" });
  assert.equal(line.id, "rd-20261204050607089");
  // The texts are in the ledger by their hash and length. The line holds neither.
  const message = readFileSync(join(s.dir, "message.txt"), "utf8").trim();
  assert.deepEqual(line.inputs.message, { sha256: sha(message), length: message.length });
  assert.equal(readFileSync(s.ledger, "utf8").includes("charger"), true, "the subject is the caller's own words");
  assert.equal(readFileSync(s.ledger, "utf8").includes("do not need it"), false);

  const second = await decide({ ...args, values: { amount: 40 }, valueArgs: ["message=@message.txt", "order=@order.txt"] });
  assert.equal(second.record.line!.id, "rd-20261204050607089-2");
  assert.deepEqual(s.lines().map((l) => [l.id, l.outcomes.handling]), [["rd-20261204050607089", "refund"], ["rd-20261204050607089-2", "review"]]);
});

test("decide: what is refused writes nothing, and a dry run shows each request without sending or writing", async () => {
  const s = scratch();
  const args = { doc: s.doc, valueArgs: ["message=m", "order=o", "amount=12"], cwd: s.dir, by: "a-test", ledger: s.ledger, answers: s.answers, now: NOW, home: s.home };
  const refused = async (change: Record<string, unknown>): Promise<string> => {
    const r = await decide({ ...args, ...change });
    assert.deepEqual([r.record.ok, r.written, r.record.line], [false, false, null]);
    return r.record.refused ?? "";
  };
  assert.match(await refused({ doc: join(s.dir, "nowhere.dmdf.json") }), /no decision model at .*nowhere\.dmdf\.json/);
  assert.match(await refused({ doc: join(s.dir, "message.txt") }), /is not a decision model \(\.dmdf\.json\)/);
  assert.match(await refused({ ledger: undefined }), /'RefundDesk' names no ledger \(rulings\.ledger\): pass one/);
  assert.match(await refused({ by: undefined }), /say who runs it/);
  assert.match(await refused({ valueArgs: ["message=m", "amount=12"] }), /needs a value for: order/);
  assert.match(await refused({ valueArgs: ["message=m", "order=o", "amount=x"] }), /`amount` is a number/);
  assert.match(await refused({ answers: join(s.dir, "nowhere.json") }), /the answers file cannot be read/);
  // The engine is the transport when no file answers. With no key, nothing is run and nothing is written.
  let fetched = 0;
  const fetchImpl = (async () => {
    fetched += 1;
    return new Response("{}");
  }) as typeof fetch;
  assert.match(await refused({ answers: undefined, env: {}, fetchImpl }), /no JEV_AI_API_KEY in the environment.*--answers <file>.*--dry/s);
  assert.equal(fetched, 0);
  assert.equal(existsSync(s.ledger), false);

  // A dry run needs no key, no ledger and nobody's name.
  const dry = await decide({ ...args, dry: true, answers: undefined, by: undefined, ledger: undefined, env: {}, fetchImpl });
  assert.deepEqual([dry.dry, dry.written, dry.ledger, dry.transport, fetched], [true, false, null, "dry", 0]);
  assert.deepEqual(dry.requests.map((r) => [r.group, r.questions, r.built]), [["desk", ["asks_refund", "category"], true], ["within_policy", ["within_policy"], false]]);
  assert.ok(dry.requests[0].request_bytes! > 300);
  assert.match(dry.requests[1].note!, /waits on `category`/);
  assert.equal(existsSync(s.ledger), false);
});

test("decide: the engine's transport is the one used when no file answers, here with a fetch that answers from the file", async () => {
  const s = scratch();
  const recorded = JSON.parse(readFileSync(s.answers, "utf8"));
  const urls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ model: "jev-1.14.0", answers: recorded.answers }), { status: 200, headers: { "x-jev-run-id": `run-${urls.length}` } });
  }) as typeof fetch;
  const r = await decide({ doc: s.doc, valueArgs: ["message=m", "order=o", "amount=12"], cwd: s.dir, by: "a-test", ledger: s.ledger, now: NOW, home: s.home, env: { JEV_AI_API_KEY: "a-key-made-up-for-this-test" }, fetchImpl });
  assert.deepEqual(urls, ["https://jev-ai.pro/api/v1/systemone", "https://jev-ai.pro/api/v1/systemone"]);
  assert.deepEqual([r.record.ok, r.transport, r.written], [true, "engine", true]);
  assert.deepEqual(s.lines()[0].engine.map((e) => [e.group, e.sent, e.model, e.run_id]), [["desk", true, "jev-1.14.0", "run-1"], ["within_policy", true, "jev-1.14.0", "run-2"]]);
  assert.equal(readFileSync(s.ledger, "utf8").includes("made-up"), false, "the key is written nowhere");
});

// ── The command, as a process ────────────────────────────────────────────────

test("smcx decide: runs the example from its document, writes one line, and replays it by its id with no engine", () => {
  const s = scratch();
  const run = s.smcx("--doc", s.doc, "decide", "message=@message.txt", "order=@order.txt", "amount=12", "--answers", s.answers, "--subject", "the charger", "--by", "a-test", "--ledger", s.ledger);
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /^RefundDesk 1\.0\.0\n/);
  assert.match(run.out, /handling: refund \(rule 1\)/);
  assert.match(run.out, /request desk: asks_refund, category · answered by answers-from-a-file · nothing was sent/);
  assert.ok(run.out.trimEnd().endsWith(`ledger: ${s.ledger}`));
  const [line] = s.lines();
  assert.deepEqual(Object.keys(line), ["kind", "id", "at", "by", "subject", "definition", "inputs", "values", "engine", "answers", "outcomes", "status", "rule"]);
  assert.deepEqual([line.kind, line.by, line.subject], ["decision", "a-test", "the charger"]);
  assert.match(line.id, /^rd-\d{17}$/);
  assert.equal(line.definition.sha256, sha(readFileSync(s.doc)));

  // The replay form: recorded answers, this document's tables. It writes nothing.
  const before = readFileSync(s.ledger, "utf8");
  const replay = s.smcx("--doc", s.doc, "decide", "--replay", line.id, "--ledger", s.ledger);
  assert.equal(replay.code, 0, replay.err);
  assert.match(replay.out, new RegExp(`^${line.id}: handling refund by rule 1, recorded refund: same`));
  assert.match(replay.out, /1 of 1 recorded run\(s\) give the outcome their line recorded/);
  assert.equal(readFileSync(s.ledger, "utf8"), before);

  // A change of policy, as a new version, tried on the recorded answers before it is used.
  const next = def(s);
  next.settings.version = "1.1.0";
  next.bars!.find((b) => b.name === "small_under")!.value = 10;
  const nextDoc = join(s.dir, "refund-desk.1.1.0.dmdf.json");
  writeFileSync(nextDoc, JSON.stringify(next, null, 2));
  const changed = s.smcx("--doc", nextDoc, "decide", "--replay", line.id, "--ledger", s.ledger);
  assert.equal(changed.code, 3);
  assert.match(changed.out, /handling review by rule 2, recorded refund: DIFFERENT · no ruling · recorded under 1\.0\.0 · replayed through another document than the one the run pinned/);
  assert.match(changed.out, /0 of 1 recorded run\(s\) give the outcome their line recorded, 1 differ/);

  const absent = s.smcx("--doc", s.doc, "decide", "--replay", line.id, "rd-0", "--ledger", s.ledger, "--json");
  assert.equal(absent.code, 1);
  const report = JSON.parse(absent.out);
  assert.deepEqual([report.same, report.different, report.not_found, report.replays.length], [1, 0, ["rd-0"], 2]);
  assert.equal(readFileSync(s.ledger, "utf8"), before);
});

test("smcx decide: the document may be named first, values may come with --value, and --json gives the record", () => {
  const s = scratch();
  mkdirSync(join(s.dir, "models"));
  const doc = join(s.dir, "models", "refund-desk.dmdf.json");
  copyFileSync(s.doc, doc);
  const run = s.smcx("decide", "models/refund-desk.dmdf.json", "--value", "message=@message.txt", "--value", "order=@order.txt", "--value", "amount=40", "--answers", "answers.json", "--name", "a-seat", "--ledger", "runs/desk.jsonl", "--json");
  assert.equal(run.code, 0, run.err);
  const out = JSON.parse(run.out);
  // --name is who runs it when --by is not given. What the shell names without a root is from where the command runs.
  assert.deepEqual([out.ok, out.written, out.ledger, out.line.by, out.line.outcomes.handling], [true, true, join(s.dir, "runs", "desk.jsonl"), "a-seat", "review"]);
  assert.equal(out.line.definition.sha256, sha(readFileSync(doc)));
  assert.equal(s.lines(join(s.dir, "runs", "desk.jsonl")).length, 1);
});

test("smcx decide: an input over the engine's bound fails its request with a clear error, and the process ends in order", () => {
  const s = scratch();
  writeFileSync(join(s.dir, "long-order.txt"), "o".repeat(ENGINE_LIMITS.MAX_INPUT_BYTES + 500));
  const run = s.smcx("--doc", s.doc, "decide", "message=@message.txt", "order=@long-order.txt", "amount=12", "--answers", s.answers, "--by", "a-test", "--ledger", s.ledger);
  assert.equal(run.code, 3);
  assert.match(run.err, /the input `order` is 64500 bytes, over the 64000 the engine takes for one input; the request `within_policy` was not sent/);
  assert.equal(run.err.includes("    at "), false, "no stack trace");
  assert.match(run.out, /handling: review, by its failure route \(no valid answer for within_policy\)/);
  const [line] = s.lines();
  assert.deepEqual([line.outcomes.handling, line.answers.within_policy, line.inputs.order.length], ["review", null, 64500]);
  assert.deepEqual(line.engine.map((e) => [e.group, e.error === undefined]), [["desk", true], ["within_policy", false]]);

  // The bound is the caller's to move, once they know the engine takes more.
  const loose = s.smcx("--doc", s.doc, "decide", "message=@message.txt", "order=@long-order.txt", "amount=12", "--answers", s.answers, "--by", "a-test", "--ledger", s.ledger, "--max-input-bytes", "70000");
  assert.equal(loose.code, 0, loose.err);
});

test("smcx decide: with no key and no answers file nothing is run, a dry run sends nothing, and the home's ledger is the document's", () => {
  const s = scratch();
  const values = ["message=@message.txt", "order=@order.txt", "amount=12"];
  const noKey = s.smcx("--doc", s.doc, "decide", ...values, "--by", "a-test", "--ledger", s.ledger);
  assert.equal(noKey.code, 1);
  assert.match(noKey.err, /no JEV_AI_API_KEY in the environment/);
  assert.equal(existsSync(s.ledger), false);

  const dry = s.smcx("--doc", s.doc, "decide", ...values, "--dry");
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /dry: request desk: asks_refund, category · \d+ bytes, about \d+ tokens · nothing was sent/);
  assert.match(dry.out, /dry: request within_policy: within_policy · not built: .*waits on `category`/);
  assert.match(dry.out, /nothing was sent and nothing was written/);
  assert.equal(existsSync(s.ledger), false);

  const noLedger = s.smcx("--doc", s.doc, "decide", ...values, "--answers", s.answers, "--by", "a-test");
  assert.equal(noLedger.code, 1);
  assert.match(noLedger.err, /names no ledger \(rulings\.ledger\): pass one with --ledger/);
  const notOne = s.smcx("--doc", join(s.dir, "message.txt"), "decide", ...values, "--answers", s.answers, "--by", "a-test", "--ledger", s.ledger);
  assert.equal(notOne.code, 1);
  assert.match(notOne.err, /is not a decision model \(\.dmdf\.json\)/);

  // A document that names its ledger under ~ is written under the home the process has: here, the scratch one.
  const homed = def(s);
  homed.rulings = { ...homed.rulings, ledger: "~/.miadi/decisions/refund-desk.jsonl" };
  writeFileSync(s.doc, JSON.stringify(homed, null, 2));
  const run = s.smcx("--doc", s.doc, "decide", ...values, "--answers", s.answers, "--by", "a-test");
  assert.equal(run.code, 0, run.err);
  const written = join(s.home, ".miadi", "decisions", "refund-desk.jsonl");
  assert.ok(run.out.trimEnd().endsWith(`ledger: ${written}`));
  const [line] = s.lines(written);
  // And the replay finds the run there, with no ledger named.
  const replay = s.smcx("--doc", s.doc, "decide", "--replay", line.id);
  assert.equal(replay.code, 0, replay.err);
  assert.match(replay.out, /recorded refund: same/);
});

test("replayRecorded: a ledger written before the format's own shape replays by id, and a line that is not JSON is named", () => {
  const gateDir = fileURLToPath(new URL("../../../examples/advance-gate", import.meta.url));
  const s = scratch();
  copyFileSync(join(gateDir, "advance-gate.dmdf.json"), join(s.dir, "advance-gate.dmdf.json"));
  const text = readFileSync(join(gateDir, "ledger-261114.jsonl"), "utf8");
  writeFileSync(join(s.dir, "ledger-261114.jsonl"), `${text}{ not json\n`);
  const ids = text.split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.kind === "decision").map((l) => l.id as string);
  assert.equal(ids.length, 7);
  // No ledger is named: the document's own is under a home that does not hold it, so its snapshot beside it is read.
  const report = replayRecorded({ doc: join(s.dir, "advance-gate.dmdf.json"), ids, home: s.home });
  assert.equal(report.refused, undefined);
  assert.equal(report.ledger, join(s.dir, "ledger-261114.jsonl"));
  assert.deepEqual([report.asked, report.same, report.different, report.not_replayable, report.not_found], [7, 7, 0, 0, []]);
  assert.deepEqual(report.unreadable, [17]);
  assert.match(replayRecorded({ doc: join(s.dir, "advance-gate.dmdf.json"), ids, ledger: "nowhere.jsonl", home: s.home }).refused ?? "", /no ledger at .*nowhere\.jsonl/);
});
