# stateloom skills

Agent-installable skills for **stateloom / smcraft** — designing, validating, rendering,
generating and specifying hierarchical state machines (`.smdf.json`), and the drawings beside
them (ERDs, sequences, systems and decision models), shown on a person's canvas.

Each directory here is a self-contained Claude Code skill. `stateloom skills install <name>`
copies the directory verbatim into the consumer's `.claude/skills/<name>/`, so an agent that
has never seen this repository can load one and act.

## The skills

| Skill | What it covers | Install |
|---|---|---|
| `stateloom-setup` | Standing the whole system up from nothing: npm/PyPI packages, MCP registration, the `.smdf.json` project document, the hub on 4599, the web designer on 4598, the `STATELOOM_*` env contract, and a verification checklist that proves each piece is live. | `stateloom skills install stateloom-setup` |
| `stateloom-docker` | The whole loom in containers: one image, four roles, **one published port**. `stateloom docker up`, the `jgwill/stateloom` image, compose, the same-origin gateway that makes a containerised canvas connect without being told the network, MCP over HTTP with a bearer token, and the document mount. | `stateloom skills install stateloom-docker` |
| `stateloom-design` | Designing a machine conversationally through the 22 state-machine MCP tools — tool order, building a hierarchy, reading validation output, the mistakes that produce V003/V004 errors, and the notes a person leaves on a diagram (`get_notes` / `set_notes`). | `stateloom skills install stateloom-design` |
| `stateloom-erd` | Designing the DATA beside the machines: an entity-relationship diagram in a sibling `.erdf.json` — entities, attributes, keys, cardinality, weak entities, the E001–E005 rules, `check_links` (what a machine names that the data does not have), `stateOf`, and the two notations (crow's foot, Chen) that are a view and never data. | `stateloom skills install stateloom-erd` |
| `stateloom-sequence` | Telling a usage scenario in a sibling `.sqdf.json`: participants (actors, services, a machine's objects, holders of entities), ordered messages that fire events, carry entities and name the state that follows, `alt`/`opt`/`loop` fragments with an explicit branch point, and the S001–S006 rules. | `stateloom skills install stateloom-sequence` |
| `stateloom-decision` | A decision model in a sibling `.dmdf.json` (Spec 85): what a decision engine is asked (typed questions, each with its criterion, grouped by request), the table that decides from the answers (hit policy, rules in words and in the rule language, bars, a failure route), the person who rules, the D001–D022 rules, the request built and never sent (`decision_request`), and runs replayed from recorded answers or a ledger with no call to an engine (`simulate_decision`, `replay_decision_ledger`), and a run from the document that asks the engine and writes one ledger line (`run_decision`, `smcx decide`). | `stateloom skills install stateloom-decision` |
| `stateloom-system` | The drawings as one system in a `.sysdf.json`: members and actors, `check_system` (Y001–Y004, L001–L008), the replay of each scenario through the machines, reconcile in `propose` or `auto` mode (the scenario updates the machines, the ERD and the actors), `show` to point the live canvas, and one rispec from a whole system. | `stateloom skills install stateloom-system` |
| `stateloom-stage` | Showing the person the work on the live canvas and hearing what they point at (Spec 83): `show_step` (a drawing, what to light, a sentence beside it), tours written once and played back (`write_tour`, `play_tour`, `stage_control`), the person's marks on any drawing read before replying (`read_marks`), answered in their thread (`answer_mark`), an agent's own questions (`add_mark`), and waiting for the next mark (`await_marks`, `smcx marks await`); answering a take spoken at the canvas with steps it plays in Mia's voice (Spec 84). | `stateloom skills install stateloom-stage` |
| `stateloom-live-loop` | The real-time bridge: agent and human editing one board at once. Hub, rooms keyed by absolute path, presence, `smcx watch`, the web canvas, persist-then-emit, external-edit detection, and diagnosing `○ no disk`. | `stateloom skills install stateloom-live-loop` |
| `stateloom-render` | Drawing the machine from all three surfaces (CLI, MCP, web), the four formats (a decision model in svg, png or mermaid), the PNG rasterizer fallback chain, and `--stamp` export naming. | `stateloom skills install stateloom-render` |
| `stateloom-codegen` | SMDF → validated → generated Python (or TypeScript), the runtime the generated code imports, and how to run the result. | `stateloom skills install stateloom-codegen` |
| `stateloom-rispec` | Emitting a RISE rispec (markdown specification) from a machine with `generate_rispec`, including the PDE-sourced path. | `stateloom skills install stateloom-rispec` |
| `stateloom-service` | Running the loom as supervised background services instead of terminals: systemd user units over the published packages, a stack env file, version pins, and the upgrade-and-restart that a bare `systemctl restart` cannot do. | `stateloom skills install stateloom-service` |
| `stateloom-tailnet` | Publishing the pair on a private Tailscale tailnet — one named Service, two endpoints, TLS on both, and the runtime bridge URL a remote browser dials. | `stateloom skills install stateloom-tailnet` |

Install every skill at once:

```bash
stateloom skills install --all
```

## Install target

The default target is `.claude/skills/` in the current working directory. A skill lands as
`.claude/skills/<name>/SKILL.md` plus whatever reference files ship beside it. Claude Code
discovers it on the next session start.

To install into a different root, pass the directory:

```bash
stateloom skills install stateloom-setup --dir /path/to/project/.claude/skills
```

## Reading order

`stateloom-setup` first — every other skill assumes a project document exists and, for the
live surfaces, that the hub is running. After setup, the skills are independent:

```
stateloom-docker ─── or ─── stateloom-setup
                                │
   ┌────────────────────────────┤
   ├── stateloom-erd ─────── (the data beside the machines; pairs with stateloom-design)
   ├── stateloom-sequence ── (the scenarios; walk through the machines)
   ├── stateloom-decision ── (the decisions; what an engine judges, a table decides, a person rules)
   ├── stateloom-system ──── (all of them as one system; after design, erd, sequence)
   ├── stateloom-design ──┬── stateloom-render
   │                      ├── stateloom-codegen
   │                      └── stateloom-rispec
   ├── stateloom-live-loop
   └── stateloom-service ──── stateloom-tailnet
```

**Standing it up is a fork, not a sequence.** `stateloom-docker` is one command and one
port and needs nothing installed but Docker; `stateloom-setup` assembles the same loom as
native processes, for a host without Docker or for developing the packages themselves.
Take one. Everything downstream is identical either way.

`stateloom-service` is the native pair as supervised systemd units, for a machine that
should still be serving tomorrow; `stateloom-tailnet` then lifts it off loopback onto a
private network. Take those two only when the board must outlive the terminal and you did
not take the container route, which already restarts itself.

## The one rule that saves the most time

`STATELOOM_PROJECT_FILE` must be an **absolute** path. The MCP server, the web app and the
CLI each resolve a relative path against their own working directory — three processes, three
directories, one relative path, silent divergence. It presents in the web toolbar as
`○ no disk`. Every skill here states absolute paths for that reason.
