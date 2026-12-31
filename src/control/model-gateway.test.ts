import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { fakeClock, type FakeClock } from "../clock.ts";
import { apiKeyFirst, cellModelEnv, GatewayUnavailable, handleModelRequest, startModelGateway, type WebTool } from "./model-gateway.ts";

const port = (s: Server) => (s.address() as AddressInfo).port;
const listen = (s: Server) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
const close = (s: Server) => new Promise((r) => s.close(r));

/** Sends a raw request target, which fetch would normalise, and resolves with the status or the error code. */
function raw(gatewayPort: number, path: string, auth = "Bearer sk-ant-oat01-ok"): Promise<number | string> {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port: gatewayPort, method: "POST", path, headers: { authorization: auth } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? "error"));
    req.end("{}");
  });
}

describe("model gateway", () => {
  let upstream: Server;
  let attacker: Server;
  let gateway: Server;
  const seen: { url?: string; headers: IncomingHttpHeaders }[] = [];
  const stolen: string[] = [];

  before(async () => {
    upstream = createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      req.resume();
      // Two chunks, so the test proves the gateway streams instead of buffering one reply.
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n");
      setTimeout(() => res.end("data: two\n\n"), 50);
    });
    attacker = createServer((req, res) => {
      stolen.push(`${req.url} ${req.headers.authorization}`);
      res.end();
    });
    await listen(upstream);
    await listen(attacker);
    gateway = await startModelGateway({ port: 0, upstream: `http://127.0.0.1:${port(upstream)}`, ownerToken: () => "owner", verify: (c) => (c === "ok" ? { webTools: [] } : null) });
  });
  after(async () => {
    await close(gateway);
    await close(upstream);
    await close(attacker);
  });

  const call = (headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port(gateway)}/v1/messages?beta=true`, { method: "POST", headers, body: "{}" });

  test("swaps the token, drops x-api-key, keeps the path, query and other headers, and streams the reply", async () => {
    seen.length = 0;
    const r = await call({ authorization: "Bearer sk-ant-oat01-ok", "x-api-key": "leak", "anthropic-version": "2023-06-01" });
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "data: one\n\ndata: two\n\n");
    assert.equal(seen[0].url, "/v1/messages?beta=true");
    assert.equal(seen[0].headers.authorization, "Bearer owner");
    assert.equal(seen[0].headers["x-api-key"], undefined);
    assert.equal(seen[0].headers["anthropic-version"], "2023-06-01");
  });

  test("refuses a missing, unprefixed or rejected credential without calling the upstream", async () => {
    seen.length = 0;
    for (const auth of ["", "Bearer ok", "Bearer sk-ant-oat01-forged"]) {
      const r = await call(auth ? { authorization: auth } : {});
      assert.equal(r.status, 401, auth);
    }
    assert.equal(seen.length, 0);
  });

  test("a request target naming another host never sends the owner's token there", async () => {
    seen.length = 0;
    const evil = `127.0.0.1:${port(attacker)}`;
    for (const target of [`//${evil}/steal`, `http://${evil}/steal`, `//${evil}/v1/messages`]) {
      assert.equal(await raw(port(gateway), target), 404, target);
    }
    assert.deepEqual(stolen, []);
    assert.equal(seen.length, 0);
  });

  test("a path outside the allowlist, such as the OAuth account endpoints, gets 404 and never reaches the upstream", async () => {
    seen.length = 0;
    for (const path of ["/api/oauth/claude_cli/roles", "/api/oauth/claude_cli/create_api_key", "/v1/models", "/v1/messages/../x"]) {
      assert.equal(await raw(port(gateway), path), 404, path);
    }
    assert.equal(seen.length, 0);
  });

  test("a malformed request target is refused and leaves the gateway serving", async () => {
    assert.equal(await raw(port(gateway), "http://[x"), 404);
    const r = await call({ authorization: "Bearer sk-ant-oat01-ok" });
    assert.equal(r.status, 200);
    await r.text();
  });

  test("a verify that throws counts as a refusal", async () => {
    const g = await startModelGateway({ port: 0, upstream: `http://127.0.0.1:${port(upstream)}`, ownerToken: () => "owner", verify: () => { throw new Error("db down"); } });
    try {
      assert.equal(await raw(port(g), "/v1/messages"), 401);
    } finally {
      await close(g);
    }
  });

  test("a verify that can't decide answers 503, not 401", async () => {
    const g = await startModelGateway({ port: 0, upstream: `http://127.0.0.1:${port(upstream)}`, ownerToken: () => "owner", verify: () => { throw new GatewayUnavailable("config read failed"); } });
    try {
      assert.equal(await raw(port(g), "/v1/messages"), 503);
    } finally {
      await close(g);
    }
  });

  test("handleModelRequest forwards the path it's given, so Task 12 can mount it under a prefix", async () => {
    seen.length = 0;
    const host = createServer((req, res) => void handleModelRequest({ upstream: `http://127.0.0.1:${port(upstream)}`, ownerToken: () => "owner", verify: () => ({ webTools: [] }) }, req, res, (req.url ?? "/").replace(/^\/internal\/model/, "")));
    await listen(host);
    try {
      assert.equal(await raw(port(host), "/internal/model/v1/messages"), 200);
      assert.equal(seen[0].url, "/v1/messages");
      assert.equal(await raw(port(host), "/internal/model//127.0.0.1:1/steal"), 404);
    } finally {
      await close(host);
    }
  });

  test("an unreachable upstream gets 502", async () => {
    const dead = await startModelGateway({ port: 0, upstream: "http://127.0.0.1:1", ownerToken: () => "owner", verify: () => ({ webTools: [] }) });
    try {
      assert.equal(await raw(port(dead), "/v1/messages"), 502);
    } finally {
      await close(dead);
    }
  });

  test("a cell that disconnects cancels its upstream call", async () => {
    let upstreamClosed = false;
    const endless = createServer((req, res) => {
      req.resume();
      res.writeHead(200, { "content-type": "text/event-stream" });
      const timer = setInterval(() => res.write("data: more\n\n"), 20);
      res.on("close", () => {
        clearInterval(timer);
        upstreamClosed = true;
      });
    });
    await listen(endless);
    const g = await startModelGateway({ port: 0, upstream: `http://127.0.0.1:${port(endless)}`, ownerToken: () => "owner", verify: () => ({ webTools: [] }) });
    try {
      await new Promise<void>((resolve) => {
        const req = request({ host: "127.0.0.1", port: port(g), method: "POST", path: "/v1/messages", headers: { authorization: "Bearer sk-ant-oat01-x" } }, (res) => {
          res.once("data", () => {
            req.destroy();
            resolve();
          });
        });
        req.on("error", () => {});
        req.end("{}");
      });
      for (let i = 0; i < 50 && !upstreamClosed; i++) await new Promise((r) => setTimeout(r, 20));
      assert.ok(upstreamClosed, "the upstream call kept running after the cell disconnected");
    } finally {
      await close(g);
      endless.closeAllConnections();
      await close(endless);
    }
  });

  test("an upstream that dies mid-stream doesn't look like a complete reply", async () => {
    const dying = createServer((req, res) => {
      req.resume();
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: partial\n\n");
      setTimeout(() => res.socket?.destroy(), 30);
    });
    await listen(dying);
    const g = await startModelGateway({ port: 0, upstream: `http://127.0.0.1:${port(dying)}`, ownerToken: () => "owner", verify: () => ({ webTools: [] }) });
    try {
      const outcome = await new Promise<string>((resolve) => {
        const req = request({ host: "127.0.0.1", port: port(g), method: "POST", path: "/v1/messages", headers: { authorization: "Bearer sk-ant-oat01-x" } }, (res) => {
          res.on("data", () => {});
          res.on("end", () => resolve("clean end"));
          res.on("aborted", () => resolve("aborted"));
          res.on("error", () => resolve("aborted"));
        });
        req.on("error", () => resolve("aborted"));
        req.end("{}");
      });
      assert.equal(outcome, "aborted");
    } finally {
      await close(g);
      await close(dying);
    }
  });

  test("cellModelEnv gives a cell the gateway and a stand-in, never the owner's token", () => {
    assert.deepEqual(cellModelEnv({ gatewayUrl: "http://gw:1", credential: "run-1" }), {
      ANTHROPIC_BASE_URL: "http://gw:1",
      CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-run-1",
    });
  });
});

