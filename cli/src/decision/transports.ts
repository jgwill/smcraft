/**
 * The transports of the runner (Spec 85): what `runDecision` hands each request to.
 *
 * - `fileTransport` answers from a file. Nothing leaves the host. It is how a
 *   model is tried before any engine is paid, and how the runner is tested.
 * - `engineTransport` sends the request to the decision engine: one POST per
 *   request, to the service that issued the key, and to no other. The key is
 *   read from the environment variable the document's binding names. It is
 *   never written, printed or put in an error.
 *
 * The engine's address, headers and failures are those of the Factory's
 * decider (`examples/decision-gate/lane-check/lib/decider.mjs`). A request is
 * sent once: a timeout or a lost connection leaves the outcome uncertain, and
 * the call may already have been charged, so it is reported and never resent.
 */
import { readFileSync } from "node:fs";
import type { DecisionTransport, DmdBinding, EngineResponse } from "@miadi/stateloom-protocol";

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** An error that says nothing left the host. */
const unsent = (text: string): Error => Object.assign(new Error(text), { sent: false });

// ── From a file ──────────────────────────────────────────────────────────────

/**
 * A transport that answers from a JSON file, in one of two forms:
 *
 * - `{ "answers": { "<question>": … }, "model"?, "run_id"? }`: the same answers
 *   for every request, each taking its own questions. A response an engine
 *   gave, kept as it was received, has this form.
 * - `{ "groups": { "<request>": { "answers": …, "model"?, "run_id"?, "error"? } } }`:
 *   one entry per request. An `error` makes that request fail with its text.
 *
 * The file is read once, here, so a file that cannot be read stops the run
 * before it starts.
 */
export function fileTransport(path: string): DecisionTransport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`the answers file cannot be read: ${path} (${message(e)})`);
  }
  if (!isObject(parsed) || (!isObject(parsed.answers) && !isObject(parsed.groups))) {
    throw new Error(`the answers file ${path} holds neither \`answers\` nor \`groups\``);
  }
  const file = parsed;
  const responseOf = (entry: Record<string, unknown>): EngineResponse => ({
    answers: isObject(entry.answers) ? entry.answers : {},
    model: typeof entry.model === "string" ? entry.model : "a file",
    run_id: typeof entry.run_id === "string" ? entry.run_id : null,
    sent: false,
  });
  return (_request, context) => {
    if (!isObject(file.groups)) return responseOf(file);
    const entry = Object.hasOwn(file.groups, context.group) ? file.groups[context.group] : undefined;
    if (!isObject(entry)) throw unsent(`the answers file ${path} holds no answers for the request \`${context.group}\``);
    if (typeof entry.error === "string") throw unsent(entry.error);
    return responseOf(entry);
  };
}

// ── To the engine ────────────────────────────────────────────────────────────

/**
 * The services the runner knows, each with the name of the variable that holds
 * its key. A key belongs to the service that issued it and is only ever sent
 * to that service's address. There is no fallback from one to the other.
 */
export const ENGINE_PROVIDERS = [
  { name: "jev-ai.pro", key: "JEV_AI_API_KEY", baseEnv: "JEV_AI_BASE_URL", base: "https://jev-ai.pro/api" },
  { name: "typesafe.ai", key: "TYPESAFE_API_KEY", baseEnv: "TYPESAFE_BASE_URL", base: "https://api.typesafe.ai" },
] as const;

/** What each refusal of the engine means (https://jev-ai.pro/docs#errors, as the Factory's decider holds them). */
const FAILURES: Record<number, string> = {
  401: "the key is missing, invalid or revoked, or it was sent to the wrong service",
  402: "insufficient balance, or spending is paused",
  404: "wrong path: check the base URL keeps /api and does not repeat /v1",
  409: "a saved judge changed revision",
  422: "the request body, state, model or questions are invalid; do not resend it unchanged",
  429: "rate or capacity limit",
  502: "model or upstream unavailable",
  503: "model or upstream unavailable",
  504: "upstream timeout: the outcome is uncertain",
};

type Env = Record<string, string | undefined>;

export interface ResolvedEngine {
  name: string;
  keyName: string;
  apiKey: string;
  url: string;
}

/**
 * The service to ask and the key for it, from the environment alone. The
 * document's `binding.credentials` names the variable; without it, the first
 * known variable that is set. The answer is the engine, or why there is none.
 */
export function resolveEngine(binding: Pick<DmdBinding, "credentials"> | undefined, env: Env = process.env): ResolvedEngine | { error: string } {
  const named = typeof binding?.credentials === "string" && binding.credentials ? binding.credentials : null;
  const known = ENGINE_PROVIDERS.map((p) => p.key).join(" and ");
  if (named && !ENGINE_PROVIDERS.some((p) => p.key === named)) {
    return { error: `the document's binding names ${named}, and the runner knows no engine for it (it knows ${known}).` };
  }
  const provider = named ? ENGINE_PROVIDERS.find((p) => p.key === named) : ENGINE_PROVIDERS.find((p) => env[p.key]);
  const apiKey = provider ? env[provider.key] : undefined;
  if (!provider || !apiKey) return { error: `no ${named ?? ENGINE_PROVIDERS.map((p) => p.key).join(" or ")} in the environment: the engine cannot be asked.` };
  const base = (env[provider.baseEnv] || provider.base).replace(/\/+$/, "");
  return { name: provider.name, keyName: provider.key, apiKey, url: `${base}/v1/systemone` };
}

async function errorText(response: Response): Promise<string> {
  const raw = await response.text().catch(() => "");
  try {
    const body = JSON.parse(raw) as { error?: { message?: unknown }; detail?: { message?: unknown } };
    const said = body?.error?.message ?? body?.detail?.message;
    return typeof said === "string" ? said : raw.slice(0, 300);
  } catch {
    return raw.slice(0, 300);
  }
}

export interface EngineTransportOptions {
  env?: Env;
  /** The `fetch` to send with. A test hands one that answers from a file. */
  fetchImpl?: typeof fetch;
}

/** The transport that asks the decision engine. Each request is one POST, sent once. */
export function engineTransport(binding: DmdBinding | undefined, opts: EngineTransportOptions = {}): DecisionTransport {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const timeout = typeof binding?.timeout_ms === "number" && binding.timeout_ms > 0 ? binding.timeout_ms : 60_000;
  return async (request) => {
    const engine = resolveEngine(binding, env);
    if ("error" in engine) throw unsent(engine.error);
    let response: Response;
    try {
      response = await fetchImpl(engine.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${engine.apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (e) {
      throw new Error(`no answer from ${engine.url} (${message(e)}); the outcome is uncertain, so the request was not sent again`);
    }
    const runId = response.headers.get("x-jev-run-id");
    if (!response.ok) {
      const meaning = FAILURES[response.status];
      throw new Error(`${response.status} from ${engine.url}: ${await errorText(response)}${meaning ? ` (${meaning})` : ""}${runId ? ` [run ${runId}]` : ""}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (e) {
      throw new Error(`${engine.url} answered ${response.status} with a body that is not JSON (${message(e)})`);
    }
    const b = isObject(body) ? body : {};
    const billing = isObject(b.billing) ? b.billing : {};
    const paid = Number(response.headers.get("x-jev-paid-input-tokens-used") ?? billing.paid_input_tokens_used);
    return {
      answers: isObject(b.answers) ? b.answers : null,
      model: typeof b.model === "string" ? b.model : null,
      run_id: runId ?? (typeof billing.run_id === "string" ? billing.run_id : null),
      ...(Number.isFinite(paid) ? { paid_input_tokens: paid } : {}),
      sent: true,
    };
  };
}
