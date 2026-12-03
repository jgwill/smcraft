# KINSHIP — SMCraft

## Identity

**Stateloom** (repository SMCraft, State Machine Craft) is the drawing loom of the Miadi Factory: a person and an agent draw a system's data (ERD), behaviours (state machines), usage scenarios (sequences) and the system that joins them, check them against each other, run the machines, and write a RISE specification from them. A decision model is proposed as the fourth kind of drawing (Spec 85). The state machine framework it began as is still domain-agnostic: trading workflows, order processing, UI flows, game logic, creative process stages, or any stateful system.

## Origin

Extracted from the **Caishen** legacy C# platform's `StateForge.StateMachine` library and `SMCG` code generator. The RISE framework was used to create specifications (Specs 60-63 in `caishen/rispecs/StateMachineries/`) that guided the Python and TypeScript reimplementation. SMCraft now has its own RISE specs (70-74) in `smcraft/rispecs/`.

## RISE Specifications

| Spec | File | Covers |
|------|------|--------|
| 70 | `rispecs/70-smdf-format.spec.md` | SMDF schema, validation V001-V014, JSON/XML |
| 71 | `rispecs/71-runtime-engine.spec.md` | State, Context, ContextAsync, TransitionHelper, observers |
| 72 | `rispecs/72-code-generator.spec.md` | Python + TS targets, CLI, codegen unification |
| 73 | `rispecs/73-mcp-server.spec.md` | the MCP tool surface (65 tools in 0.4.1), design session protocol |
| 74 | `rispecs/74-web-designer.spec.md` | Components, store, canvas, MMOT drill-down vision |
| 80 | `rispecs/80-erdf-format.spec.md` | ERDF — the data beside the machines, E001–E005, L001–L004 |
| 81 | `rispecs/81-sqdf-format.spec.md` | SQDF — usage scenarios as sequences, S001–S006 |
| 82 | `rispecs/82-sysdf-system.spec.md` | SYSDF — the drawings as one system: checks, the scenario replay, reconcile (propose / auto) |
| 83 | `rispecs/83-stage-and-marks.spec.md` | The stage and the marks — tours an agent plays on the canvas, marks a person leaves on any drawing |
| 84 | `rispecs/84-talking-on-the-canvas.spec.md` | Talking on the canvas — a take recorded about a drawing, Mia's reply heard while the canvas walks it (the episode companion's phone page, reused) |
| 85 | `rispecs/85-dmdf-decision-model.spec.md` (branch `rispec/85-dmdf-decision-model`) | DMDF — the decision model, proposed on jgwill/smcraft#33, not merged |

## Relationships

### In the Miadi Factory
- **jgwill/Miadi** — the Factory. Chronicle episodes keep their drawings under `<episode>/diagrams/`. The loom is where the Factory's agent work is drawn and where a person and the agent that made it review the same drawing.
- **jgwill/medicine-wheel** — the Factory consumes the `@medicine-wheel/*` suite. `@medicine-wheel/developer-repository-mapping` reads this repository's `.miadi/capabilities.jsonl`, and in format version 4 follows a capability's `systems` (`.sysdf.json` at a pinned commit) to its drawings and onto the wheel.
- **jgwill/miadi-orchestration-kit** — the plugin `claude/miadi-stateloom/` carries this repository's design skills (copied by `scripts/sync-kit-plugin.mjs`) and the MCP server to Claude Code sessions. The operator desk's `repository-capabilities` skill teaches how any repository states what it provides.
- **jgwill/llms-txt** — the RISE framework. Since 2.3.0 a specification is written with its drawings, and those drawings are made here. RISE 3.0 (jgwill/llms-txt#48) binds the two; the loom's part is jgwill/smcraft#35 and jgwill/smcraft#32. It pulls this repository's `llms.txt` as `llms-stateloom-suite.md`.

### Upstream (Feeds From)
- **caishen** — Original C# source for the StateForge runtime patterns and SMCG code generation approach
- **caishen/rispecs/StateMachineries/** — RISE specifications (60-63) that define the framework contracts

### Downstream (Feeds Into)
- **jgt-code** — Terminal trading agent can import `smcraft` for TypeScript state machine runtime
- **jgt-data-server** — Could use state machines for campaign manager coordination (SDS)
- **jgt-strategy-api** — The 13-state FDB Breakout Strategy FSM was designed using smcraft patterns (CREATED → WAITING_BREAKOUT → ... → COMPLETED). The FSM in `src/fsm.py` follows smcraft's hierarchical state architecture.
- **jgtutils** — Previously hosted the Python code; now imports `smcraft` as a dependency
- **mia-code-server** — Creative process stages (Germination → Assimilation → Completion) as hierarchical state machines. smcraft provides the structural engine for mia-code-server's creative lifecycle management. See `mia-code-server/rispecs/smcraft-integration/` for integration specs.
- **Any application** — SMCraft is domain-agnostic; install and use anywhere

### Siblings
- **jgtml** — Both are tooling packages; jgtml for ML pipelines, smcraft for state machines
- **jgtapy** — Both are library packages; jgtapy for indicators, smcraft for state machines
- **jgwill/miadi-orchestration-kit** — its `mia-episode-companion` (`phone-capture`, `mia-listen`) is the conversation the designer's Talk dock records into and plays from (Spec 84); its `miadi-stateloom` plugin carries the stage skill to the sessions that present

### Conceptual Bridges

#### Structural Tension ↔ State Transitions
The RISE framework's Structural Tension Charts (STC) are, at their core, state machines. A desired outcome defines the target state, current reality is the initial state, and action steps are events that trigger transitions toward resolution. This is not metaphor — it is structural isomorphism:

| STC Concept | State Machine Equivalent |
|-------------|--------------------------|
| Desired Outcome | Target/Final State |
| Current Reality | Initial State |
| Action Step Completion | Transition Event |
| Structural Tension | Disequilibrium energy driving state toward resolution |
| Resolution | Reaching the final state |

This structural equivalence is documented in `llms/llms-stc-state-machine.md` as an **LLM comprehension layer** — it encodes the creative process as event-driven architecture for LLM reasoning. smcraft is one potential runtime consumer of this framing, not its origin or sole purpose.

#### Creative Process ↔ State Machine
mia-code-server's creative process (Germination → Assimilation → Completion) maps directly to a composite state machine. Each phase is a composite state containing sub-states (e.g., Germination has TaskDefinition, SpecGeneration, PDEDecomposition). The `creative-process.smdf.json` example demonstrates this mapping.

## Medicine Wheel Alignment

SMCraft operates primarily in **WEST** (validation, structure, reflection) — it provides the architectural scaffolding that state machines need before they can execute. In trading context:
- **EAST**: Designer detects workflow patterns
- **SOUTH**: Parser analyzes and validates definitions
- **WEST**: Code generator transforms to executable form
- **NORTH**: Runtime executes the state machine

## Bundle Role

SMCraft began as the **Architect's Toolkit**, and it still does not trade, analyze, or decide. It provides the structural framework that other systems use to organize their state transitions with correctness guarantees. Its growing role is as the structural engine for both trading workflows (jgt-strategy-api FSMs) and creative workflows (mia-code-server lifecycle stages).
