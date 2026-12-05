/**
 * The runner (Spec 85): a whole run of a decision model from its document.
 *
 * One request per group goes to a TRANSPORT the caller hands over, the answers
 * are read, the tables are applied, and one ledger line comes back in the
 * format's own shape. Here the transport answers from a file
 * (examples/refund-desk/answers.json), so no engine is asked and nothing
 * leaves the host. Everything in that example is made up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "../decision/sha256.js";
import {
  ENGINE_LIMITS,
  decisionId,
  formatDecisionReplay,
  formatDecisionRunRecord,
  replayDecision,
  runDecision,
  type DecisionTransport,
  type EngineResponse,
} from "../decision/run.js";
import type { EngineRequest } from "../decision/engine.js";
import { replayLedger } from "../decision/ledger.js";
import type { DecisionModelDefinition } from "../decision/definition.js";

const path = (name: string): string => fileURLToPath(new URL(`../../../examples/${name}`, import.meta.url));
const DESK = path("refund-desk/refund-desk.dmdf.json");
const ANSWERS = path("refund-desk/answers.json");
const source = (): string => readFileSync(DESK, "utf8");
const desk = (): DecisionModelDefinition => JSON.parse(source());
const nodeSha = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

const AT = "2026-12-04T05:06:07.089Z";
const MESSAGE = "I bought a charger and I do not need it. Can I have my money back?";
const ORDER = "Order 1042, one charger, 12 dollars, delivered six days ago, sealed.";
const VALUES = { message: MESSAGE, order: ORDER, amount: 12 };

interface Asked {
  group: string;
  request: EngineRequest;
}

/** A transport that answers from a file, and keeps what it was asked. */
function fromFile(file: string, asked: Asked[] = []): DecisionTransport {
  return (request, context) => {
    asked.push({ group: context.group, request });
    const recorded = JSON.parse(readFileSync(file, "utf8")) as EngineResponse;
    return { ...recorded, sent: false };
  };
}

/** The same answers, with one of them replaced. */
function answering(change: Record<string, unknown>, asked: Asked[] = []): DecisionTransport {
  return (request, context) => {
    asked.push({ group: context.group, request });
    const recorded = JSON.parse(readFileSync(ANSWERS, "utf8")) as { answers: Record<string, unknown> };
    return { answers: { ...recorded.answers, ...change }, model: "answers-from-a-file", sent: false };
  };
}

// ── sha256 ───────────────────────────────────────────────────────────────────

test("sha256Hex gives what node's crypto gives, for text and for bytes", () => {
  const texts = ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "é à ü — 決定", "x".repeat(100_003), source()];
  for (const text of texts) assert.equal(sha256Hex(text), nodeSha(text), `text of ${text.length} characters`);
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const bytes = readFileSync(DESK);
  assert.equal(sha256Hex(bytes), nodeSha(bytes));
  assert.equal(sha256Hex(new Uint8Array([0, 255, 128, 7])), nodeSha(new Uint8Array([0, 255, 128, 7])));
});

// ── One whole run ────────────────────────────────────────────────────────────