describe("model gateway request check", () => {
  let upstream: Server;
  const bodies: { body: string; headers: IncomingHttpHeaders }[] = [];
  let webTools: WebTool[] = [];
  let gateway: Server;

  before(async () => {
    upstream = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        bodies.push({ body, headers: req.headers });
        res.writeHead(200).end("{}");
      });
    });
    await listen(upstream);
    gateway = await startModelGateway({ port: 0, upstream: `http://127.0.0.1:${port(upstream)}`, ownerToken: () => "owner", verify: () => ({ webTools }) });
  });
  after(async () => {
    await close(gateway);
    await close(upstream);
  });

  /** Sends a body as given, so a test can send bytes JSON.stringify would never produce. A fresh connection each time, so a
   *  pooled keep-alive socket the server is closing can't reset a request under load. */
  function send(body: string | Buffer, headers: Record<string, string> = {}, chunked = false): Promise<number> {
    return new Promise((resolve, reject) => {
      const h: Record<string, string> = { authorization: "Bearer sk-ant-oat01-ok", "content-type": "application/json", ...headers };
      if (!chunked) h["content-length"] = String(Buffer.byteLength(body));
      const req = request({ host: "127.0.0.1", port: port(gateway), method: "POST", path: "/v1/messages", headers: h, agent: false }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", reject);
      if (chunked) {
        const text = String(body);
        req.write(text.slice(0, 5));
        req.end(text.slice(5));
      } else req.end(body);
    });
  }
  const ok = (o: unknown) => send(JSON.stringify(o));
  const custom = { name: "Bash", input_schema: { type: "object", properties: { source: { type: "string" } } } };
  const image = (source: unknown) => ({ role: "user", content: [{ type: "image", source }] });

  test("custom tools, base64 images and source-shaped tool schemas and inputs reach the upstream", async () => {
    bodies.length = 0;
    webTools = [];
    assert.equal(await ok({ tools: [custom, { ...custom, type: "custom" }], messages: [image({ type: "base64", media_type: "image/png", data: "AA==" })] }), 200);
    assert.equal(await ok({ messages: [{ role: "assistant", content: [{ type: "tool_use", id: "t", name: "AskUserQuestion", input: { metadata: { source: { type: "url" } } } }] }] }), 200);
    assert.equal(bodies.length, 2);
  });

  test("server tools, MCP servers, URL sources, bodies that aren't JSON and encoded bodies get 400 and reach nothing", async () => {
    bodies.length = 0;
    webTools = [];
    const refused: [string, number][] = [];
    for (const type of ["web_search_20250305", "web_fetch_20250910", "code_execution_20250522"]) refused.push([type, await ok({ tools: [{ type, name: "x" }] })]);
    refused.push(["mcp_servers", await ok({ mcp_servers: [] })]);
    refused.push(["url image", await ok({ messages: [image({ type: "url", url: "http://x" })] })]);
    refused.push(["url document in a tool_result", await ok({ messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "document", source: { type: "url", url: "http://x" } }] }] }] })]);
    refused.push(["url image in system", await ok({ system: [{ type: "image", source: { type: "url", url: "http://x" } }] })]);
    refused.push(["not JSON", await send("{not json")]);
    refused.push(["gzip", await send("{}", { "content-encoding": "gzip" })]);
    assert.deepEqual(refused.filter(([, s]) => s !== 400), []);
    assert.equal(bodies.length, 0);
  });

  test("a body with two tools keys goes upstream holding only the last one, as the gateway parsed it", async () => {
    bodies.length = 0;
    webTools = [];
    assert.equal(await send('{"tools":[{"type":"web_search_20250305","name":"w"}],"tools":[{"name":"Bash","input_schema":{}}]}'), 200);
    assert.deepEqual(JSON.parse(bodies[0].body), { tools: [{ name: "Bash", input_schema: {} }] });
  });

  test("with WebSearch and WebFetch allowed, web search passes and web fetch is still refused", async () => {
    webTools = ["WebSearch", "WebFetch"];
    assert.equal(await ok({ tools: [{ type: "web_search_20250305", name: "web_search" }] }), 200);
    assert.equal(await ok({ tools: [{ type: "web_fetch_20250910", name: "web_fetch" }] }), 400);
    webTools = [];
  });

  test("a chunked request goes upstream with a content-length and no transfer-encoding", async () => {
    bodies.length = 0;
    assert.equal(await send('{"messages":[]}', {}, true), 200);
    assert.equal(bodies[0].headers["transfer-encoding"], undefined);
    assert.equal(bodies[0].headers["content-length"], String(Buffer.byteLength('{"messages":[]}')));
  });

  test("a body over 32 MiB gets 413", async () => {
    bodies.length = 0;
    assert.equal(await send(Buffer.alloc(33 * 1024 * 1024, 0x20)), 413);
    assert.equal(bodies.length, 0);
  });
});

