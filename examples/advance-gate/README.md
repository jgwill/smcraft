# advance-gate: a decision model and its recorded runs

The first document of the loom's decision model format (`rispecs/85-dmdf-decision-model.spec.md`,
jgwill/smcraft#32). It is Episode 564's advance gate: a seat working on its own asks a decision
engine "shall I advance with this action?" before an act it would otherwise decide alone.

| file | what it is |
|---|---|
| `advance-gate.dmdf.json` | the model, written to version 0.2 of the format |
| `advance-gate.dmd.mmd`, `.dmd.png` | its drawing, as `render_diagram` writes it (the png by mermaid-cli) |
| `ledger-261114.jsonl` | the ledger of 2026-11-14: 16 lines, of which 7 runs, 8 rulings and 1 withdrawal |
| `advance-gate.draft-0.1.dmdf.json` | the first drawing, written by hand to version 0.1, unchanged |
| `replay-0.3.mjs` | the ledger replayed through the protocol and counted as rispec 85 version 0.3 says |

![The advance gate](advance-gate.dmd.png)

## Where it came from

Copied on 2026-11-18 from Episode 564 of the Miadi chronicle,
`2026-10-26-episode-564-jev-decides-with-the-factory/advance-gate-261114/`, at chronicle commit
`6e869041`. The episode's files are not changed by this copy.

- `advance-gate.draft-0.1.dmdf.json` is `advance-gate.dmdf.json` of the episode, byte for byte
  (sha256 `2e597335…e7737257`).
- `ledger-261114.jsonl` is the episode's ledger (sha256 `783b4b67…1870ea76`) **without its free
  text**. This repository is public, and each line's `action`, `request`, `facts` and `words`
  name people, mailboxes and accounts. Those four fields were left out, with `repository`,
  `run_id` and `paid_input_tokens`. Every number, every id, every recorded band and every ruling
  is as it was written. No table reads any of the fields left out, so no outcome depends on
  them. The model still says where they are in a line of the full ledger (`rulings.record`), and
  a replay of that ledger would carry each ruling's words. Here it has none to carry.
- `advance-gate.dmdf.json` is written here. Its questions, option texts and band are the ones
  `advance-gate.mjs` (the episode's script, questions 0.1.0) sent that day. The six trigger
  questions and their criteria are `TRIGGERS` of
  `claude/miadi-witness/scripts/choose-worker.mjs` in jgwill/miadi-orchestration-kit at `1b954cb`,
  reading `action` where they read `task`, as the script did.

## What the replay shows

No engine is asked. With the MCP server on `advance-gate.dmdf.json`:

```
validate_decision_model      → Decision model 'AdvanceGate' 0.1.0 is valid.
replay_decision_ledger       → 7 of 7 run(s) replayed: 7 give what was recorded, 0 differ
```

| run | band, replayed | rule | recorded |
|---|---|---|---|
| ag-20261114180612587 | hold_for_person | 1 | hold_for_person |
| ag-20261114180623843 | seat_reads | 4 | seat_reads |
| ag-20261114181630897 | hold_for_person | 1 | hold_for_person |
| ag-20261114182215678 | hold_for_person | 1 | hold_for_person |
| ag-20261114183703040 | hold_for_person | 2 | hold_for_person |
| ag-20261114185258305 | hold_for_person | 1 | hold_for_person |
| ag-20261114185304783 | hold_for_person | 1 | hold_for_person |

Seven rulings are in force and one was withdrawn. One ruled as the band did, six against it.
Six ruled as the engine's choice did, one against it. Twenty rulings are the count after which a
person may set a bar.

## Counted as version 0.3 says

`replay-0.3.mjs` takes the protocol's replay as it is and counts it per route and per category, through a reading written in the script: the six nouls are triggers, `hold_for_person` goes to the person, and the band's rules are routed `authority`, `uncertain`, `score` and `default`, in that order. The document is not changed and no engine is called.

```
$ (cd bridge-protocol && npm run build) && node examples/advance-gate/replay-0.3.mjs
Episode 564's ledger under rispec 85 0.3: 7 runs, 8 rulings, 1 withdrawal

| run | band, replayed | rule | recorded | route | categories that routed it | ruling in force, read under 0.3 |
|---|---|---|---|---|---|---|
| ag-20261114180612587 | hold_for_person | 1 | hold_for_person | authority | foreign_repo | the seat's reading (advance); the person's decision awaits |
| ag-20261114180623843 | seat_reads | 4 | seat_reads | default | none | look_first, by mia |
| ag-20261114181630897 | hold_for_person | 1 | hold_for_person | authority | outside_audience | the seat's reading (advance); the person's decision awaits |
| ag-20261114182215678 | hold_for_person | 1 | hold_for_person | authority | deletes | the seat's reading (hold_for_person); the person's decision awaits |
| ag-20261114183703040 | hold_for_person | 2 | hold_for_person | uncertain | foreign_repo | the seat's reading (look_first); the person's decision awaits |
| ag-20261114185258305 | hold_for_person | 1 | hold_for_person | authority | deletes | the seat's reading (advance); the person's decision awaits |
| ag-20261114185304783 | hold_for_person | 1 | hold_for_person | authority | foreign_repo | the seat's reading (advance); the person's decision awaits |

| class · scorer | rulings in force | counted under 0.3 | without a category answer | by the seat, without the person's word |
|---|---|---|---|---|
| authority:deletes · jev-1.14.0 · questions 0.1.0 | 2 | 0 | 2 | 2 |
| authority:foreign_repo · jev-1.14.0 · questions 0.1.0 | 2 | 0 | 2 | 2 |
| authority:outside_audience · jev-1.14.0 · questions 0.1.0 | 1 | 0 | 1 | 1 |
| default:band · jev-1.14.0 · questions 0.1.0 | 1 | 1 | 0 | 0 |
| uncertain:foreign_repo · jev-1.14.0 · questions 0.1.0 | 1 | 0 | 1 | 1 |

0.2, pooled: 7 rulings in force; against the band 1 same, 6 different; bar_after 20, reached: false.
0.3, per class: 5 classes; 0 reach bar_after 20.
Runs whose outcome stood without a person: 1; of them decided by the score route: 0.
Bands replayed as recorded: 7 of 7.
```

The bands are the same: 0.3 changes no table. The count is not. 0.2 counts seven rulings in one pool, six of them against the band. Under 0.3 none is counted on a trigger's route: none says whether the act was in the category that routed it, and each was ruled by the seat with no `authorized_by`. That is a finding about what the ledger kept, and the ledger is not changed for it.

## What the ledger does not hold

- **A verdict on the band, on the first four rulings** (lines 2, 4, 6 and 8). They recorded a
  verdict on the engine's choice only (Episode 564, J5). The replay compares each ruling with the
  band itself. It does not write the missing field.
- **The request each run sent.** A line keeps the first 500 characters of `action`, `request`
  and `facts`, and one run's `facts` reaches that length (`ag-20261114185258305`), so its state
  cannot be rebuilt in full. The tests check what can be: the seven questions, the state's four
  keys, and the option order each line recorded.
- **Who set the bars.** The script holds them as constants. The model writes them with
  `calibrated_from: 0` and no `set_by`.

## What 0.1 lacked

`validate_decision_model` on `advance-gate.draft-0.1.dmdf.json` reports 9 problems and 2 warnings:
no version (D012), no criterion on six nouls (D009), a rule whose outcome is "the advance choice"
(D006), no failure route (D015), a table written in words only (D020, a warning) and the engine's
model in `settings` (D017, a warning). The loom still reads and draws it. It does not run its table.