test("a run sends one request per group through the transport, applies the tables and returns one ledger line", async () => {
  const asked: Asked[] = [];
  const out = await runDecision(source(), VALUES, { transport: fromFile(ANSWERS, asked), at: AT, by: "a-test", subject: "the charger" });

  // One request per group, in the order they can be sent. The second waits on the first's answer.
  assert.deepEqual(asked.map((a) => a.group), ["desk", "within_policy"]);
  assert.deepEqual(asked[0].request.state, { message: MESSAGE });
  assert.deepEqual(Object.keys(asked[0].request.questions), ["asks_refund", "category"]);
  assert.deepEqual(asked[1].request.state, { order: ORDER, category: "billing" });
  assert.deepEqual(Object.keys(asked[1].request.questions), ["within_policy"]);
  assert.equal(asked[0].request.model, "jev-1.14.0");

  assert.equal(out.ok, true);
  assert.equal(out.refused, undefined);
  assert.deepEqual(out.problems, []);
  const handling = out.run!.results.find((r) => r.decision === "handling")!;
  assert.deepEqual([handling.status, handling.outcome, handling.rule], ["decided", "refund", 1]);

  // The line, in the format's own shape: it names the definition and the hashes of the inputs.
  const line = out.line!;
  assert.deepEqual(Object.keys(line), ["kind", "id", "at", "by", "subject", "definition", "inputs", "values", "engine", "answers", "outcomes", "status", "rule"]);
  assert.equal(line.kind, "decision");
  assert.equal(line.id, "rd-20261204050607089");
  assert.equal(line.id, decisionId("RefundDesk", AT));
  assert.deepEqual([line.at, line.by, line.subject], [AT, "a-test", "the charger"]);
  assert.deepEqual(line.definition, { name: "RefundDesk", version: "1.0.0", sha256: nodeSha(readFileSync(DESK)) });
  assert.deepEqual(line.inputs, {
    message: { sha256: nodeSha(MESSAGE), length: MESSAGE.length },
    order: { sha256: nodeSha(ORDER), length: ORDER.length },
    amount: { sha256: nodeSha("12"), length: 2 },
  });
  // Only what a table reads is kept as a value. The texts are named by their hash, never written.
  assert.deepEqual(line.values, { amount: 12 });
  assert.equal(JSON.stringify(line).includes("charger and I do not need it"), false);
  assert.equal(JSON.stringify(line).includes("Order 1042"), false);
  assert.deepEqual(
    line.engine.map((e) => [e.group, e.questions, e.sent, e.model, e.error]),
    [
      ["desk", ["asks_refund", "category"], false, "answers-from-a-file", undefined],
      ["within_policy", ["within_policy"], false, "answers-from-a-file", undefined],
    ],
  );
  assert.equal(line.engine[0].request_bytes, Buffer.byteLength(JSON.stringify(asked[0].request), "utf8"));
  // The answers as the engine gave them.
  assert.deepEqual(line.answers, JSON.parse(readFileSync(ANSWERS, "utf8")).answers);
  assert.deepEqual(line.outcomes, { handling: "refund" });
  assert.deepEqual(line.status, { handling: "decided", sign_off: "awaiting_owner" });
  assert.deepEqual(line.rule, { handling: 1 });

  // The same document, values, answers and time give the same line, byte for byte.
  const again = await runDecision(source(), VALUES, { transport: fromFile(ANSWERS), at: AT, by: "a-test", subject: "the charger" });
  assert.equal(JSON.stringify(again.line), JSON.stringify(line));
  // The document may come as the bytes of its file: the hash is the file's.
  const fromBytes = await runDecision(readFileSync(DESK), VALUES, { transport: fromFile(ANSWERS), at: AT, by: "a-test", subject: "the charger" });
  assert.equal(JSON.stringify(fromBytes.line), JSON.stringify(line));

  const text = formatDecisionRunRecord(out);
  assert.match(text, /^RefundDesk 1\.0\.0\n/);
  assert.match(text, /handling: refund \(rule 1\)/);
  assert.match(text, /request desk: asks_refund, category · answered by answers-from-a-file · nothing was sent/);
});

test("the line a run wrote replays to what it recorded, and no transport is involved", async () => {
  const out = await runDecision(source(), VALUES, { transport: fromFile(ANSWERS), at: AT, by: "a-test" });
  const line = JSON.parse(JSON.stringify(out.line));

  // The loom's own ledger replay reads the line as any other in the format's shape.
  const whole = replayLedger(desk(), [line]);
  assert.deepEqual([whole.counts.runs, whole.replayed, whole.same, whole.different, whole.not_replayable], [1, 1, 1, 0, 0]);

  // One run, by its id. The other lines keep their numbers.
  const replay = replayDecision(desk(), [{ kind: "note" }, line], line.id, { sha256: sha256Hex(source()) });
  assert.equal(replay.found, true);
  assert.equal(replay.document_matches, true);
  assert.equal(replay.pinned_sha256, nodeSha(source()));
  assert.equal(replay.run!.line, 2);
  assert.deepEqual(replay.run!.outcomes.handling, { recorded: "refund", replayed: "refund", status: "decided", rule: 1, same: true });
  assert.equal(replay.run!.same, true);
  assert.match(formatDecisionReplay(replay), /^rd-20261204050607089: handling refund by rule 1, recorded refund: same/);

  // A change of policy is tried on recorded judgment: a new version, whose desk refunds nothing over 10 dollars on its own.
  const next = desk();
  next.settings.version = "1.1.0";
  next.bars!.find((b) => b.name === "small_under")!.value = 10;
  const changed = replayDecision(next, [line], line.id, { sha256: sha256Hex(JSON.stringify(next)) });
  assert.equal(changed.document_matches, false);
  assert.equal(changed.run!.version_matches, false);
  assert.deepEqual(changed.run!.outcomes.handling, { recorded: "refund", replayed: "review", status: "decided", rule: 2, same: false });
  assert.match(formatDecisionReplay(changed), /handling review by rule 2, recorded refund: DIFFERENT/);
  assert.match(formatDecisionReplay(changed), /recorded under 1\.0\.0/);
  assert.match(formatDecisionReplay(changed), /another document than the one the run pinned/);

  // An id the ledger does not hold is said so, and nothing is replayed in its place.
  const absent = replayDecision(desk(), [line], "rd-0");
  assert.deepEqual([absent.found, absent.run], [false, null]);
  assert.match(formatDecisionReplay(absent), /no run rd-0/);
});