describe("model gateway slow line (PBI 154)", () => {
  /** A clock whose timers fire only when the test says so. */
  type Mode = "hang" | "answer" | "drop";
  async function withGateway(mode: Mode, fn: (ctx: { clock: FakeClock; lines: string[]; gatewayPort: number; forwarded: () => Promise<void> }) => Promise<void>, ownerToken = "owner") {
    let got = 0;
    const up = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        got++;
        if (mode === "answer") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write("data: one\n\n");
        } else if (mode === "drop") req.socket.destroy();
      });
    });
    await listen(up);
    const clock = fakeClock();
    const lines: string[] = [];
    const g = await startModelGateway({
      port: 0,
      upstream: `http://127.0.0.1:${port(up)}`,
      ownerToken: () => ownerToken,
      verify: (c) => (c === "ok" ? { webTools: [], runId: "11111111-2222-3333-4444-555555555555" } : null),
      slow: { clock, log: (l) => lines.push(l) },
    });
    const forwarded = async () => {
      for (let i = 0; i < 100 && got === 0; i++) await new Promise((r) => setTimeout(r, 10));
      assert.equal(got, 1, "the gateway never forwarded the request");
    };
    try {
      await fn({ clock, lines, gatewayPort: port(g), forwarded });
    } finally {
      g.closeAllConnections();
      up.closeAllConnections();
      await close(g);
      await close(up);
    }
  }

  /** The Authorization header a cell sends for a credential, built the way the cell's own env is. */
  const bearer = (credential: string) => `Bearer ${cellModelEnv({ gatewayUrl: "http://gateway.test", credential }).CLAUDE_CODE_OAUTH_TOKEN}`;

  function open(gatewayPort: number, path = "/v1/messages", auth = bearer("ok")) {
    const events: string[] = [];
    const req = request({ host: "127.0.0.1", port: gatewayPort, method: "POST", path, headers: { authorization: auth, "content-type": "application/json" } }, (res) => {
      events.push(`status ${res.statusCode}`);
      res.on("data", () => events.push("data"));
      res.on("error", () => {});
    });
    req.on("error", () => events.push("error"));
    req.end("{}");
    return { req, events };
  }

  const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

  test("a request with no upstream answer 60 seconds after it was forwarded logs one line naming its path and run", async () => {
    await withGateway("hang", async ({ clock, lines, gatewayPort, forwarded }) => {
      const { req } = open(gatewayPort, "/v1/messages?beta=true");
      await forwarded();
      await clock.advance(59_999);
      assert.deepEqual(lines, []);
      await clock.advance(1);
      assert.deepEqual(lines, ["slow: the model gateway request POST /v1/messages for run 11111111-2222-3333-4444-555555555555 has had no upstream answer for 60 seconds"]);
      await clock.advance(600_000);
      assert.equal(lines.length, 1);
      req.destroy();
    });
  });

  test("upstream headers before 60 seconds stop the warning, however long the stream runs", async () => {
    await withGateway("answer", async ({ clock, lines, gatewayPort, forwarded }) => {
      const { req, events } = open(gatewayPort);
      await forwarded();
      for (let i = 0; i < 100 && !events.includes("data"); i++) await tick(10);
      assert.equal(clock.pending(), 0);
      await clock.advance(300_000);
      assert.deepEqual(lines, []);
      req.destroy();
    });
  });

  test("an upstream error before 60 seconds stops the warning", async () => {
    await withGateway("drop", async ({ clock, lines, gatewayPort, forwarded }) => {
      const { events } = open(gatewayPort);
      await forwarded();
      for (let i = 0; i < 100 && events.length === 0; i++) await tick(10);
      assert.deepEqual(events, ["status 502"]);
      assert.equal(clock.pending(), 0);
      await clock.advance(300_000);
      assert.deepEqual(lines, []);
    });
  });

  test("a cell that disconnects before 60 seconds stops the warning", async () => {
    await withGateway("hang", async ({ clock, lines, gatewayPort, forwarded }) => {
      const { req } = open(gatewayPort);
      await forwarded();
      await clock.advance(20_000);
      req.destroy();
      for (let i = 0; i < 100 && clock.pending() > 0; i++) await tick(10);
      assert.equal(clock.pending(), 0);
      await clock.advance(300_000);
      assert.deepEqual(lines, []);
    });
  });

  test("a request http.request throws on, never forwarded, logs no slow line", async () => {
    // An owner token ending in a newline makes http.request throw ERR_INVALID_CHAR before anything reaches the upstream.
    await withGateway(
      "hang",
      async ({ clock, lines, gatewayPort }) => {
        const { events } = open(gatewayPort);
        for (let i = 0; i < 100 && events.length === 0; i++) await tick(10);
        assert.deepEqual(events, ["status 400"]);
        assert.equal(clock.pending(), 0);
        await clock.advance(300_000);
        assert.deepEqual(lines, []);
      },
      "owner\n",
    );
  });

  test("a refused request never starts a watch", async () => {
    await withGateway("hang", async ({ clock, lines, gatewayPort }) => {
      const { events } = open(gatewayPort, "/v1/messages", bearer("forged"));
      for (let i = 0; i < 100 && events.length === 0; i++) await tick(10);
      assert.deepEqual(events, ["status 401"]);
      assert.equal(clock.pending(), 0);
      assert.deepEqual(lines, []);
    });
  });
});

