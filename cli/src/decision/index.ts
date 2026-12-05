/**
 * `@miadi/stateloom-cli/decision` — the runner of a decision model (Spec 85),
 * without the command shell.
 *
 * `smcx decide` and the MCP server's `run_decision` both run a decision through
 * what is here, so a run made from a terminal and one made by an agent write
 * the same line. Nothing here reads argv or writes to stdout.
 */
export { decide, parseValues, pathBeside, readLedgerLines, replayRecorded, resolveLedgerPath } from "./decide.js";
export type { DecideOptions, DecideResult, DryRequest, ReplayOptions, ReplayReport } from "./decide.js";
export { ENGINE_PROVIDERS, engineTransport, fileTransport, resolveEngine } from "./transports.js";
export type { EngineTransportOptions, ResolvedEngine } from "./transports.js";