test("a recorded run of an earlier ledger replays by its id through rulings.record, with its ruling in force", () => {
  // Episode 564's advance gate (examples/advance-gate): its ledger was written before the format's own shape.
  const gate: DecisionModelDefinition = JSON.parse(readFileSync(path("advance-gate/advance-gate.dmdf.json"), "utf8"));
  const lines = readFileSync(path("advance-gate/ledger-261114.jsonl"), "utf8")
    .split("\n")
    .map((l) => (l.trim() ? (JSON.parse(l) as Record<string, unknown>) : null));
  const whole = replayLedger(gate, lines);
  for (const recorded of whole.runs) {
    const one = replayDecision(gate, lines, recorded.id!);
    assert.equal(one.found, true);
    assert.equal(one.pinned_sha256, null);
    assert.equal(one.document_matches, null);
    assert.equal(one.run!.line, recorded.line);
    assert.equal(JSON.stringify(one.run!.outcomes), JSON.stringify(recorded.outcomes));
    assert.equal(JSON.stringify(one.run!.rulings), JSON.stringify(recorded.rulings));
    assert.equal(one.run!.same, true);
  }
  assert.equal(whole.runs.length, 7);
});

// ── What stops one request, and not the run ──────────────────────────────────

test("an input over the engine's bound fails the request that carries it, with a clear error, and the run goes on", async () => {
  const asked: Asked[] = [];
  const big = "x".repeat(ENGINE_LIMITS.MAX_INPUT_BYTES + 1);
  const out = await runDecision(source(), { ...VALUES, order: big }, { transport: fromFile(ANSWERS, asked), at: AT, by: "a-test" });

  // The request that carries the input is not handed to the transport. The other one is.
  assert.deepEqual(asked.map((a) => a.group), ["desk"]);
  assert.equal(out.ok, false);
  assert.equal(out.refused, undefined);
  assert.deepEqual(out.problems.map((p) => [p.code, p.group, p.input]), [["input_over_limit", "within_policy", "order"]]);
  assert.match(out.problems[0].message, /the input `order` is 64001 bytes, over the 64000 the engine takes for one input; the request `within_policy` was not sent/);

  // The table reads an answer that never came: it takes its failure route, as it would for an engine that failed.
  const handling = out.run!.results.find((r) => r.decision === "handling")!;
  assert.deepEqual([handling.status, handling.outcome, handling.missing], ["failed", "review", ["within_policy"]]);
  const line = out.line!;
  assert.deepEqual(line.outcomes, { handling: "review" });
  assert.deepEqual(line.rule, { handling: null });
  assert.equal(line.answers.within_policy, null);
  assert.deepEqual([line.engine[1].group, line.engine[1].sent, line.engine[1].request_bytes], ["within_policy", false, null]);
  assert.match(line.engine[1].error!, /over the 64000/);
  // The input is still named by its hash and its length.
  assert.deepEqual(line.inputs.order, { sha256: nodeSha(big), length: 64001 });
  // And the line replays to the failure route it recorded.
  const replay = replayDecision(desk(), [JSON.parse(JSON.stringify(line))], line.id);
  assert.deepEqual([replay.run!.same, replay.run!.outcomes.handling.status], [true, "failed"]);

  // A character of several bytes is counted in bytes, as the engine receives it.
  const wide = await runDecision(source(), { ...VALUES, message: "é".repeat(40_000) }, { transport: fromFile(ANSWERS), at: AT });
  // The request that waits on its answer is then not sent either, and says what it waits on.
  assert.deepEqual(wide.problems.map((p) => [p.code, p.group, p.input]), [
    ["input_over_limit", "desk", "message"],
    ["no_value", "within_policy", undefined],
  ]);
  assert.match(wide.problems[1].message, /the request `within_policy` waits on `category`, which gave no value in this run; it was not sent/);
  assert.match(wide.problems[0].message, /80000 bytes/);

  // The caller may set another bound. One input under it passes.
  const loose = await runDecision(source(), { ...VALUES, order: big }, { transport: fromFile(ANSWERS), at: AT, limits: { maxInputBytes: 100_000 } });
  assert.equal(loose.ok, true);
  // A bound that is not a number above zero is no bound at all: the runner keeps its own.
  for (const none of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY]) {
    const kept = await runDecision(source(), { ...VALUES, order: big }, { transport: fromFile(ANSWERS), at: AT, limits: { maxInputBytes: none } });
    assert.deepEqual(kept.problems.map((p) => p.code), ["input_over_limit"], String(none));
  }
  const tight = await runDecision(source(), VALUES, { transport: fromFile(ANSWERS), at: AT, limits: { maxRequestBytes: 300 } });
  assert.deepEqual(tight.problems.map((p) => [p.code, p.group]), [["request_over_limit", "desk"], ["no_value", "within_policy"]]);
  assert.match(tight.problems[0].message, /the request `desk` is \d+ bytes of JSON, over the 300 the engine takes; it was not sent/);
});

