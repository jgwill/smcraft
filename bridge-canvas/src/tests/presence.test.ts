/** Who hears a take, in the dock's words (Episode 590, take 261215050101). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { presenceLine } from "../presence.js";

const line = (presence: Parameters<typeof presenceLine>[1]) => presenceLine("Mia", presence, "2026-12-06-episode-590-x");

test("where no session is open, the dock says what a take does", () => {
  assert.deepEqual(line({ state: "away", takeStarts: true }), { text: "No session of Mia's is open in this episode. A take you record starts it.", word: "away", away: true });
  assert.match(line({ state: "away" }).text, /Nobody is listening yet\. A take waits/, "a service that starts nobody");
  assert.match(line(null).text, /Nobody is listening yet/);
  assert.equal(presenceLine("Mia", { state: "listening" }, null).word, "no episode");
});

test("a session that is starting, or open without a listener, is not away", () => {
  assert.deepEqual([line({ state: "away", takeStarts: true, start: { state: "starting" } }).word, line({ state: "away", start: { state: "starting" } }).away], ["starting", false]);
  assert.match(line({ state: "away", takeStarts: true, companion: { session: "episode-590-mia-companion", wakes: true } }).text, /A take you record wakes it/);
  assert.match(line({ state: "waking", takes: ["261215050101"] }).text, /is given take 261215050101 as soon as it is free/);
  assert.match(line({ state: "waking", takes: [] }).text, /is given your take as soon as/);
});

test("a session that did not start says why, and listening comes before any of it", () => {
  assert.match(line({ state: "away", takeStarts: true, start: { state: "failed", detail: "tide is not here" } }).text, /did not start: tide is not here\. Your take is kept/);
  assert.equal(line({ state: "listening", takeStarts: true, start: { state: "failed" } }).text, "Mia is listening.");
  assert.equal(line({ state: "answering", takes: ["261215050101"], start: { state: "starting" } }).word, "answering take 261215050101");
});
