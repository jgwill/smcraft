/**
 * `run_decision` (Spec 85), driven the way an agent drives it: a real
 * McpServer, a real Client, an in-memory transport, and a temp directory
 * holding a copy of examples/refund-desk, where everything is made up.
 *
 * No engine is asked. A run is answered from a file, through the tool's own
 * `answers_file` or through a transport the host hands the tool, and the
 * host's environment holds no key. Every ledger is under the temp directory.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ENGINE_LIMITS, replayLedger, type DecisionLedgerLine, type DecisionModelDefinition, type DecisionTransport } from "@miadi/stateloom-protocol";
import { registerDecisionTools, type DecisionHost } from "../decision.js";

const EXAMPLE = fileURLToPath(new URL("../../../examples/refund-desk", import.meta.url));
const DESK = "refund-desk.dmdf.json";
const VALUES = { message: "I do not need the charger. Can I have my money back?", order: "Order 1042, one charger, sealed.", amount: 12 };

interface Rig {
  dir: string;
  asked: string[];
  call(name: string, args?: Record<string, unknown>): Promise<{ text: string; blocks: string[]; isError: boolean }>;
  def(): DecisionModelDefinition;
  lines(name?: string): DecisionLedgerLine[];
  close(): Promise<void>;
}

/**
 * `engine`: the host hands the tool a transport that answers from the file,
 * as the server hands it the engine's. Without it the tool looks for a key in
 * an environment that has none, and a `fetch` that fails the test if reached.
 */
