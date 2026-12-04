# jgwill/smcraft#32, revised body (not posted)

Written on 2026-11-28 on the branch of jgwill/smcraft#33, from the issue's own text of 2026-11-14 and what Episode 564 (miadi-chronicle://564) holds today. It replaces the issue's body when Guillaume posts it, or when the factory folds it in at his word. Nothing here is posted by the session that wrote it.

---

## Context

The loom draws three things of one system: machines (`.smdf.json`, spec 70), data (`.erdf.json`, spec 80) and scenarios (`.sqdf.json`, spec 81), joined by a system (`.sysdf.json`, spec 82). The sequence format began as Guillaume's ask in the Episode 121 format circle (miadi-ceremony://19aa6862-121d-4125-bc2d-aef834dbe05d) and jgwill/smcraft#28.

The Factory makes decisions with Jev, a decision engine that answers typed questions with numbers (Episode 564, miadi-chronicle://564). On 2026-11-14 a seat asked Jev "shall I advance with this action?" before each act it would otherwise decide alone (`advance-gate-261114/` in Episode 564). The gate is now in live use: jgwill/Miadi `scripts/tide/draft-implication.mjs` (jgwill/Miadi#1023) sends each Tide draft-implication request through it. A second document, `episode-birth.dmdf.json`, is staged at version 0.1.

Guillaume, 2026-11-14: "I was really thinking about upgrading the factory to support a fourth new type of diagram, which is a decision model that is based on try to represent what you try to do when you use that decision engine to help you choose. So I would have a representation about the decision model."

On 2026-11-28 Guillaume added a requirement: when a decision is questioned, he and the session that made it must be able to stand in front of the decision diagram together and review how the decision actually happened.

The standard drawing of a decision is OMG DMN's decision requirements diagram (`miadi-foundation:decision-modelling-notations`, held by Episode 564).

## Desired State

A decision model is the loom's fourth drawing, `.dmdf.json` in the draft: inputs, questions a decision engine answers, a rule that combines them, the authority it answers to and the rulings kept on it. It is validated, rendered and turned into the engine's request, and the Factory's Jev callers publish theirs. The document is the decision's type, changed only by a new version. Each decision made is an instance pinned to the version it ran on, and a questioned decision is reviewed on that version's drawing with the path it took marked.

## Action Steps

- [ ] Guillaume settles Q1 to Q7 of rispec 85 (the name, the first scope, system membership, which callers publish, who replaces the 0.1 documents, the `tandt` question kind, the ledger's line shape), and every bar's value
- [ ] Merge rispec 85 with his answers
- [x] `bridge-protocol/src/decision/`: types, `isDecisionModelDefinition`, validation D001 to D007 and D009 to D022, the rule language, typed answers, the evaluator with its rule trace, `toEngineRequest`, the ledger replay; `renderMermaidDecisions` (jgwill/smcraft#33, rispec 85 0.2)
- [x] `mcp/src/decision.ts`: `validate_decision_model`, `decision_request`, `simulate_decision`, `replay_decision_ledger` (jgwill/smcraft#33)
- [x] Spec 82: a decision model as a member kind, D008 (jgwill/smcraft#33)
- [x] `stateloom-decision` skill; Episode 564's advance gate validates and renders through the loom, and its seven recorded runs replay to their recorded bands with no engine (jgwill/smcraft#33)
- [x] Rispec 85 0.3: authority before scoring (triggers, routes, `to_person`), counting per category and scorer, the decision type and instance, and the review of a decision on its pinned diagram (jgwill/smcraft#33)
- [ ] The protocol's part of 0.3: D023 to D027, routes and the categories that routed a run, counting per category, the instance bundle, the review's drawing
- [ ] Each Jev caller publishes its decision model, when Q4 is answered

## Structural Tension

The Factory decides with Jev at every seat's step, and the only place a person can see what one of those decisions asked, combined and left to them is a script and a ledger. When one of those decisions is questioned, nothing yet lets Guillaume and the session that made it review it on the drawing it ran on.

## Related

- jgwill/smcraft#33: rispec 85 (0.3) and its first working version, held for Guillaume's answers
- jgwill/smcraft#28: the sequence format, the same path from a circle ask to a format
- Episode 564 (miadi-chronicle://564): the Jev study, `advance-gate-261114/`, and its ledger of 2026-11-14
- Episode 121 (miadi-chronicle://121): the loom's format circle
- jgwill/Miadi#1023: draft implications, the gate's live caller
- jgwill/miadi-orchestration-kit `claude/miadi-witness/scripts/choose-worker.mjs`: the six trigger questions every caller shares