test("a transport that fails sends the tables to their failure route: the error is on the line and nothing throws", async () => {
  const asked: string[] = [];
  const failing: DecisionTransport = (request, context) => {
    asked.push(context.group);
    if (context.group === "desk") throw new Error("503 from the engine: upstream unavailable");
    return { answers: {} };
  };
  const out = await runDecision(source(), VALUES, { transport: failing, at: AT });
  // The second request waits on an answer the first never gave: it is not sent.
  assert.deepEqual(asked, ["desk"]);
  assert.equal(out.ok, false);
  assert.deepEqual(out.problems.map((p) => [p.code, p.group]), [
    ["transport_failed", "desk"],
    ["no_value", "within_policy"],
  ]);
  assert.match(out.problems[0].message, /503 from the engine/);
  const line = out.line!;
  assert.deepEqual(line.answers, { asks_refund: null, category: null, within_policy: null });
  assert.deepEqual(line.outcomes, { handling: "review" });
  // The request was handed over, so it may have left the host. One that was never handed over did not.
  assert.deepEqual(line.engine.map((e) => [e.group, e.sent]), [["desk", true], ["within_policy", false]]);
  assert.match(line.engine[0].error!, /503 from the engine/);

  // A transport that knows nothing left says so on its error.
  const noKey: DecisionTransport = () => {
    throw Object.assign(new Error("no key in the environment"), { sent: false });
  };
  const unsent = await runDecision(source(), VALUES, { transport: noKey, at: AT });
  assert.equal(unsent.line!.engine[0].sent, false);
});

test("an answer the engine left out, or one that breaks its contract, is a problem of the run and is kept as given", async () => {
  const bad = { type: "noul", noul: 1.7 };
  const out = await runDecision(source(), VALUES, { transport: answering({ within_policy: bad, category: undefined }), at: AT });
  assert.equal(out.ok, false);
  assert.deepEqual(out.problems.map((p) => [p.code, p.group, p.question]), [
    ["no_answer", "desk", "category"],
    ["no_value", "within_policy", undefined],
  ]);
  assert.equal(out.line!.answers.category, null);

  const invalid = await runDecision(source(), VALUES, { transport: answering({ within_policy: bad }), at: AT });
  assert.deepEqual(invalid.problems.map((p) => [p.code, p.group, p.question]), [["invalid_answer", "within_policy", "within_policy"]]);
  assert.match(invalid.problems[0].message, /a noul is a probability within 0 and 1/);
  assert.deepEqual(invalid.line!.answers.within_policy, bad);
  assert.deepEqual(invalid.line!.outcomes, { handling: "review" });

  // A transport that answers with something that is not a response.
  const nothing = await runDecision(source(), VALUES, { transport: () => null as unknown as EngineResponse, at: AT });
  assert.equal(nothing.problems[0].code, "transport_failed");
  assert.match(nothing.problems[0].message, /gave no answers/);
});

