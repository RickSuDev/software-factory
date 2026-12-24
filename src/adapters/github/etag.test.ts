import assert from "node:assert/strict";
import test from "node:test";
import { ETAG_ANSWERS, ETAG_LINE, etagCache, etagFetch } from "./etag.ts";

type Seen = { method: string; url: string; inm: string | null };

/** A GitHub stand-in: every GET answers `body(url)` with an ETag of it, and 304 to a matching If-None-Match. */
function standIn(body: (url: string, auth: string) => string = (u) => `{"u":"${u}"}`) {
  const seen: Seen[] = [];
  const base = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const inm = headers.get("if-none-match");
    seen.push({ method, url, inm });
    const text = body(url, headers.get("authorization") ?? "");
    const etag = `"${Buffer.from(`${headers.get("authorization")}|${text}`).toString("base64")}"`;
    if (method === "GET" && inm === etag) return new Response(null, { status: 304, headers: { etag } });
    return new Response(text, { status: 200, headers: { etag, "content-type": "application/json" } });
  }) as typeof fetch;
  return { seen, base };
}

const get = (f: typeof fetch, url: string, auth = "token a", method = "GET") =>
  f(url, { method, headers: { authorization: auth } });

test("a second read of the same URL on the same token asks with the ETag and answers the 304 from the remembered answer", async () => {
  const s = standIn();
  const f = etagFetch(etagCache(), s.base);
  const first = await get(f, "https://x/a");
  const etag = first.headers.get("etag");
  const second = await get(f, "https://x/a");
  assert.equal(s.seen[0]!.inm, null);
  assert.equal(s.seen[1]!.inm, etag);
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { u: "https://x/a" });
  assert.equal(second.headers.get("etag"), etag);
});

test("a changed answer is read and remembered in place of the old one", async () => {
  let n = 1;
  const s = standIn(() => `{"n":${n}}`);
  const f = etagFetch(etagCache(), s.base);
  await get(f, "https://x/a");
  n = 2;
  const changed = await get(f, "https://x/a");
  assert.deepEqual(await changed.json(), { n: 2 });
  const again = await get(f, "https://x/a");
  assert.equal(s.seen[2]!.inm, changed.headers.get("etag"));
  assert.deepEqual(await again.json(), { n: 2 });
});

test("another token never asks with, or gets, an answer remembered for a different token", async () => {
  const s = standIn();
  const f = etagFetch(etagCache(), s.base);
  await get(f, "https://x/a", "token a");
  await get(f, "https://x/a", "token b");
  assert.equal(s.seen[1]!.inm, null);
});

test("a 304 to a token with nothing remembered passes through as GitHub sent it", async () => {
  const base = (async () => new Response(null, { status: 304, headers: { etag: '"e"' } })) as typeof fetch;
  const cache = etagCache();
  const r = await get(etagFetch(cache, base), "https://x/a");
  assert.equal(r.status, 304);
  assert.equal(cache.size(), 0);
});

test("POST, PUT, PATCH and DELETE carry no If-None-Match and aren't remembered", async () => {
  const s = standIn();
  const cache = etagCache();
  const f = etagFetch(cache, s.base);
  await get(f, "https://x/a");
  for (const m of ["POST", "PUT", "PATCH", "DELETE", "POST"]) await get(f, "https://x/a", "token a", m);
  assert.deepEqual(s.seen.slice(1).map((r) => r.inm), [null, null, null, null, null]);
  assert.equal(cache.size(), 1);
  await get(f, "https://x/a");
  assert.notEqual(s.seen.at(-1)!.inm, null);
});

test("past the limit, reading a new URL drops the answer used longest ago", async () => {
  const s = standIn();
  const cache = etagCache(3);
  const f = etagFetch(cache, s.base);
  for (const u of ["a", "b", "c"]) await get(f, `https://x/${u}`);
  await get(f, "https://x/a"); // a used again: b is now the oldest
  await get(f, "https://x/d");
  assert.equal(cache.size(), 3);
  await get(f, "https://x/b");
  assert.equal(s.seen.at(-1)!.inm, null);
  await get(f, "https://x/a");
  assert.notEqual(s.seen.at(-1)!.inm, null);
});

test("the cache holds 500 answers by default and the startup line says so", () => {
  assert.equal(ETAG_ANSWERS, 500);
  assert.equal(etagCache().max, 500);
  assert.match(ETAG_LINE, /500/);
});

test("a read that already carries If-None-Match is sent as the caller asked", async () => {
  const s = standIn();
  const f = etagFetch(etagCache(), s.base);
  await get(f, "https://x/a");
  await f("https://x/a", { headers: { authorization: "token a", "if-none-match": '"mine"' } });
  assert.equal(s.seen[1]!.inm, '"mine"');
});

test("an answer over the size limit is returned whole but never remembered", async () => {
  const big = "x".repeat(2000);
  const s = standIn(() => JSON.stringify({ big }));
  const cache = etagCache();
  const f = etagFetch(cache, s.base, 1000);
  const r = await get(f, "https://x/log");
  assert.deepEqual(await r.json(), { big });
  assert.equal(cache.size(), 0);
  await get(f, "https://x/log");
  assert.equal(s.seen.at(-1)!.inm, null);
});

test("an answer that came through a redirect is never remembered", async () => {
  const base = (async () => {
    const res = new Response("log", { status: 200, headers: { etag: '"e"' } });
    Object.defineProperty(res, "redirected", { value: true });
    return res;
  }) as typeof fetch;
  const cache = etagCache();
  const r = await get(etagFetch(cache, base), "https://x/jobs/1/logs");
  assert.equal(await r.text(), "log");
  assert.equal(cache.size(), 0);
});

test("past the byte limit, the answers used longest ago are dropped", async () => {
  const s = standIn(() => "y".repeat(100));
  const cache = etagCache(500, 250);
  const f = etagFetch(cache, s.base);
  for (const u of ["a", "b", "c"]) await get(f, `https://x/${u}`);
  assert.equal(cache.size(), 2);
  assert.equal(cache.bytes(), 200);
  await get(f, "https://x/a");
  assert.equal(s.seen.at(-1)!.inm, null);
});