async function rig(opts: { root?: boolean; engine?: boolean; agent?: string } = {}): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), "loom-run-"));
  cpSync(EXAMPLE, dir, { recursive: true });
  mkdirSync(join(dir, "home"));
  const asked: string[] = [];
  const fromFile: DecisionTransport = (_request, context) => {
    asked.push(context.group);
    return { ...JSON.parse(readFileSync(join(dir, "answers.json"), "utf8")), run_id: `run-${asked.length}`, sent: true };
  };
  const host: DecisionHost = {
    projectFile: () => join(dir, DESK),
    emitFull: () => undefined,
    outsideRoot: (p) => (opts.root && p !== dir && !resolve(p).startsWith(dir + "/") ? `Refused: ${p} is outside ${dir}` : undefined),
    runner: {
      home: join(dir, "home"),
      env: {},
      agentName: opts.agent,
      fetchImpl: (async () => {
        throw new Error("a test never reaches the network");
      }) as typeof fetch,
      ...(opts.engine ? { transport: () => fromFile } : {}),
    },
  };
  const server = new McpServer({ name: "run-test", version: "0.0.0" });
  registerDecisionTools(server, host);
  const client = new Client({ name: "run-test-client", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    dir,
    asked,
    call: async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const blocks = (r.content as { type: string; text?: string }[]).map((c) => c.text ?? "");
      return { text: blocks.join("\n"), blocks, isError: r.isError === true };
    },
    def: () => JSON.parse(readFileSync(join(dir, DESK), "utf8")),
    lines: (name = "ledger.jsonl") =>
      readFileSync(join(dir, name), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as DecisionLedgerLine),
    close: async () => {
      await client.close();
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("run_decision runs the model from its document through the engine's transport, and writes one line in the format's shape", async () => {
  const r = await rig({ engine: true, agent: "a-seat" });
  try {
    const run = await r.call("run_decision", { values: VALUES, subject: "the charger", ledger: "ledger.jsonl" });
    assert.equal(run.isError, false, run.text);
    // One request per group went to the transport the host handed over.
    assert.deepEqual(r.asked, ["desk", "within_policy"]);
    const text = run.blocks[0].split("\n");
    assert.equal(text[0], "RefundDesk 1.0.0");
    assert.match(run.blocks[0], /handling: refund \(rule 1\)/);
    assert.match(run.blocks[0], /request desk: asks_refund, category · answered by answers-from-a-file \(run run-1\) · sent, \d+ bytes/);
    assert.equal(text.at(-1), `ledger: ${join(r.dir, "ledger.jsonl")}`);

    const [line] = r.lines();
    assert.deepEqual(JSON.parse(run.blocks[1]), line);
    assert.deepEqual(Object.keys(line), ["kind", "id", "at", "by", "subject", "definition", "inputs", "values", "engine", "answers", "outcomes", "status", "rule"]);
    // Who runs it is the server's agent when the call does not say.
    assert.deepEqual([line.kind, line.by, line.subject], ["decision", "a-seat", "the charger"]);
    assert.deepEqual(line.definition, { name: "RefundDesk", version: "1.0.0", sha256: createHash("sha256").update(readFileSync(join(r.dir, DESK))).digest("hex") });
    assert.deepEqual(line.inputs.message, { sha256: createHash("sha256").update(VALUES.message).digest("hex"), length: VALUES.message.length });
    assert.deepEqual(line.values, { amount: 12 });
    assert.equal(readFileSync(join(r.dir, "ledger.jsonl"), "utf8").includes("money back"), false);
    assert.deepEqual(line.outcomes, { handling: "refund" });

    // The line is one the existing ledger tool replays, and it gives what it recorded.
    const whole = replayLedger(r.def(), [line]);
    assert.deepEqual([whole.replayed, whole.same], [1, 1]);
    const tool = await r.call("replay_decision_ledger", { ledger: "ledger.jsonl" });
    assert.match(tool.text, /1 of 1 run\(s\) replayed: 1 give what was recorded, 0 differ/);
  } finally {
    await r.close();
  }
});

test("run_decision replays a recorded run by its id through the document's tables: no engine, nothing written", async () => {
  const r = await rig({ engine: true });
  try {
    await r.call("run_decision", { values: VALUES, by: "a-test", ledger: "ledger.jsonl" });
    const [line] = r.lines();
    const before = readFileSync(join(r.dir, "ledger.jsonl"), "utf8");
    r.asked.length = 0;

    const same = await r.call("run_decision", { replay: line.id, ledger: "ledger.jsonl" });
    assert.equal(same.isError, false, same.text);
    assert.match(same.blocks[0], new RegExp(`^${line.id}: handling refund by rule 1, recorded refund: same · no ruling\\n1 of 1 recorded run\\(s\\) give the outcome their line recorded\\n`));
    assert.match(same.blocks[0], /no engine was asked and nothing was written/);
    // One run replayed comes with its rule trace.
    assert.match(same.blocks[1], /rule 1 holds: a refund is asked for, surely, the amount is small and the order is within the policy/);

    // A new version of the document, tried on the recorded answers before it is used.
    const next = r.def();
    next.settings.version = "1.1.0";
    next.bars!.find((b) => b.name === "small_under")!.value = 10;
    writeFileSync(join(r.dir, DESK), JSON.stringify(next, null, 2));
    const changed = await r.call("run_decision", { replay: [line.id, "rd-0"], ledger: "ledger.jsonl" });
    assert.equal(changed.isError, true);
    assert.match(changed.text, /handling review by rule 2, recorded refund: DIFFERENT · no ruling · recorded under 1\.0\.0 · replayed through another document than the one the run pinned/);
    assert.match(changed.text, /no run rd-0 in the ledger/);
    assert.match(changed.text, /0 of 2 recorded run\(s\) give the outcome their line recorded, 1 differ, 1 not in the ledger/);

    assert.deepEqual(r.asked, []);
    assert.equal(readFileSync(join(r.dir, "ledger.jsonl"), "utf8"), before);
    const mixed = await r.call("run_decision", { replay: line.id, values: VALUES, ledger: "ledger.jsonl" });
    assert.equal(mixed.isError, true);
    assert.match(mixed.text, /A replay takes the answers its run recorded, and no value/);
  } finally {
    await r.close();
  }
});

test("run_decision answers from a file or only shows the requests, and an input over the bound stops its one request", async () => {
  const r = await rig();
  try {
    writeFileSync(join(r.dir, "message-file.txt"), `${VALUES.message}\n`);
    const fromFile = await r.call("run_decision", { values: { order: VALUES.order, amount: 40 }, value_files: { message: "message-file.txt" }, by: "a-test", ledger: "ledger.jsonl", answers_file: "answers.json" });
    assert.equal(fromFile.isError, false, fromFile.text);
    assert.match(fromFile.blocks[0], /handling: review \(rule 2\)/);
    assert.match(fromFile.blocks[0], /request desk: asks_refund, category · answered by answers-from-a-file · nothing was sent/);
    assert.deepEqual(r.lines()[0].inputs.message, { sha256: createHash("sha256").update(VALUES.message).digest("hex"), length: VALUES.message.length });

    const dry = await r.call("run_decision", { values: VALUES, dry: true });
    assert.equal(dry.isError, false, dry.text);
    assert.match(dry.blocks[0], /dry: request desk: asks_refund, category · \d+ bytes, about \d+ tokens · nothing was sent/);
    assert.match(dry.blocks[0], /dry: nothing was sent and nothing was written/);
    assert.deepEqual(Object.keys(JSON.parse(dry.blocks[1]).desk), ["state", "model", "questions"]);
    assert.equal(r.lines().length, 1);

    // Over the bound: the request that carries the input is not sent, the table takes its failure route, the line says why.
    const big = "o".repeat(ENGINE_LIMITS.MAX_INPUT_BYTES + 1);
    const over = await r.call("run_decision", { values: { ...VALUES, order: big }, by: "a-test", ledger: "ledger.jsonl", answers_file: "answers.json" });
    assert.equal(over.isError, true);
    assert.match(over.blocks[0], /the input `order` is 64001 bytes, over the 64000 the engine takes for one input; the request `within_policy` was not sent/);
    assert.match(over.blocks[0], /handling: review, by its failure route \(no valid answer for within_policy\)/);
    const failed = r.lines()[1];
    assert.deepEqual([failed.outcomes.handling, failed.answers.within_policy, failed.engine[1].sent], ["review", null, false]);
    const moved = await r.call("run_decision", { values: { ...VALUES, order: big }, by: "a-test", ledger: "ledger.jsonl", answers_file: "answers.json", max_input_bytes: 70_000 });
    assert.equal(moved.isError, false, moved.text);
  } finally {
    await r.close();
  }
});

test("run_decision refuses in words, before anything is sent: no key, no ledger, nobody named, a value missing, a path outside the root", async () => {
  const r = await rig({ root: true });
  try {
    const refused = async (args: Record<string, unknown>): Promise<string> => {
      const out = await r.call("run_decision", args);
      assert.equal(out.isError, true, out.text);
      return out.text;
    };
    // The host's environment holds no key: the engine cannot be asked, and nothing is written.
    assert.match(await refused({ values: VALUES, by: "a-test", ledger: "ledger.jsonl" }), /no JEV_AI_API_KEY in the environment: the engine cannot be asked\. `answers_file` answers from a file, and `dry` shows the requests/);
    assert.match(await refused({ values: VALUES, by: "a-test", answers_file: "answers.json" }), /'RefundDesk' names no ledger \(rulings\.ledger\): pass one with `ledger`/);
    assert.match(await refused({ values: VALUES, ledger: "ledger.jsonl", answers_file: "answers.json" }), /say who runs it: `by` \(or STATELOOM_AGENT_NAME\)/);
    assert.match(await refused({ values: { message: "m" }, by: "a-test", ledger: "ledger.jsonl", answers_file: "answers.json" }), /needs a value for: order, amount/);
    assert.match(await refused({ values: { ...VALUES, amount: "12" }, by: "a-test", ledger: "ledger.jsonl", answers_file: "answers.json" }), /The input `amount` is a number, and the value given is a string/);
    // A ledger, an answers file and a value's file are read and written only where documents may be.
    assert.match(await refused({ values: VALUES, by: "a-test", ledger: "../refund-desk.jsonl", answers_file: "answers.json" }), /^Refused: .*refund-desk\.jsonl is outside/);
    assert.match(await refused({ values: VALUES, by: "a-test", ledger: "ledger.jsonl", answers_file: "/etc/hostname" }), /^Refused: \/etc\/hostname is outside/);
    assert.match(await refused({ values: VALUES, value_files: { message: "../elsewhere.txt" }, by: "a-test", ledger: "ledger.jsonl", answers_file: "answers.json" }), /^Refused: .*elsewhere\.txt is outside/);
    assert.match(await refused({ replay: "rd-1", ledger: "/etc/hostname" }), /^Refused: \/etc\/hostname is outside/);
    assert.match(await refused({ replay: "rd-1", ledger: "nowhere.jsonl" }), /no ledger at .*nowhere\.jsonl/);
    assert.equal(existsSync(join(r.dir, "ledger.jsonl")), false);
    assert.deepEqual(r.asked, []);
  } finally {
    await r.close();
  }
});
