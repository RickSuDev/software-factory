// The model gateway (issue #33). A cell holds only a stand-in token for its own run. The gateway checks it,
// swaps in the owner's Claude token, and forwards everything else unchanged, so a steered agent can't leak the
// owner's token. Built-in modules only, because the @local scenarios run it from a mounted src/ in the cell image.
import { createServer, request as httpRequest, type ClientRequest, type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { pipeline } from "node:stream";
import { realClock } from "../clock.ts";
import { seconds, SLOW_REQUEST_MS, watch, type Slow, type Watch } from "./slow-work.ts";

// Claude Code sends CLAUDE_CODE_OAUTH_TOKEN as "Authorization: Bearer <token>", and the prefix marks it as a
// subscription token, so the cell's own anthropic-beta carries the OAuth capability the upstream needs.
const prefix = "sk-ant-oat01-";

// The only upstream paths a cell may reach with the owner's token: what issue #33's spike saw the agent use, plus
// token counting. Anything else, such as the OAuth account endpoints on the same host, gets 404. The target is
// always the configured upstream's origin, so a request target naming another host can't redirect the token.
const allowedPaths = new Set(["/v1/messages", "/v1/messages/count_tokens", "/api/hello"]);
// The paths whose bodies the gateway reads and checks before anything goes upstream (plan Task 12, "Request check").
const checkedPaths = new Set(["/v1/messages", "/v1/messages/count_tokens"]);
const MAX_BODY = 32 * 1024 * 1024;

export type WebTool = "WebSearch" | "WebFetch";
/** What a verified run may use: the web tools its pinned repo config allows. */
export type Grant = {
  webTools: WebTool[];
  /** The run the stand-in credential belongs to, which the gateway's slow line names (PBI 154). */
  runId?: string;
};

/** Thrown by `verify` when it can't decide right now, such as a failed config read. The cell gets 503, not 401. */
export class GatewayUnavailable extends Error {
  override name = "GatewayUnavailable";
}

/**
 * An Anthropic API key that pays for messages before the owner's subscription does, so the API credit a Claude plan
 * includes each month, which doesn't roll over, is spent first. The two are separate organizations, and an Agent SDK
 * conversation that moves between them can get a 403
 * (https://platform.claude.com/docs/en/build-with-claude/preserved-thinking#another-organization-403), so each session
 * stays on the account its first message went out on.
 */
export type ApiKeyFirst = {
  /** The key when it pays for this session, or null when the subscription does. A session's first message decides. */
  forSession(session: string): string | null;
  /** The subscription pays for this session from now on. */
  handOver(session: string): void;
  /** Starts no session on the key for an hour. Without a subscription there's nothing else to start one on, so it only says why. */
  rest(why: string): void;
  /** Logs which account pays for a session, once Anthropic has accepted a message of it, and again when that changes (#1585). */
  paid(session: string, by: "key" | "subscription", runId?: string): void;
};

// Credit comes back on a billing date the gateway doesn't know, and a refused request costs nothing, so a new session
// tries the key again each hour.
const REST_MS = 3_600_000;
// Far more sessions than run at once.
const SESSIONS = 1000;
const SESSION_ID = /^[\w-]{1,64}$/;
// The shape of Claude Code's own ids, and the only one a log line quotes. A cell writes the id, and SESSION_ID also fits
// the secret part of its run token.
const QUOTABLE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** With `alone`, there's no subscription, so the key pays for every session. */
export function apiKeyFirst(key: string, slow: Slow = {}, alone = false): ApiKeyFirst {
  const now = () => (slow.clock ?? realClock).now().getTime();
  const log = slow.log ?? ((line: string) => console.warn(line));
  let restsUntil = -Infinity;
  // A cell names its own sessions, so only the last SESSIONS used are kept, and one cell can't fill the memory all share.
  const onKey = new Map<string, boolean>();
  const said = new Map<string, string>();
  const remember = <V>(kept: Map<string, V>, name: string, value: V): V => {
    kept.delete(name);
    kept.set(name, value);
    if (kept.size > SESSIONS) kept.delete(kept.keys().next().value!);
    return value;
  };
  const keep = (session: string, pays: boolean) => remember(onKey, session, pays);
  return {
    forSession(session) {
      if (alone) return key;
      if (!SESSION_ID.test(session)) return null;
      return keep(session, onKey.get(session) ?? now() >= restsUntil) ? key : null;
    },
    handOver: (session) => void keep(session, false),
    rest(why) {
      // Requests in flight together all come back refused, and only the first of them has news.
      if (now() < restsUntil) return;
      restsUntil = now() + REST_MS;
      log(alone
        ? `The API key can't pay: ${why}. No subscription token is set, so nothing else can.`
        : `The model gateway starts sessions on the subscription until ${new Date(restsUntil).toISOString()}, because the API key can't pay: ${why}.`);
    },
    paid(session, by, runId = "unknown") {
      const named = QUOTABLE_ID.test(session);
      // The run is part of the name, since a cell picks its own session ids.
      const name = `${runId} ${named ? session : by}`;
      const before = said.get(name);
      remember(said, name, by);
      if (before === by) return;
      const account = by === "key" ? "the API key" : "the subscription";
      if (!named) log(`The model gateway: ${account} pays for messages of run ${runId} that name no session it can quote.`);
      else if (before) log(`The model gateway: session ${session} of run ${runId} moved to ${account}.`);
      else log(`The model gateway: ${account} pays for session ${session} of run ${runId}.`);
    },
  };
}

/**
 * Why the API key can't pay for a request, from the answer it got. Null when the answer isn't about paying, such as a
 * malformed request, an overloaded API or a per-minute rate limit, which the Agent SDK waits out and tries again itself.
 */
function keyRefusal(status: number, body: string): string | null {
  if (status === 401 || status === 403) return `Anthropic refused it with ${status}`;
  if (status === 402) return "its organization has a billing problem";
  // https://platform.claude.com/docs/en/api/rate-limits#reaching-your-spend-cap
  if (status === 429) return body.includes("enforced_spend_limit_reached") ? "its organization reached its monthly spend cap" : null;
  if (status !== 400) return null;
  let message: unknown;
  try {
    message = (JSON.parse(body) as { error?: { message?: unknown } } | null)?.error?.message;
  } catch {
    return null;
  }
  if (typeof message !== "string") return null;
  if (message.startsWith("Your credit balance is too low")) return "its organization has no credit left";
  if (/^You have reached your specified (workspace )?API usage limits/.test(message)) return "it reached the spend limit set in the Console";
  return null;
}

/** Whether a message request is a conversation's first, with no reply in it yet. */
const isFirst = (body: unknown) => {
  const messages = (body as { messages?: unknown } | null)?.messages;
  return !Array.isArray(messages) || !messages.some((m) => (m as { role?: unknown } | null)?.role === "assistant");
};

// The beta that marks a subscription token. The cell sends it, and it doesn't belong on a request an API key pays for.
const withoutOauthBeta = (beta: string) => beta.split(",").map((b) => b.trim()).filter((b) => b && !b.startsWith("oauth-")).join(",");

export type GatewayConfig = {
  upstream: string;
  /** The subscription's token, or null when the factory has none and `apiKey`, made with `alone`, pays for everything. */
  ownerToken: () => string | null;
  /** Pays for the sessions it takes. The subscription pays for the others, and for every request that isn't a message. */
  apiKey?: ApiKeyFirst;
  /** The run's grant for a stand-in credential, or null to refuse it. */
  verify: (credential: string) => Grant | null | Promise<Grant | null>;
  /**
   * Where the gateway's slow line goes and the clock that times it (PBI 154). A request whose upstream hasn't sent
   * its response headers SLOW_REQUEST_MS after the gateway forwarded it logs one line, in the format
   * src/control/slow-work.ts documents. Without it the line goes to console.warn on the real clock.
   */
  slow?: Slow;
};

/** The model variables for a cell's environment: the gateway's URL and a stand-in token for the run, never the owner's. */
export function cellModelEnv(cfg: { gatewayUrl: string; credential: string }): Record<string, string> {
  return { ANTHROPIC_BASE_URL: cfg.gatewayUrl, CLAUDE_CODE_OAUTH_TOKEN: `${prefix}${cfg.credential}` };
}

async function allowed(cfg: GatewayConfig, auth: string | undefined): Promise<Grant | null | "unavailable"> {
  if (!auth?.startsWith(`Bearer ${prefix}`)) return null;
  try {
    return await cfg.verify(auth.slice(`Bearer ${prefix}`.length));
  } catch (e) {
    return e instanceof GatewayUnavailable ? "unavailable" : null;
  }
}

// A `source` of any other type makes Anthropic's servers fetch a URL, which would get past the cell's egress allowlist.
const inlineSources = new Set(["base64", "text", "content"]);

function foreignSource(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(foreignSource);
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  const source = o.source;
  if (source && typeof source === "object" && !Array.isArray(source) && !inlineSources.has((source as { type?: unknown }).type as string)) return true;
  // A tool_use block's input and any tools list are never read as content, and their JSON schemas may name a `source`.
  return Object.entries(o).some(([k, child]) => !(k === "input" && o.type === "tool_use") && k !== "tools" && foreignSource(child));
}

/**
 * Why a /v1/messages body may not go upstream, or null when it may. Only custom tools pass, plus server web search
 * when the run's config allows WebSearch. Web fetch, code execution, MCP servers and URL sources all make Anthropic's
 * servers reach out on the cell's behalf, so they're refused whatever the config says.
 */
export function refusal(body: unknown, webTools: WebTool[]): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "the body isn't a JSON object";
  const b = body as Record<string, unknown>;
  if ("mcp_servers" in b) return "mcp_servers isn't allowed";
  if (b.tools !== undefined) {
    if (!Array.isArray(b.tools)) return "tools isn't a list";
    for (const tool of b.tools) {
      const type = (tool as { type?: unknown } | null)?.type;
      if (type === undefined || type === "custom") continue;
      if (typeof type === "string" && type.startsWith("web_search_") && webTools.includes("WebSearch")) continue;
      return `the tool type ${String(type)} isn't allowed`;
    }
  }
  if (foreignSource(b.messages) || foreignSource(b.system)) return "a source that isn't inline isn't allowed";
  return null;
}