// ── What refuses the run before anything is sent ─────────────────────────────

test("a document that is not valid, a value that is missing, unknown or of the wrong type: refused, and nothing is sent", async () => {
  let calls = 0;
  const counting: DecisionTransport = () => {
    calls += 1;
    return { answers: {} };
  };
  const refusal = async (doc: string, values: Record<string, unknown>, at = AT): Promise<string> => {
    const out = await runDecision(doc, values, { transport: counting, at });
    assert.deepEqual([out.ok, out.line, out.run], [false, null, null]);
    return out.refused ?? "";
  };

  assert.match(await refusal("{ not json", VALUES), /cannot be read as JSON/);
  assert.match(await refusal(JSON.stringify({ state: {} }), VALUES), /is not a decision model/);
  const broken = desk();
  delete broken.settings.version;
  (broken.decisions[3].logic as { hit?: string }).hit = undefined;
  const invalid = await refusal(JSON.stringify(broken), VALUES);
  assert.match(invalid, /^2 problem\(s\) in 'RefundDesk', so it is not run and nothing was sent: /);
  assert.ok(invalid.includes("[D011]") && invalid.includes("[D012]"), invalid);

  assert.match(await refusal(source(), { message: MESSAGE }), /needs a value for: order, amount/);
  assert.match(await refusal(source(), { ...VALUES, order: null }), /needs a value for: order/);
  assert.match(await refusal(source(), { ...VALUES, mesage: "m" }), /`mesage` is not an input of 'RefundDesk' \(its inputs: message, order, amount\)/);
  assert.match(await refusal(source(), { ...VALUES, amount: "12" }), /The input `amount` is a number, and the value given is a string/);
  assert.match(await refusal(source(), VALUES, "yesterday"), /`at` is not a time/);
  // Called with nothing to run with, it still answers in words.
  const bare = await runDecision(source(), VALUES, undefined as never);
  assert.match(bare.refused ?? "", /`at` is not a time/);
  assert.equal(calls, 0);
});

test("a question that rotates is sent in the turned order, and the line records the order sent", async () => {
  const turning = desk();
  (turning.decisions[1].logic as { rotate?: boolean }).rotate = true;
  const asked: Asked[] = [];
  const out = await runDecision(JSON.stringify(turning), VALUES, { transport: fromFile(ANSWERS, asked), at: AT, rotation: 4 });
  assert.deepEqual(Object.keys(asked[0].request.questions.category.criteria as object), ["delivery", "other", "billing"]);
  assert.deepEqual(out.line!.option_order, { category: ["delivery", "other", "billing"] });
  assert.equal(out.ok, true);
  // The caller's model in place of the binding's.
  const other = await runDecision(source(), VALUES, { transport: fromFile(ANSWERS, asked), at: AT, model: "jev-latest" });
  assert.equal(asked.at(-1)!.request.model, "jev-latest");
  assert.equal(other.line!.option_order, undefined);
});

test("a model that asks its engine nothing runs with no transport call", async () => {
  const facts: DecisionModelDefinition = {
    settings: { namespace: "examples", name: "small order", version: "1.0.0" },
    inputs: [{ name: "amount", type: "number" }],
    decisions: [
      {
        name: "lane",
        logic: { kind: "table", hit: "first", rules: [{ when: "small", if: "amount < 25", then: "desk" }, { when: "otherwise", if: "otherwise", then: "queue" }] },
        requires: ["amount"],
        outcomes: ["desk", "queue"],
      },
    ],
  };
  const out = await runDecision(JSON.stringify(facts), { amount: 40 }, {
    transport: () => {
      throw new Error("never called");
    },
    at: AT,
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.line!.engine, []);
  assert.deepEqual(out.line!.outcomes, { lane: "queue" });
  // A name with no capital letter still gives an id.
  assert.equal(out.line!.id, "dm-20261204050607089");
});
