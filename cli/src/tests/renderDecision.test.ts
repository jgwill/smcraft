/**
 * `smcx render` on a decision model (Spec 85): the file helpers and the command
 * itself, run as a process on a copy of Episode 564's advance gate.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DecisionModelDefinition } from "@miadi/stateloom-protocol";
import { defaultDecisionOutputPath, renderDecisionText, renderDecisionToFile } from "../render/file.js";

const GATE = fileURLToPath(new URL("../../../examples/advance-gate/advance-gate.dmdf.json", import.meta.url));
const BIN = fileURLToPath(new URL("../index.js", import.meta.url));
const gate = (): DecisionModelDefinition => JSON.parse(readFileSync(GATE, "utf8"));

/** A scratch copy, so a render never writes beside the repository's own example. */
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "smcx-dmdf-"));
  const doc = join(dir, "advance-gate.dmdf.json");
  copyFileSync(GATE, doc);
  return doc;
}

test("defaultDecisionOutputPath: <name>.dmd.<ext>, beside the document", () => {
  assert.ok(defaultDecisionOutputPath("/a/gate.dmdf.json", "svg").endsWith("/a/gate.dmd.svg"));
  assert.ok(defaultDecisionOutputPath("/a/gate.dmdf.json", "png").endsWith("/a/gate.dmd.png"));
  assert.ok(defaultDecisionOutputPath("/a/gate.dmdf.json", "mermaid").endsWith("/a/gate.dmd.mmd"));
});

test("renderDecisionText: svg and mermaid are text, png and ascii are not", () => {
  const def = gate();
  assert.match(renderDecisionText(def, { format: "svg" }) ?? "", /^<svg /);
  assert.match(renderDecisionText(def, { format: "mermaid" }) ?? "", /^flowchart BT/);
  assert.equal(renderDecisionText(def, { format: "png" }), null);
  assert.equal(renderDecisionText(def, { format: "ascii" }), null);
});

test("renderDecisionToFile: writes the drawing beside the document and says where", async () => {
  const doc = scratch();
  const svg = await renderDecisionToFile(gate(), { format: "svg", doc });
  assert.equal(svg.path, doc.replace(/\.dmdf\.json$/, ".dmd.svg"));
  assert.ok(svg.bytes > 2000);
  const text = readFileSync(svg.path, "utf8");
  assert.ok(text.includes('data-focus="decision:band"') && text.includes('data-focus="input:action"'));
  const mmd = await renderDecisionToFile(gate(), { format: "mermaid", doc });
  assert.ok(mmd.path.endsWith(".dmd.mmd"));
  await assert.rejects(() => renderDecisionToFile(gate(), { format: "ascii", doc }), /no ascii drawing/);
});

test("smcx --doc <file>.dmdf.json render: prints the path of an svg that draws the model", () => {
  const doc = scratch();
  const out = execFileSync(process.execPath, [BIN, "--doc", doc, "render"], { encoding: "utf8" }).trim();
  assert.equal(out, doc.replace(/\.dmdf\.json$/, ".dmd.svg"));
  const text = readFileSync(out, "utf8");
  assert.match(text, /^<svg /);
  assert.ok(text.includes("AdvanceGate"));
  assert.ok(text.includes('data-focus="decision:ruling"'));
  assert.ok(text.includes('stroke-dasharray="6 4"'), "a question is dashed");
});

test("smcx render --as mermaid --out -: the mermaid text on stdout, and nothing written", () => {
  const doc = scratch();
  const out = execFileSync(process.execPath, [BIN, "--doc", doc, "render", "--as", "mermaid", "--out", "-"], { encoding: "utf8" });
  assert.match(out, /^flowchart BT/);
  assert.equal(existsSync(doc.replace(/\.dmdf\.json$/, ".dmd.mmd")), false);
});

test("smcx render: ascii is refused for a decision model, and a file that is not one is named", () => {
  const doc = scratch();
  const ascii = spawnSync(process.execPath, [BIN, "--doc", doc, "render", "--as", "ascii"], { encoding: "utf8" });
  assert.equal(ascii.status, 1);
  assert.match(ascii.stderr, /no ascii drawing/);
  const missing = spawnSync(process.execPath, [BIN, "--doc", join(tmpdir(), "nothing-here.dmdf.json"), "render"], { encoding: "utf8" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no readable decision model/);
});