/** Reads the request body, or returns null once it passes `limit`, draining the rest so the 413 still reaches the cell. */
async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= limit) chunks.push(chunk as Buffer);
  }
  return size > limit ? null : Buffer.concat(chunks);
}

/** The upstream URL for a request path, or null when the path isn't one a cell may reach. Never trusts a host in the path. */
function targetFor(upstream: string, path: string): URL | null {
  const q = path.indexOf("?");
  const pathname = q === -1 ? path : path.slice(0, q);
  if (!allowedPaths.has(pathname)) return null;
  const target = new URL(upstream);
  target.pathname = pathname;
  target.search = q === -1 ? "" : path.slice(q);
  return target;
}

function refuse(req: IncomingMessage, res: ServerResponse, status: number): void {
  req.resume();
  if (!res.headersSent) res.writeHead(status);
  res.end();
}

/**
 * Forwards one model request. A stand-in the run check rejects gets 401, a check that can't run gets 503, and a
 * path outside the allowlist gets 404; none reaches the upstream. A /v1/messages body is read whole, up to 32 MiB
 * (413 above), and one that `refusal` names, or that isn't identity-encoded JSON, gets 400. What goes upstream is
 * the checked object re-serialised, so a parser that reads the original bytes differently never sees them.
 * Otherwise the owner's token replaces Authorization, any x-api-key is dropped, and every other header,
 * anthropic-beta included, goes through unchanged, as the gateway protocol requires
 * (https://code.claude.com/docs/en/llm-gateway-protocol.md). `path` lets Task 12 mount it under a prefix.
 * With `cfg.apiKey`, a session's messages go out on that key, less the subscription's beta. When the key can't pay, the
 * same request goes out again on the owner's token, and the session stays there. If the subscription won't take over a
 * conversation the key began, the cell gets the key's own answer, and that call fails. The next one is a new session.
 * With no owner's token, every request goes out on the key, and the cell gets the key's own answer.
 * It never throws: a malformed request gets 400, so one cell can't crash the process that hosts it.
 */
