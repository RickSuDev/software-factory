import assert from "node:assert/strict";
import test from "node:test";
import { etagCache } from "./etag.ts";
import { GitHubRequestCounts, routeTemplate, type BudgetAnswer } from "./request-counts.ts";

const CHECK_RUNS = "GET /repos/{owner}/{repo}/commits/{ref}/check-runs";

function setup(at = "2026-12-24T14:05:00Z") {
  const clock = { now: new Date(at) };
  const logs: string[] = [];
  const etag = etagCache(2);
  const counts = new GitHubRequestCounts({ process: "worker", now: () => clock.now, log: (l) => logs.push(l), etag });
  return { clock, logs, etag, counts };
}

const answer = (remaining: number, over: Partial<BudgetAnswer> = {}): BudgetAnswer =>
  ({ resource: "core", limit: 5000, remaining, reset: new Date("2026-12-24T15:10:00Z"), refused: false, ...over });

test("a template stays as it is; a filled-in path becomes a template with no repo, number, ref, host or query", () => {
  assert.equal(routeTemplate("get", "/repos/{owner}/{repo}/commits/{ref}/check-runs"), CHECK_RUNS);
  assert.equal(routeTemplate("GET", "https://api.github.com/repos/acme/widgets/issues/4821/comments?per_page=100"), "GET /repos/{owner}/{repo}/issues/{param}/comments");
  assert.equal(routeTemplate("GET", "/repos/acme/widgets/commits/c0ffee1/status"), "GET /repos/{owner}/{repo}/commits/{param}/status");
  assert.equal(routeTemplate("POST", "/graphql"), "POST /graphql");
  assert.equal(routeTemplate("GET", "/users/someone"), "GET /users/{username}");
});

test("the hour's line gives each route used and free, the top ten in order, the rest as one number and the dropped answers", () => {
  const { clock, logs, etag, counts } = setup();
  counts.count(CHECK_RUNS, 200);
  for (let i = 0; i < 9; i++) counts.count(CHECK_RUNS, 304);
  for (let r = 0; r < 11; r++) for (let i = 0; i <= r; i++) counts.count(`GET /r${String(r).padStart(2, "0")}`, 200);
  for (const k of ["a", "b", "c", "d"]) etag.set(k, { etag: '"e"', status: 200, statusText: "OK", headers: [], body: new ArrayBuffer(1) });
  counts.tick();
  assert.equal(logs.length, 0, "nothing is logged before the hour ends");
  clock.now = new Date("2026-12-24T15:00:00Z");
  counts.tick();
  counts.tick();
  assert.equal(logs.length, 1);
  const top = Array.from({ length: 10 }, (_, i) => `GET /r${String(10 - i).padStart(2, "0")} ${11 - i} used 0 free`);
  assert.equal(logs[0], `github requests (worker, hour): ${top.join(", ")}; the rest 2 used; 2 ETag answers dropped`);
});

test("each hour's line counts only that hour, dropped answers included", () => {
  const { clock, logs, etag, counts } = setup();
  counts.count(CHECK_RUNS, 200);
  clock.now = new Date("2026-12-24T15:00:00Z");
  counts.tick();
  for (const k of ["a", "b", "c"]) etag.set(k, { etag: '"e"', status: 200, statusText: "OK", headers: [], body: new ArrayBuffer(1) });
  clock.now = new Date("2026-12-24T16:00:00Z");
  counts.tick();
  assert.deepEqual(logs, [
    `github requests (worker, hour): ${CHECK_RUNS} 1 used 0 free; the rest 0 used; 0 ETag answers dropped`,
    "github requests (worker, hour): ; the rest 0 used; 1 ETag answers dropped",
  ]);
});

test("a stop at 10% logs once, the limit once more, and the first answer after the reset what was left", () => {
  const { clock, logs, counts } = setup();
  counts.count(CHECK_RUNS, 200);
  counts.answered("1", answer(501));
  assert.equal(logs.length, 0, "above 10% nothing is logged");
  counts.answered("1", answer(500));
  counts.answered("1", answer(37));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^github requests \(worker, stop\): /);
  counts.answered("1", answer(0, { refused: true }));
  counts.answered("1", answer(0, { refused: true }));
  assert.equal(logs.length, 2);
  assert.match(logs[1], /^github requests \(worker, limit\): /);
  clock.now = new Date("2026-12-24T15:11:00Z");
  counts.answered("1", answer(4999, { reset: new Date("2026-12-24T16:11:00Z") }));
  counts.answered("1", answer(4998, { reset: new Date("2026-12-24T16:11:00Z") }));
  assert.equal(logs.filter((l) => l.includes("reset")).length, 1);
  assert.ok(logs.includes("github requests (worker, reset): 0 left before the reset"));
});

test("the reset line gives what the last answer before the reset left", () => {
  const { clock, logs, counts } = setup();
  counts.answered("1", answer(485, { reset: new Date("2026-12-24T14:30:00Z") }));
  counts.answered("1", answer(37, { reset: new Date("2026-12-24T14:30:00Z") }));
  clock.now = new Date("2026-12-24T14:31:00Z");
  counts.answered("1", answer(4999, { reset: new Date("2026-12-24T15:31:00Z") }));
  assert.equal(logs.at(-1), "github requests (worker, reset): 37 left before the reset");
});
