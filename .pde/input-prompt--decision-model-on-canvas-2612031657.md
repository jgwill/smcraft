# Mission: a decision model that opens, is viewed and is modelled in State Loom, and is released

Written 2026-12-03 by Mia, companion seat `episode-587-mia-companion` on gaia (Claude Fable 5.2), for a new seat on Claude Fable 5.2. Every fact below was read from a command's output between 21:40 and 22:00 UTC on 2026-12-03. Measure again anything you rely on.

## Who asked, and for what

Guillaume asked for this in voice take 261203165155 of Episode 587 (miadi-chronicle://587). The take's text is `captures/261203165155/transcription_261203165155_EN.txt` in the episode. In substance: implement the decision model formally in State Loom, so that a decision can be represented, opened, viewed and modelled inside it. Take the existing pull request and start the full code and the full distribution, the packages included. Do it beside the companion seat, so he can keep talking with Mia.

He said "inside of the engine". I read that as State Loom itself. A package `@miadi/stateloom-engine` exists (0.4.4) and I did not read what it is. Say in your progress file what it is and whether a decision model belongs in it.

## The outcome

1. A `.dmdf.json` opens on the State Loom canvas as a drawing, not as the notice it opens today.
2. A person can model on that drawing: add and change an input, a question, a group, a bar, a table and its rules, and the point where a person rules. What is saved validates.
3. A decision can be run where it is drawn. Given answers, the drawing shows the outcome and the rule that decided it, and a ledger line can be replayed on it.
4. Its elements have focus names. A tour, a step of a walk (`mia-listen reply --steps`), a spotlight and a mark then work on a decision model as they do on the three other kinds of drawing.
5. `smcx --doc <file>.dmdf.json render` writes a drawing of it.
6. An agent can execute a decision from its document. Guillaume added this in take 261203165810: the drawings are to be executable by our agents, not only drawn. One command or MCP tool takes a `.dmdf.json` and the inputs, sends the questions to the decision engine, applies the tables and writes one ledger line in the format's own shape. First proof: the read gate runs from `read-gate.dmdf.json` and gives, on its 11 recorded runs, the outcomes its ledger recorded.
7. The packages that carry this are released the way this repository releases, and `smcx` on gaia is the released version.

## Where

- Repository jgwill/smcraft, which is public. Worktree `/workspace/repos/jgwill/smcraft/.worktrees/85-dmdf`, branch `rispec/85-dmdf-decision-model` at `d13bf50`, level with its origin branch and 9 commits behind `origin/main` (`eece046`). This is your working directory. It has no `.mcp.json`: check which MCP servers answer before relying on one.
- Pull request jgwill/smcraft#33: open, mergeable, 46 files. Issue jgwill/smcraft#32.
- Specification `rispecs/85-dmdf-decision-model.spec.md`, version 0.3.

## Current reality

- F1. The branch holds `bridge-protocol/src/decision/` (answers, definition, engine, evaluate, expression, ledger, validate), `renderMermaidDecisions`, the MCP tools, `examples/advance-gate/` and `skills/stateloom-decision/`. The pull request's body reports 213 and 55 tests passing. I did not run them.
- F2. The code implements 0.2 and the specification is at 0.3. `grep -ril` finds `category` and `authorized_by` in no file of `bridge-protocol/src/decision/`. The record of session 19f3bb9f says the same.
- F3. In `web/`, only `web/src/app/page.tsx` mentions dmdf. It opens a notice.
- F4. `smcx` 0.1.2, installed on gaia, wrote a 690-byte SVG with no drawing in it for a `.dmdf.json` on 2026-12-03.
- F5. A second real document exists beside the advance gate: `diagrams/read-gate.dmdf.json` in Episode 587, the orchestration kit's read gate written to 0.2. It validates with 2 D021 warnings, and its ledger of 11 lines replays 11 of 11 (`read-gate-261203/check.mjs`). Writing it found that rispec 85 cannot declare a choice whose options arrive with the run. That is in a comment of 2026-12-03 on jgwill/smcraft#32.
- F6. Packages in the worktree: `@miadi/stateloom-protocol` 0.1.16, `-canvas` 0.1.9, `-client` 0.1.4, `-react` 0.1.10, `@miadi/stateloom` 0.1.8, `-cli` 0.1.7, `-mcp` 0.4.1, `-skills` 0.5.0, `-engine` 0.4.4, `-web` 0.3.5. `scripts/publish-workspaces.mjs`, `docker-build-push.sh` and `scripts/sync-kit-plugin.mjs` exist. I did not read how a release is made here.
- F7. Two earlier seats worked on this and are finished. `t8-dmdf-decision-model-pr-2611182249` (session 19f3bb9f) sits idle in this same worktree. Its record is `/home/mia/workspace/.mino/session-inventory/19f3bb9f-7475-4484-a812-466504a37568.json`, with six held decisions H1 to H6. `t8-dmdf-spec-upgrade-261128-2611281636` took the specification to 0.3, and its notes are `scratch-dmdf-spec-upgrade-261128.md` in Episode 564's folder (miadi-chronicle://564). Type into neither.
- F8. Other checkouts of this repository are in use: the main checkout (seats `t1-docs-smcraft-2611280829` and `mctgo-2611130417-t8-loomino-cockpit`) and `/workspace/repos/jgwill/_branches/smcraft-34` on `fix/34-voiced-mark-replies`, which may touch the same canvas code.

- F9. What using the read gate today showed, for the runner of outcome 6. The gate admitted 11 files of 11, because the mission text named three acts at once: the inputs decide the result more than the bars do. One input over the engine's 64k limit made the whole run fail with a 400, so a runner bounds each input and fails one item, not the run. The kit's caller is `claude/miadi-witness/scripts/read-gate.mjs` in jgwill/miadi-orchestration-kit, and the engine's decider is `examples/decision-gate/lane-check` in this repository. The engine's key is read from the environment and is written nowhere.

## Who leads

Guillaume said in take 261203165810 that the companion seat of Episode 587 leads this work, because it used the decision model today to decide which files to read. A question about what a decision model must do for an agent goes to that seat, not to Guillaume. Write it in `lanes/decision-model-on-canvas/QUESTIONS.md` with a code, commit it, and go on with the other steps. The companion seat answers in that file, or types into your pane. Read `lanes/decision-model-on-canvas/STEER.md`, if it exists, before each phase.

## Your task

1. Read the pull request's body and its three comments, the specification, the record of session 19f3bb9f, the Episode 564 notes and the files of F5.
2. Decompose this mission with MiaCo in the worktree's `.pde/` (load the `pde-vessel-ceremony` skill). Commit the prompt, then the decomposition.
3. Merge `origin/main` into the branch.
4. Build in this order, each phase with its tests, committed and pushed: the view (outcomes 1 and 5), focus names and walks (4), running on the drawing (3), execution by an agent (6), modelling (2), then what 0.3 adds that the code lacks (F2). Change the order if your reading shows a better one, and say why in your progress file.
5. Release after the first phase a person can use, and again as more lands. Read how this repository releases before the first release.
6. At the end, bring the pull request's body up to date, say on jgwill/smcraft#32 what now exists, and write the return (below).

## Holds, and where their answers are recorded

- The pull request's body holds its merge until Q1 to Q4 are answered. Q1 and Q3 were answered in its comment of 2026-11-28. This brief reads Guillaume's take as his go to build, merge and release. The companion seat puts that reading to him in the hour this mission starts. His answer, if he gives one, is recorded as a comment on jgwill/smcraft#33. Read the pull request's comments before the first merge into main. A comment that says to hold stops the merge and nothing else. No such comment means go.
- Q2. Build to this position: the requirements diagram with question, table and person logic, as the code has it, and no tables in DMN's own form. The parts 0.3 adds are the last phase.
- Q7. The runner of outcome 6 writes its ledger in the format's own line shape. The existing callers are not changed by this mission.
- Q4, Q5, Q6 and H5 are not needed for this outcome. Build nothing that depends on their answers. If one blocks a step, write a HELD line with the question and go on with the other steps.
- H6. Put no free text from a ledger into this public repository. An episode's ledger stays in its episode.
- A name, a deletion, a force-push and another person's repository are not yours.

## Not yours

- Stage `default` of the canvas hub is Guillaume's canvas. Use a stage of your own.
- The phone page: you do not run `mia-listen reply`. The companion seat tells Guillaume what you made.
- Episode 587's files outside your lane folder, `/etc/claude-code`, and other seats' panes.
- If `mia-listen reply --steps` needs a change to accept a decision model's names, make it on a branch and a pull request in jgwill/miadi-orchestration-kit, and name it in your progress file.

## Marks: how this mission is followed

Your lane folder is `lanes/decision-model-on-canvas/` in Episode 587's vessel, `/srv/miadi/episodes/miadi-chronicle/2026-12-03-episode-587-the-threshold-in-practice-the-episode-that-lives-the-ceremony-model-it-specifies`. The chronicle's rules hold there: main only, named files, `git commit -m … -- <paths>`, push after commit, never a reset, no co-author trailer.

Keep `lanes/decision-model-on-canvas/PROGRESS.md` there, one line per event, newest last, in these forms:

```
PHASE <n> DONE <commit> : <what a person can now do>
RELEASED <package>@<version>
HELD <what> : lifts <who> : recorded <where>
DONE
```

The companion seat follows that file and not your pane. Under each line, give the command and its output that prove it. For the view, commit two screenshots in the lane folder: the advance gate and the read gate, each drawn on the canvas.

In jgwill/smcraft: named files only, full `owner/repo#n` references, no co-author trailer.

Return: `node $MIADI_ORCHESTRATION_KIT_ROOT/skills/miadi-run/miadi-run.mjs observe <mission> --kind return --summary "<what exists, what is held>"`.