export async function handleModelRequest(cfg: GatewayConfig, req: IncomingMessage, res: ServerResponse, path = req.url ?? "/"): Promise<void> {
  let w: Watch | undefined;
  try {
    const grant = await allowed(cfg, req.headers.authorization);
    if (grant === "unavailable") return refuse(req, res, 503);
    if (!grant) return refuse(req, res, 401);
    const target = targetFor(cfg.upstream, path);
    if (!target) return refuse(req, res, 404);
    const headers = { ...req.headers };
    delete headers.host;
    delete headers.connection;
    delete headers["x-api-key"];
    let body: Buffer | null = null;
    let first = false;
    if (checkedPaths.has(target.pathname)) {
      const encoding = req.headers["content-encoding"];
      if (encoding !== undefined && encoding !== "identity") return refuse(req, res, 400);
      const raw = await readBody(req, MAX_BODY);
      if (!raw) return refuse(req, res, 413);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString("utf8"));
      } catch {
        return refuse(req, res, 400);
      }
      if (refusal(parsed, grant.webTools)) return refuse(req, res, 400);
      body = Buffer.from(JSON.stringify(parsed));
      first = isFirst(parsed);
      delete headers["transfer-encoding"];
      delete headers["content-encoding"];
      headers["content-length"] = String(body.length);
    }
    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    // A request whose upstream hasn't sent its headers 60 seconds after the forward warns once (PBI 154). Headers,
    // an upstream error or the cell disconnecting all end the watch, so a long stream that started in time is quiet.
    const name = `${req.method} ${target.pathname}`;
    const run = grant.runId ? ` for run ${grant.runId}` : "";
    let up: ClientRequest | undefined;
    const lost = () => {
      w?.end();
      // After the headers went out, a clean end would make a cut-off stream look complete, so it's destroyed.
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    };
    const session = String(req.headers["x-claude-code-session-id"] ?? "");
    const isMessage = target.pathname === "/v1/messages";
    // `refused` is the answer the key got, when this is the same request again on the subscription.
    const forward = (key: string | null, refused?: { status: number; headers: IncomingHttpHeaders; answer: Buffer }) => {
      const sent: OutgoingHttpHeaders = { ...headers, authorization: `Bearer ${key ?? cfg.ownerToken()}` };
      if (key) {
        // Uncompressed, so a refusal can be read.
        sent["accept-encoding"] = "identity";
        const beta = withoutOauthBeta(String(headers["anthropic-beta"] ?? ""));
        if (beta) sent["anthropic-beta"] = beta;
        else delete sent["anthropic-beta"];
      }
      w = watch(SLOW_REQUEST_MS, null, (ms) => `slow: the model gateway request ${name}${run} has had no upstream answer for ${seconds(ms)}`, cfg.slow);
      up = send(target, { method: req.method, headers: sent }, (upRes) => {
        w?.end();
        if (key && (upRes.statusCode ?? 502) >= 400) return void keyFailed(upRes);
        if (refused && !first && upRes.statusCode === 403) {
          upRes.resume();
          return void res.writeHead(refused.status, refused.headers).end(refused.answer);
        }
        if (refused) cfg.apiKey?.handOver(session);
        if (isMessage && (upRes.statusCode ?? 502) < 400) cfg.apiKey?.paid(session, key ? "key" : "subscription", grant.runId);
        res.writeHead(upRes.statusCode ?? 502, upRes.headers);
        // pipeline, not pipe: an upstream reset mid-stream errors upRes, not `up`, and pipeline then destroys res, so
        // a cut-off stream never ends cleanly for the cell.
        pipeline(upRes, res, () => {});
      });
      up.on("error", lost);
      if (body) up.end(body);
      else req.pipe(up);
    };
    // Reads an error the API key got, then sends the request again on the subscription or passes the error on.
    const keyFailed = async (upRes: IncomingMessage) => {
      const status = upRes.statusCode ?? 502;
      const chunks: Buffer[] = [];
      try {
        for await (const chunk of upRes) chunks.push(chunk as Buffer);
      } catch {
        return lost();
      }
      const answer = Buffer.concat(chunks);
      const why = keyRefusal(status, answer.toString("utf8"));
      // A 403 for a conversation under way may only mean the subscription began it, before the cell API restarted.
      if (why && (first || status !== 403)) cfg.apiKey?.rest(why);
      if (res.destroyed) return;
      if (!why || cfg.ownerToken() === null) return void res.writeHead(status, upRes.headers).end(answer);
      try {
        forward(null, { status, headers: upRes.headers, answer });
      } catch {
        w?.end();
        refuse(req, res, 400);
      }
    };
    // A cell that disconnects, or is stopped, cancels its upstream call instead of leaving it running on the
    // owner's subscription.
    res.on("close", () => {
      w?.end();
      if (!res.writableFinished) up?.destroy();
    });
    forward(isMessage || cfg.ownerToken() === null ? cfg.apiKey?.forSession(session) ?? null : null);
  } catch {
    // http.request throws synchronously on a header it can't send (an owner token ending in a newline, say). That
    // request never reached the upstream and is answered here, so its watch ends rather than blaming the upstream.
    w?.end();
    refuse(req, res, 400);
  }
}

/** A standalone gateway. It listens on 127.0.0.1 unless given a host, so a test never opens a port beyond the machine. */
export function startModelGateway(cfg: GatewayConfig & { port: number; host?: string }): Promise<Server> {
  const server = createServer((req, res) => void handleModelRequest(cfg, req, res));
  return new Promise((resolve) => server.listen(cfg.port, cfg.host ?? "127.0.0.1", () => resolve(server)));
}