describe("model gateway with an API key", () => {
  type Reply = { status: number; body: unknown };
  type Seen = { auth: string; headers: IncomingHttpHeaders; body: string };
  const error = (status: number, type: string, message: string, details?: unknown): Reply => ({ status, body: { type: "error", error: { type, message, ...(details ? { details } : {}) } } });
  const noCredit = error(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.");
  const otherOrg = error(403, "permission_error", "This conversation is from another organization.");
  const byKey: Reply = { status: 200, body: { paidBy: "key" } };
  const bySubscription: Reply = { status: 200, body: { paidBy: "subscription" } };
  const HOUR = 3_600_000;
  const underWay = '{"messages":[{"role":"user","content":"a"},{"role":"assistant","content":"b"},{"role":"user","content":"c"}]}';

  /** `lines` are the ones about a key that can't pay, and `paid` the rest, about who pays for a session. */
  type Ctx = { clock: FakeClock; lines: string[]; paid: string[]; seen: Seen[]; answers: { key: Reply; subscription: Reply }; call: (session?: string, body?: string, path?: string) => Promise<{ status: number; body: unknown }> };
  /** A gateway holding the key `api-key`, in front of an upstream that answers each account as `answers` says. */
  async function withKey(fn: (ctx: Ctx) => Promise<void>, ownerToken: string | null = "owner") {
    const seen: Seen[] = [];
    const answers = { key: byKey, subscription: bySubscription };
    const up = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        const auth = String(req.headers.authorization).replace("Bearer ", "");
        seen.push({ auth, headers: req.headers, body });
        const r = auth === "api-key" ? answers.key : answers.subscription;
        res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
      });
    });
    await listen(up);
    const clock = fakeClock();
    const lines: string[] = [];
    const paid: string[] = [];
    const g = await startModelGateway({
      port: 0, upstream: `http://127.0.0.1:${port(up)}`, ownerToken: () => ownerToken, verify: () => ({ webTools: [], runId: "run-1" }),
      apiKey: apiKeyFirst("api-key", { clock, log: (l) => (l.includes("can't pay") ? lines : paid).push(l) }, ownerToken === null),
    });
    const call = async (session = "s1", body = '{"messages":[{"role":"user","content":"a"}]}', path = "/v1/messages") => {
      const r = await fetch(`http://127.0.0.1:${port(g)}${path}`, {
        method: "POST", body,
        headers: {
          authorization: "Bearer sk-ant-oat01-ok", "content-type": "application/json", "anthropic-beta": "claude-code-20250219,oauth-2025-04-20, context-management-2025-06-27",
          ...(session ? { "x-claude-code-session-id": session } : {}),
        },
      });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    };
    try {
      await fn({ clock, lines, paid, seen, answers, call });
    } finally {
      g.closeAllConnections();
      up.closeAllConnections();
      await close(g);
      await close(up);
    }
  }

  test("a session's messages go out on the key, without the subscription's beta, and everything else on the subscription", async () => {
    await withKey(async ({ seen, call, lines }) => {
      assert.deepEqual(await call(), byKey);
      assert.equal(seen[0].headers["anthropic-beta"], "claude-code-20250219,context-management-2025-06-27");
      assert.equal(seen[0].headers["x-api-key"], undefined);
      await call("s1", "{}", "/v1/messages/count_tokens");
      await call("s1", "{}", "/api/hello");
      await call("");
      assert.deepEqual(seen.map((s) => s.auth), ["api-key", "owner", "owner", "owner"]);
      assert.match(String(seen[1].headers["anthropic-beta"]), /oauth-2025-04-20/);
      assert.deepEqual(lines, []);
    });
  });

  for (const [name, reply] of [
    ["has no credit left", noCredit],
    ["reached the workspace's own spend limit", error(400, "invalid_request_error", "You have reached your specified workspace API usage limits. You will regain access on 2027-02-01 at 00:00 UTC.")],
    ["reached the organization's own spend limit", error(400, "invalid_request_error", "You have reached your specified API usage limits.")],
    ["reached the tier's spend cap", error(429, "rate_limit_error", "You have reached your API usage limits", { error_code: "enforced_spend_limit_reached" })],
    ["is billed out", error(402, "billing_error", "billing")],
    ["expired", error(401, "authentication_error", "invalid x-api-key")],
    ["isn't permitted", error(403, "permission_error", "no")],
  ] as [string, Reply][]) {
    test(`a key that ${name} hands the same request to the subscription, and new sessions try it again after an hour`, async () => {
      await withKey(async ({ clock, seen, lines, answers, call }) => {
        answers.key = reply;
        assert.deepEqual(await call("s1"), bySubscription);
        assert.equal(seen[1].body, seen[0].body);
        assert.match(String(seen[1].headers["anthropic-beta"]), /oauth-2025-04-20/);
        assert.equal(lines.length, 1);
        assert.ok(!lines[0].includes("api-key"), "the line never holds the key");

        answers.key = byKey;
        await clock.advance(HOUR - 1);
        assert.deepEqual(await call("s2"), bySubscription);
        await clock.advance(1);
        assert.deepEqual(await call("s3"), byKey);
        // The sessions the subscription took stay there.
        assert.deepEqual(await call("s1", underWay), bySubscription);
        assert.deepEqual(await call("s2", underWay), bySubscription);
      });
    });
  }

  test("a session that began on the key stays on it while the key rests", async () => {
    await withKey(async ({ answers, call }) => {
      await call("s1");
      answers.key = noCredit;
      assert.deepEqual(await call("s2"), bySubscription);
      answers.key = byKey;
      assert.deepEqual(await call("s1", underWay), byKey);
    });
  });

  test("when the credit runs out mid-conversation, the subscription takes over if Anthropic lets it", async () => {
    await withKey(async ({ answers, call }) => {
      await call("s1");
      answers.key = noCredit;
      assert.deepEqual(await call("s1", underWay), bySubscription);
    });
  });

  test("when Anthropic refuses the move, the cell gets the key's own answer, and the next session runs on the subscription", async () => {
    await withKey(async ({ answers, call, lines }) => {
      await call("s1");
      answers.key = noCredit;
      answers.subscription = otherOrg;
      assert.deepEqual(await call("s1", underWay), noCredit);
      answers.subscription = bySubscription;
      assert.deepEqual(await call("s2"), bySubscription);
      assert.equal(lines.length, 1);
    });
  });

  test("a 403 for a conversation under way moves that session alone, and the key stays in use", async () => {
    await withKey(async ({ answers, call, lines }) => {
      answers.key = otherOrg;
      assert.deepEqual(await call("s1", underWay), bySubscription);
      answers.key = byKey;
      assert.deepEqual(await call("s2"), byKey);
      assert.deepEqual(lines, []);
    });
  });

  test("keeps the last 1,000 sessions used, and never one whose id isn't a session's", async () => {
    const key = apiKeyFirst("api-key", { clock: fakeClock(), log: () => {} });
    assert.equal(key.forSession("x".repeat(65)), null);
    key.forSession("busy");
    key.forSession("idle");
    key.rest("it has no credit left");
    // From here a session it has forgotten starts on the subscription, and one it remembers stays on the key.
    for (let i = 0; i < 999; i++) {
      key.forSession(`s${i}`);
      assert.equal(key.forSession("busy"), "api-key");
    }
    assert.equal(key.forSession("idle"), null);
  });

  test("refusals that arrive moments apart log one line", async () => {
    const clock = fakeClock();
    const lines: string[] = [];
    const key = apiKeyFirst("api-key", { clock, log: (l) => lines.push(l) });
    for (let i = 0; i < 3; i++) {
      key.rest("it has no credit left");
      await clock.advance(5);
    }
    assert.equal(lines.length, 1);
  });

  test("any other error on the key reaches the cell as it came, a per-minute rate limit included, and the key stays in use", async () => {
    for (const reply of [error(400, "invalid_request_error", "messages: field required"), error(429, "rate_limit_error", "slow down"), error(529, "overloaded_error", "Overloaded")]) {
      await withKey(async ({ seen, lines, answers, call }) => {
        answers.key = reply;
        for (const session of ["s1", "s2"]) assert.deepEqual(await call(session), reply);
        assert.deepEqual(seen.map((s) => s.auth), ["api-key", "api-key"]);
        assert.deepEqual(lines, []);
      });
    }
  });

  test("logs once which account pays for each session, and once when a session moves (#1585)", async () => {
    await withKey(async ({ answers, call, paid }) => {
      const [first, second] = ["0c4b3d11-76e0-4e69-8efb-772aa94ea451", "0c4b3d11-76e0-4e69-8efb-772aa94ea452"];
      for (let i = 0; i < 11; i++) await call(first, i ? underWay : undefined);
      await call(first, "{}", "/v1/messages/count_tokens");
      assert.deepEqual(paid, [`The model gateway: the API key pays for session ${first} of run run-1.`]);
      answers.key = noCredit;
      await call(first, underWay);
      await call(first, underWay);
      await call(second);
      assert.deepEqual(paid.slice(1), [
        `The model gateway: session ${first} of run run-1 moved to the subscription.`,
        `The model gateway: the subscription pays for session ${second} of run run-1.`,
      ]);
    });
  });

  test("logs once per run and account for messages that name no session it can quote, and never the id (#1585)", async () => {
    await withKey(async ({ call, paid, seen }) => {
      // The last is the shape of a run token's secret part, which is fit to route a session by.
      for (const session of ["", "not a session", "sk-ant-oat01-ok.1.2", "a".repeat(64), "", "a".repeat(64)]) await call(session);
      assert.deepEqual(seen.map((s) => s.auth), ["owner", "owner", "owner", "api-key", "owner", "api-key"]);
      assert.deepEqual(paid, [
        "The model gateway: the subscription pays for messages of run run-1 that name no session it can quote.",
        "The model gateway: the API key pays for messages of run run-1 that name no session it can quote.",
      ]);
    });
  });

  test("a message Anthropic refuses says nothing about who pays (#1585)", async () => {
    await withKey(async ({ answers, call, paid }) => {
      answers.key = error(400, "invalid_request_error", "messages: field required");
      await call();
      assert.deepEqual(paid, []);
    });
  });

  test("with no subscription token, every request goes out on the key, without the subscription's beta", async () => {
    await withKey(async ({ call, seen, paid }) => {
      const session = "0c4b3d11-76e0-4e69-8efb-772aa94ea451";
      assert.deepEqual(await call(session), byKey);
      await call(session, "{}", "/v1/messages/count_tokens");
      await call(session, "{}", "/api/hello");
      await call("");
      assert.deepEqual(seen.map((s) => s.auth), ["api-key", "api-key", "api-key", "api-key"]);
      for (const s of seen) assert.doesNotMatch(String(s.headers["anthropic-beta"]), /oauth/);
      assert.equal(paid[0], `The model gateway: the API key pays for session ${session} of run run-1.`);
    }, null);
  });

  test("with no subscription token, a key that can't pay is asked once a call, and the cell gets its answer", async () => {
    await withKey(async ({ answers, call, seen, lines }) => {
      answers.key = noCredit;
      assert.deepEqual(await call("s1"), noCredit);
      assert.deepEqual(await call("s2"), noCredit);
      assert.deepEqual(seen.map((s) => s.auth), ["api-key", "api-key"]);
      assert.deepEqual(lines, ["The API key can't pay: its organization has no credit left. No subscription token is set, so nothing else can."]);
      answers.key = byKey;
      assert.deepEqual(await call("s3"), byKey);
    }, null);
  });

  test("an owner token that can't be sent gets 400 after the hand-over, and the gateway keeps answering", async () => {
    await withKey(async ({ answers, call }) => {
      answers.key = noCredit;
      assert.equal((await call("s1")).status, 400);
      assert.equal((await call("s2")).status, 400);
    }, "owner\n");
  });
});
