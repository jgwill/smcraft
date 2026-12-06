# @miadi/stateloom-mcp

[![npm](https://img.shields.io/npm/v/%40miadi%2Fstateloom-mcp)](https://www.npmjs.com/package/@miadi/stateloom-mcp)

MCP server for stateloom — an LLM agent designs a hierarchical state machine through conversation, and the diagram on your screen changes while it talks.

## Install

```bash
npm install -g @miadi/stateloom-mcp
# or let your MCP client fetch it:
npx -y @miadi/stateloom-mcp
```

## What it is

A [Model Context Protocol](https://modelcontextprotocol.io) server over stdio that gives an agent 70 tools: 22 for state machines, 10 for ERDs, 14 for sequences, 10 for systems, 9 for the stage and 5 for decision models. For a state machine it can create it, add states and events and transitions, validate it, generate code or a RISE rispec from it, and draw it. Every mutation persists to a `.smdf.json` file on disk and — when a bridge URL is configured — emits to the live hub, so a human watching the web canvas or a terminal running `smcx watch` sees each edit as the agent makes it.

It is not the state machine engine (`@miadi/stateloom-engine` runs the machines) and not the hub (`@miadi/stateloom` sequences the live document). This is the agent-facing surface, sitting beside the human-facing ones on the same file.

## Configure your MCP client

```json
{
  "mcpServers": {
    "stateloom": {
      "command": "npx",
      "args": ["-y", "@miadi/stateloom-mcp"],
      "env": {
        "STATELOOM_PROJECT_FILE": "/abs/path/to/statemachine.smdf.json",
        "STATELOOM_BRIDGE_URL": "http://127.0.0.1:4599"
      }
    }
  }
}
```

| Environment variable | Default | Meaning |
|---|---|---|
| `STATELOOM_PROJECT_FILE` | `./statemachine.smdf.json` | The document read and written; also the live room key |
| `STATELOOM_BRIDGE_URL` | — | Hub URL; without it the server persists to disk only |
| `STATELOOM_AGENT_NAME` | — | Presence label shown to other people in the room |
| `STATELOOM_BRIDGE_TOKEN` | — | Handshake token, when the hub requires one |

The legacy `SMCRAFT_*` twin of each name is still honored. The package ships two bins — `stateloom-mcp` and, for existing registrations, `smcraft-mcp`.

## Remote access (optional, 0.2.0+)

By default this server speaks **stdio** and runs as a child process beside one agent,
with that agent's trust. Setting a port switches it to Streamable HTTP so agents on
other machines can reach the same loom. Nothing changes unless you set the port.

```bash
STATELOOM_MCP_HTTP_PORT=4790 \
STATELOOM_MCP_TOKEN="$(openssl rand -hex 32)" \
STATELOOM_MCP_ROOT=/srv/machines \
  npx -y @miadi/stateloom-mcp
# → stateloom-mcp on http://127.0.0.1:4790/mcp
```

| Environment variable | Default | Meaning |
|---|---|---|
| `STATELOOM_MCP_HTTP_PORT` | — | Bind this port and speak HTTP. **Unset means stdio**, unchanged. |
| `STATELOOM_MCP_HTTP_HOST` | `127.0.0.1` | Interface. Loopback by default — put a TLS terminator in front before widening it. |
| `STATELOOM_MCP_TOKEN` | — | **Required in HTTP mode.** `Authorization: Bearer <token>`, compared in constant time. |
| `STATELOOM_MCP_ROOT` | — | Confine the active document to this directory; `set_project_file` refuses to leave it. |
| `STATELOOM_MCP_LOCK_PROJECT` | — | `1`/`true` refuses `set_project_file` outright. |

Endpoints: `POST /mcp` (the MCP endpoint) and `GET /health`.

The server **refuses to start** in HTTP mode without a token. A reachable port here is a
way to read and write files on the host, and a default-open one would be a mistake someone
else pays for.

### What remote mode is not

**It is not multi-tenant.** The active document is process state, so every HTTP client
shares one board. That is the loom's whole premise when a human and an agent work together,
and a hazard between strangers — one caller's `set_project_file` moves the document for
everyone. `STATELOOM_MCP_ROOT` bounds where it can move; `STATELOOM_MCP_LOCK_PROJECT` stops
it moving at all. Run one server per document, or per team, rather than one for everybody.

Each request gets its own server instance and transport (stateless Streamable HTTP), so
clients may connect, disconnect and reconnect freely.

**It does not serve concurrent clients fairly.** `generate_code` shells out to `smcg` and
`render_diagram` shells out to a rasterizer, both synchronously — they block the event loop
for as long as the subprocess runs. On stdio that is invisible, because there is one caller
and it is waiting anyway. Over HTTP, one agent's slow codegen stalls every other request,
and a subprocess outlasting Node's 5-second keep-alive timeout makes those requests fail
outright rather than merely arrive late. Until those calls are made asynchronous, treat a
remote server as serving one working agent at a time, not a pool.

**What is confined and what is not.** With `STATELOOM_MCP_ROOT` set, both caller-supplied
paths — `set_project_file`'s `path` and `render_diagram`'s `path` — are resolved through
`realpath` and refused if they land outside the root, so a symlink inside the root cannot
walk out of it. The server also refuses to start if `STATELOOM_PROJECT_FILE` is itself
outside the root. `generate_code` writes only to a temporary directory. Note that
`STATELOOM_MCP_ROOT` is read the same way every other setting is, so it constrains
`set_project_file` on stdio too if you set it there.

## Tools

| Tool | What it does |
|---|---|
| `create_state_machine` | Start a definition with a namespace and name |
| `add_state` | Add a state; parent defaults to `Root` |
| `add_event` | Add an event to an event source |
| `add_transition` | Add a transition from a state, triggered by an event |
| `remove_state` | Remove a state |
| `remove_transition` | Remove one transition from a state, by event (and target) |
| `add_object` | Declare what the machine is constructed with: an instance and its class |
| `update_state` | Change a state's description, kind or prompt in place |
| `update_event` | Change an event's description in place |
| `set_prompt` | What an agent resolves while the machine is in that state; engines ignore it |
| `get_definition` | Return the whole definition as JSON |
| `load_definition` | Replace the definition from JSON |
| `list_states` | Every state with its kind and transitions |
| `list_events` | Every event |
| `validate_definition` | Run the rule-coded validator |
| `generate_code` | Emit Python or TypeScript from the definition |
| `generate_rispec` | Emit a RISE rispec in markdown, folding in the source PDE's intent when the SMDF carries one |
| `render_diagram` | Draw the machine as `png`, `svg`, `mermaid` or `ascii`, write it beside the document, and hand a `png` back inside the tool result so the agent sees what it designed |
| `set_project_file` | Re-point the loom at another document mid-session — a `.smdf.json`, `.erdf.json`, `.sqdf.json`, `.sysdf.json` or `.dmdf.json`; disk target and live room both move |
| `get_project_file` | The active document path, whether it exists, and bridge status |
| `get_notes` | Every note in the active document in one call — the diagram's own first, then each shape that has one |
| `set_notes` | Save (or, with an empty string, clear) working notes on the diagram or on one state / entity. Kept in the document for whoever opens it next; ignored by engines and codegen |

### Entity-relationship diagrams

The same server designs the **data** beside the machines, in a sibling `.erdf.json`. The
active document's type is its extension: while an ERD is active, `get_definition`,
`load_definition` and `render_diagram` (mermaid `erDiagram`) answer for it, and the
state-machine tools refuse to write a machine over it.

| Tool | What it does |
|---|---|
| `create_erd` | Start an ERD beside the active document and make it the active one |
| `add_entity` / `update_entity` / `remove_entity` | An entity, optionally `weak`; removing one takes its relationships with it |
| `add_attribute` / `remove_attribute` | `type`, `key` (`pk` / `uk`), `references` (the foreign key), `nullable`, and `stateOf` — the state machine whose state this attribute stores |
| `add_relationship` / `remove_relationship` | `1:1`, `1:N`, `N:1`, `N:M`, read left to right, with a verb as the label |
| `validate_erd` | Rules E001–E005 |
| `check_links` | Rules L001–L004: what a state machine names — an object's class, a field in a guard, a `stateOf` — that the ERD does not carry |

Format and rules: [Spec 80 — ERDF](https://github.com/jgwill/smcraft/blob/main/rispecs/80-erdf-format.spec.md).

### Sequences

A usage scenario in a sibling `.sqdf.json`: `create_sequence`, `add_participant`, `update_participant`, `rename_participant`, `move_participant`, `remove_participant`, `add_message`, `update_message`, `remove_message`, `move_message`, `add_fragment`, `add_fragment_message`, `remove_fragment`, `validate_sequence` (S001–S006). Format: [Spec 81 — SQDF](https://github.com/jgwill/smcraft/blob/main/rispecs/81-sqdf-format.spec.md).

### Systems

The drawings as one system in a `.sysdf.json`: `create_system`, `add_member`, `remove_member`, `add_actor`, `remove_actor`, `set_reconcile_mode`, `check_system`, `replay_scenario`, `reconcile_scenario`, and `show`, which points the canvases open on the system at a member and an element. Format: [Spec 82 — SYSDF](https://github.com/jgwill/smcraft/blob/main/rispecs/82-sysdf-system.spec.md).

### Decision models

The same server reads a **decision model** in a sibling `.dmdf.json`
([Spec 85 — DMDF](https://github.com/jgwill/smcraft/blob/main/rispecs/85-dmdf-decision-model.spec.md)):
what a decision engine is asked, the table that decides from its answers, and the person who
rules. While one is active, `get_definition`, `load_definition`, `render_diagram` (mermaid, to
`<name>.dmd.mmd`; svg or png when asked, `<name>.dmd.svg` or `.dmd.png`), `get_notes` and `set_notes` answer for it. One tool calls an engine,
`run_decision`. The others ask nothing.

| Tool | What it does |
|---|---|
| `validate_decision_model` | Rules D001–D007 and D009–D022; D008 (the events and entities it names) is `check_system`'s |
| `decision_request` | The request the model makes of its engine, built from the document. Nothing is sent |
| `simulate_decision` | One run from recorded answers: each table's outcome, the rule that decided it and what each rule read. A person's decision is `awaiting_owner` unless a ruling is given |
| `replay_decision_ledger` | Every recorded run of a ledger replayed through the model, each compared with the outcome it recorded, and the rulings in force counted against `rulings.bar_after`. A line that lacks a field a table reads is named, not completed. `bars` tries other bar values on the same answers and changes nothing |
| `run_decision` | One whole run from the document: each group of questions goes to the decision engine (its key is read from the environment variable the binding names), the tables are applied, and one line is appended to the ledger with the document's name, version and sha256 and each input's hash. `answers_file` answers from a file and `dry` only shows the requests: neither sends anything. An input over the engine's bound stops its one request, not the run. `replay` takes recorded runs by their decision ids through the tables again, with no engine asked and nothing written |

### The stage and the marks

The agent shows its work on the person's canvas and hears what they point at
([Spec 83](https://github.com/jgwill/smcraft/blob/main/rispecs/83-stage-and-marks.spec.md)).
Needs the hub (`STATELOOM_BRIDGE_URL`); the canvas and this server on one stage
(`STATELOOM_STAGE`, default `default`).

| Tool | What it does |
|---|---|
| `show_step` | One step now: open a drawing, select `focus`, light `spotlight` while the rest dims, frame `region`, show `say` as a caption |
| `write_tour` | A walkthrough as `<name>.tour.json`, played back by the canvas with its own controls (T001–T009) |
| `play_tour` | Hand a tour to the canvases, from a step, playing or paused |
| `stage_control` | play, pause, next, prev, goto, stop |
| `read_marks` | What is on the person's screen, and the marks waiting — notes on elements or an area of a drawing, kept in `<drawing>.marks.json` |
| `await_marks` | Wait for the person's next mark or reply |
| `answer_mark` | Reply in a mark's thread; `resolve`; `show` lights what it is about with the answer as the caption |
| `add_mark` | Leave a question pinned on elements of a drawing |
| `what_is_on_screen` | What the person's canvas shows right now |

Also exposed: the resource `smcraft://definition` (the current definition), and the prompt `design-state-machine` — a guided conversation for building one from a domain description.

## What a session looks like

> **You:** design an order fulfillment workflow
>
> The agent calls `create_state_machine`, then `add_event` and `add_state` and `add_transition` a few times, then `validate_definition` to check its work, then `render_diagram` to look at it. Every one of those writes `/abs/path/to/statemachine.smdf.json` and pushes the change to the hub. Your canvas redraws as it goes.

Because rooms are keyed by the document's absolute path, `set_project_file` is how one agent moves between machines in a session — point it at another episode's diagram and the next edit lands there instead.

## Part of the stateloom stack

| Package | Role |
|---|---|
| [`@miadi/stateloom-engine`](https://www.npmjs.com/package/@miadi/stateloom-engine) | State machine engine: parser, validator, interpreter, code generators |
| [`@miadi/stateloom-protocol`](https://www.npmjs.com/package/@miadi/stateloom-protocol) | Patch ops, diff/apply, layout, renderers — zero runtime deps |
| [`@miadi/stateloom`](https://www.npmjs.com/package/@miadi/stateloom) | socket.io hub holding the live document |
| [`@miadi/stateloom-client`](https://www.npmjs.com/package/@miadi/stateloom-client) | Framework-agnostic client for the hub |
| [`@miadi/stateloom-react`](https://www.npmjs.com/package/@miadi/stateloom-react) | React binding over the client |
| [`@miadi/stateloom-cli`](https://www.npmjs.com/package/@miadi/stateloom-cli) | `smcx` — terminal design surface and renderers |
| [`@miadi/stateloom-mcp`](https://www.npmjs.com/package/@miadi/stateloom-mcp) | MCP server so LLM agents can design machines — **this package** |

## License

MIT © Guillaume Isabelle
