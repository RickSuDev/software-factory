// PBI 452: GitHub as the issue host a Retro files through.
import assert from "node:assert/strict";
import { test } from "node:test";
import { githubFlakyTracker, githubPullDiff, githubRetroTracker } from "./retro-tracker.ts";
import { fileFlaky, FLAKY_LABEL } from "../../control/flaky-filing.ts";

type Call = { route: string; params: Record<string, unknown> };

function stub(answer: (route: string, params: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const client = async () => ({
    async request(route: string, params: Record<string, unknown> = {}) {
      calls.push({ route, params });
      return { data: answer(route, params) };
    },
  });
  return { calls, tracker: githubRetroTracker(client) };
}

const failing = (status: number) => Object.assign(new Error(String(status)), { status });

test("lists the issues carrying the label, open and closed, without pull requests", async () => {
  const { tracker, calls } = stub(() => [
    { number: 1, title: "a", body: null, state: "open", labels: [{ name: "retro" }] },
    { number: 2, title: "b", body: "x", state: "closed", labels: ["retro", "factory"] },
    { number: 3, title: "pr", state: "open", labels: [], pull_request: {} },
  ]);
  assert.deepEqual(await tracker.issuesWithLabel("acme/shop", "retro"), [
    { repo: "acme/shop", number: 1, title: "a", body: "", open: true, labels: ["retro"] },
    { repo: "acme/shop", number: 2, title: "b", body: "x", open: false, labels: ["retro", "factory"] },
  ]);
  assert.deepEqual(calls[0].params, { owner: "acme", repo: "shop", labels: "retro", state: "all", per_page: 100, page: 1 });
});

test("a closed issue carries why it was closed, when GitHub records a reason it knows (PBI 1028)", async () => {
  const { tracker } = stub(() => [
    { number: 1, title: "a", state: "closed", state_reason: "not_planned", labels: ["retro"] },
    { number: 2, title: "b", state: "closed", state_reason: "completed", labels: ["retro"] },
    { number: 3, title: "c", state: "closed", state_reason: null, labels: ["retro"] },
    { number: 4, title: "d", state: "closed", state_reason: "reopened", labels: ["retro"] },
    { number: 5, title: "e", state: "open", state_reason: "reopened", labels: ["retro"] },
  ]);
  assert.deepEqual((await tracker.issuesWithLabel("acme/shop", "retro")).map((i) => i.closedAs), ["not_planned", "completed", undefined, undefined, undefined]);
  assert.ok(!("closedAs" in (await tracker.issuesWithLabel("acme/shop", "retro"))[2]));
});

test("lists every open issue whatever its labels, without pull requests (PBI 547)", async () => {
  const { tracker, calls } = stub(() => [
    { number: 1, title: "a", body: null, state: "open", labels: [] },
    { number: 2, title: "b", body: "x", state: "open", labels: [{ name: "enhancement" }] },
    { number: 3, title: "pr", state: "open", labels: [], pull_request: {} },
  ]);
  assert.deepEqual(await tracker.openIssues("acme/shop"), [
    { repo: "acme/shop", number: 1, title: "a", body: "", open: true, labels: [] },
    { repo: "acme/shop", number: 2, title: "b", body: "x", open: true, labels: ["enhancement"] },
  ]);
  assert.deepEqual(calls[0].params, { owner: "acme", repo: "shop", state: "open", per_page: 100, page: 1 });
});

test("files an issue with its labels and answers its number, and comments", async () => {
  const { tracker, calls } = stub((route) => (route.startsWith("POST /repos/{owner}/{repo}/issues") ? { number: 42 } : {}));
  assert.equal(await tracker.fileIssue("acme/shop", { title: "t", body: "b", labels: ["factory", "retro"] }), 42);
  await tracker.comment("acme/shop", 300, "again");
  assert.deepEqual(calls.map((c) => c.params), [
    { owner: "acme", repo: "shop", title: "t", body: "b", labels: ["factory", "retro"] },
    { owner: "acme", repo: "shop", issue_number: 300, body: "again" },
  ]);
});

test("reads an issue's blockers with their repos, and adds one by its id (#1735)", async () => {
  const { tracker, calls } = stub((route) => (route.endsWith("/dependencies/blocked_by")
    ? [{ number: 7, repository_url: "https://api.github.com/repos/acme/other" }, { number: 8 }]
    : { id: 9001 }));
  assert.deepEqual(await tracker.blockedBy("acme/shop", 5), [{ repo: "acme/other", number: 7 }, { repo: "acme/shop", number: 8 }]);
  await tracker.addBlockedBy("acme/shop", 5, 400);
  assert.deepEqual(calls.slice(1), [
    { route: "GET /repos/{owner}/{repo}/issues/{issue_number}", params: { owner: "acme", repo: "shop", issue_number: 400 } },
    { route: "POST /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by", params: { owner: "acme", repo: "shop", issue_number: 5, issue_id: 9001 } },
  ]);
});

test("a missing label or file reads as null, and a label made meanwhile isn't an error", async () => {
  const { tracker } = stub((route) => {
    throw failing(route.startsWith("POST") ? 422 : 404);
  });
  assert.equal(await tracker.label("acme/shop", "retro"), null);
  assert.equal(await tracker.readFile("acme/shop", ".factory/dor.md"), null);
  await tracker.createLabel("acme/shop", { name: "retro", color: "c5def5", description: "" });
});

test("reads a label and a file at the default branch's head", async () => {
  const { tracker, calls } = stub((route) => route.includes("labels")
    ? { name: "retro", color: "c5def5", description: null }
    : { type: "file", content: Buffer.from("- [ ] x\n").toString("base64") });
  assert.deepEqual(await tracker.label("acme/shop", "retro"), { name: "retro", color: "c5def5", description: "" });
  assert.equal(await tracker.readFile("acme/shop", ".factory/dor.md"), "- [ ] x\n");
  assert.equal("ref" in calls[1].params, false);
});

test("any other failure is thrown, so the filing is tried again", async () => {
  const { tracker } = stub(() => {
    throw failing(502);
  });
  await assert.rejects(tracker.label("acme/shop", "retro"));
  await assert.rejects(tracker.createLabel("acme/shop", { name: "retro", color: "c5def5", description: "" }));
});

test("reads a pull request's diff, and none for one GitHub has gone or can't render (PBI 917)", async () => {
  const calls: Call[] = [];
  let fail = 0;
  const diff = githubPullDiff(async () => ({
    async request(route: string, params: Record<string, unknown> = {}) {
      calls.push({ route, params });
      if (fail) throw failing(fail);
      return { data: "diff --git a/x b/x\n" };
    },
  }));
  assert.equal(await diff("acme/shop", 42), "diff --git a/x b/x\n");
  assert.deepEqual(calls[0], {
    route: "GET /repos/{owner}/{repo}/pulls/{pull_number}", params: { owner: "acme", repo: "shop", pull_number: 42, mediaType: { format: "diff" } },
  });
  for (const s of [404, 406, 422]) {
    fail = s;
    assert.equal(await diff("acme/shop", 42), null, String(s));
  }
  fail = 502;
  await assert.rejects(diff("acme/shop", 42), /502/);
});

test("the flaky tracker creates the flaky label before its first filing, and reads an issue's comments page by page (#1065)", async () => {
  const calls: Call[] = [];
  const client = async () => ({
    async request(route: string, params: Record<string, unknown> = {}) {
      calls.push({ route, params });
      if (route === "GET /repos/{owner}/{repo}/labels/{name}") throw failing(404);
      if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}/comments") {
        return { data: params.page === 1 ? Array.from({ length: 100 }, (_, n) => ({ body: `c${n}` })) : [{ body: null }, { body: "last" }] };
      }
      return { data: route.startsWith("GET") ? [] : { number: 1 } };
    },
  });
  const tracker = githubFlakyTracker(client);
  await fileFlaky(tracker, "acme/widgets", "#482", [{ check: "ci", sha: "c0ffee1", firstRunUrl: "https://ci/1", rerunUrl: "https://ci/2", tests: ["totals"] }]);
  const routes = calls.map((c) => c.route);
  const made = routes.indexOf("POST /repos/{owner}/{repo}/labels");
  assert.ok(made >= 0 && made < routes.indexOf("POST /repos/{owner}/{repo}/issues"), routes.join(", "));
  assert.equal(calls[made].params.name, FLAKY_LABEL);
  const comments = await tracker.comments("acme/widgets", 7);
  assert.equal(comments.length, 102);
  assert.deepEqual(comments.slice(-2), ["", "last"]);
});
