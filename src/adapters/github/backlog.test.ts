import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { acceptanceCriteria, githubBacklog, parseGitHubWebhook, splitFiling, type FieldMap } from "./backlog.ts";

const fieldMap: FieldMap = {
  acceptanceCriteriaHeading: "Acceptance criteria", statusField: "Status", optInLabel: "factory", sprintField: null, readinessFields: ["Size"],
  statusFor: { Eligible: null, NotReady: null, Queued: "Todo", InProgress: "In Progress", SignOff: "In Progress", NeedsInput: "In Progress", InReview: "In Review", Accepted: null, Done: "Done", Failed: null, Abandoned: null } as FieldMap["statusFor"],
};
const app = { octokit: { request: async () => ({ data: {} }) }, getInstallationOctokit: async () => ({}) };
const repository = { full_name: "o/r" };

describe("githubBacklog", () => {
  test("a user-owned config with a null projectToken throws at construction, naming the missing secret", () => {
    assert.throws(() => githubBacklog({ app, installationId: 1, owner: { type: "user", login: "me" }, projectToken: null, projectNumber: 1, fieldMap }), /github-project-token/);
    assert.doesNotThrow(() => githubBacklog({ app, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1, fieldMap }));
  });

  // An org-owned board goes through the installation client, so one stub serves both the board and the issues.
  function orgBoard(comments: { body: string; user: { type: string } }[], failFirstLookup = false, map: FieldMap = fieldMap) {
    const posted: string[] = [];
    const to: string[] = [];
    let lookups = 0;
    let scanned = 0;
    const client = {
      async request(route: string, params: Record<string, any> = {}) {
        if (route.startsWith("GET") && route.endsWith("/comments")) return { data: comments };
        if (route.startsWith("POST") && route.endsWith("/comments")) {
          posted.push(params.body);
          to.push(`${params.owner}/${params.repo}#${params.issue_number}`);
        }
        return { data: {} };
      },
      async graphql(query: string) {
        if (query.includes("projectV2(number")) {
          if (failFirstLookup && lookups++ === 0) throw new Error("rate limited");
          return { organization: { projectV2: { id: "P1", fields: { nodes: [] } } } };
        }
        scanned++;
        return { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{
          id: "I1", updatedAt: "2026-11-06T00:00:00Z", fieldValues: { nodes: [{ field: { name: "Size" }, text: "3" }, { field: { name: "Priority" }, number: 1 }] },
          content: { number: 7, title: "t", body: "", state: "OPEN", createdAt: "2026-11-05T08:00:00Z", updatedAt: "2026-11-06T00:00:00Z", repository: { nameWithOwner: "o/r" }, labels: { nodes: [{ name: "factory" }] } },
        }] } } };
      },
    };
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1, fieldMap: map });
    return { adapter, posted, to, scans: () => scanned };
  }

  test("a dedupe marker posted by a person doesn't stop the factory's comment, and one posted by a bot does", async () => {
    const planted = orgBoard([{ body: "<!-- factory:pr:x -->", user: { type: "User" } }]);
    await planted.adapter.comment("7", "hello", "pr:x");
    assert.equal(planted.posted.length, 1);
    const own = orgBoard([{ body: "<!-- factory:pr:x -->\nhello", user: { type: "Bot" } }]);
    await own.adapter.comment("7", "hello", "pr:x");
    assert.equal(own.posted.length, 0);
  });

  test("a comment given the issue's repo goes to that issue without reading the board, so an item off the board gets it (PBI 583)", async () => {
    const { adapter, posted, to, scans } = orgBoard([]);
    await adapter.comment("131", "off the board", "off-board:1", "acme/widgets");
    assert.deepEqual(posted, ["<!-- factory:off-board:1 -->\noff the board"]);
    assert.deepEqual(to, ["acme/widgets#131"]);
    assert.equal(scans(), 0, "the comment read the board");
    // Without its repo, the issue is looked for on the board, which holds only issue 7.
    await assert.rejects(adapter.comment("131", "off the board", "off-board:1"), /no issue #131/);
  });

  // #1548: the label calls, each given the issue's repo, so none of them reads the board.
  function labelClient(answer: (route: string, params: Record<string, any>) => unknown) {
    const calls: [string, Record<string, any>][] = [];
    const client = { async request(route: string, params: Record<string, any> = {}) { calls.push([route, params]); return { data: answer(route, params) }; },
      async graphql() { throw new Error("the board was read"); } };
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client } as never, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1, fieldMap });
    return { adapter, calls };
  }

  test("a label goes on the issue in the repo given (#1548)", async () => {
    const { adapter, calls } = labelClient(() => ({}));
    await adapter.addLabel("9", "on-hold", "o/r");
    assert.deepEqual(calls, [["POST /repos/{owner}/{repo}/issues/{issue_number}/labels", { owner: "o", repo: "r", issue_number: 9, labels: ["on-hold"] }]]);
  });

  test("taking off a label that isn't there is done, and any other refusal throws (#1548)", async () => {
    const refusing = (message: string, status: number) => labelClient(() => { throw Object.assign(new Error(message), { status }); }).adapter;
    await refusing("Label does not exist - https://docs.github.com/rest", 404).removeLabel("9", "on-hold", "o/r");
    await assert.rejects(refusing("Not Found", 404).removeLabel("9", "on-hold", "o/r"), /Not Found/);
    await assert.rejects(refusing("Bad gateway", 502).removeLabel("9", "on-hold", "o/r"), /Bad gateway/);
  });

  /** A client whose label writes answer `write`, whose issue read answers `read`, or finds the issue, and whose repo has Issues on or off. */
  const refusingWrites = (write: number, read: number | null, hasIssues = true) => labelClient((route) => {
    const refuse = (status: number, what: string) => { throw Object.assign(new Error(`${what} refused`), { status }); };
    if (route.includes("/labels")) refuse(write, "write");
    if (route === "GET /repos/{owner}/{repo}") return { has_issues: hasIssues };
    return read === null ? { number: 9, state: "open", labels: [] } : refuse(read, "read");
  });

  test("a label write to a deleted issue is done, whether GitHub answers 410 or 404 (#1548)", async () => {
    for (const status of [410, 404]) {
      const { adapter, calls } = refusingWrites(status, status);
      await adapter.removeLabel("9", "start-now", "o/r");
      await adapter.addLabel("9", "on-hold", "o/r");
      assert.equal(calls.length, 6, "each write reads the issue and its repo once");
    }
  });

  test("a refused label write to an issue that isn't known to be deleted throws the write's error (#1548)", async () => {
    // The issue still reads, its repo has Issues turned off, or its read fails some other way.
    for (const { adapter } of [refusingWrites(404, null), refusingWrites(410, 410, false), refusingWrites(404, 502)]) {
      await assert.rejects(adapter.removeLabel("9", "on-hold", "o/r"), /write refused/);
      await assert.rejects(adapter.addLabel("9", "on-hold", "o/r"), /write refused/);
    }
  });

  test("the label changes are read from every page of the issue's events (#1548)", async () => {
    const first = Array.from({ length: 100 }, () => ({ event: "mentioned" }));
    const [on, off] = ["2026-12-01T10:00:00Z", "2026-12-02T10:00:00Z"];
    const last = [{ event: "labeled", label: { name: "on-hold" }, actor: { login: "octo" }, created_at: on }, { event: "closed" }, { event: "unlabeled", label: { name: "on-hold" }, actor: null, created_at: off }];
    const { adapter, calls } = labelClient((_, p) => (p.page === 1 ? first : last));
    assert.deepEqual(await adapter.labelChanges("9", "o/r"), [{ label: "on-hold", change: "added", login: "octo", at: on }, { label: "on-hold", change: "removed", login: null, at: off }]);
    assert.equal(calls.length, 2);
  });

  // #371: an issue's comments, as REST lists them, with who last edited each as GraphQL tells it.
  const rest = (id: number, over: object = {}) => ({ id, node_id: `IC_${id}`, body: `/answer ${id}`, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", user: { login: "Pat", type: "User" }, ...over });
  const commentClient = (request: (route: string, p: Record<string, any>) => unknown, nodes: object[] = []) => {
    const asked: unknown[] = [];
    const client = { async request(route: string, p: Record<string, any> = {}) { return { data: request(route, p) }; },
      async graphql(_q: string, p: { ids: string[] }) { asked.push(p.ids); return { nodes }; } };
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client } as never, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1, fieldMap });
    return { adapter, asked };
  };

  test("people's comments are read from every page, and bots' are left out (#371)", async () => {
    const pages: unknown[] = [];
    const { adapter, asked } = commentClient((_, p) => {
      pages.push([p.page, p.since]);
      return p.page === 1 ? Array.from({ length: 100 }, (_x, i) => rest(i, { user: { login: "factory[bot]", type: "Bot" } })) : [rest(200), rest(201, { user: null })];
    });
    assert.deepEqual(await adapter.issueComments("9", "o/r", "2026-12-01T09:00:00Z"), [{ id: "200", login: "Pat", body: "/answer 200", postedAt: "2026-12-01T10:00:00Z" }]);
    assert.deepEqual(pages, [[1, "2026-12-01T09:00:00Z"], [2, "2026-12-01T09:00:00Z"]]);
    assert.deepEqual(asked, [], "no comment was edited, so nobody's edits are looked up");
  });

  test("a comment someone else edited isn't taken for its author's, and one its author edited is (#371)", async () => {
    const updated_at = "2026-12-01T10:09:00Z";
    const edit = (id: number, login: string | null) => ({ id: `IC_${id}`, lastEditedAt: updated_at, editor: login && { login } });
    const { adapter, asked } = commentClient(() => [rest(1), rest(2, { updated_at }), rest(3, { updated_at }), rest(4, { updated_at }), rest(5, { updated_at })],
      [edit(2, "pat"), edit(3, "mallory"), edit(4, null), { id: "IC_5", lastEditedAt: null, editor: null }]);
    assert.deepEqual((await adapter.issueComments("9", "o/r", null)).map((c) => c.id), ["1", "2", "5"]);
    assert.deepEqual(asked, [["IC_2", "IC_3", "IC_4", "IC_5"]]);
  });

  test("a deleted issue has no comments, and any other refused read throws (#371)", async () => {
    const refusing = (status: number) => commentClient((route) => {
      if (route === "GET /repos/{owner}/{repo}") return { has_issues: true };
      throw Object.assign(new Error("refused"), { status });
    }).adapter;
    assert.deepEqual(await refusing(410).issueComments("9", "o/r", null), []);
    await assert.rejects(refusing(502).issueComments("9", "o/r", null), /refused/);
  });

  test("a failed project lookup isn't cached, so the next call tries again", async () => {
    const { adapter } = orgBoard([], true);
    await assert.rejects(adapter.getItem("7"), /rate limited/);
    assert.equal((await adapter.getItem("7"))?.externalId, "7");
  });

  test("Priority comes through to order the claims, and is judged only when it's a readiness field (PBI 320)", async () => {
    const own = await orgBoard([]).adapter.getItem("7");
    assert.deepEqual(own?.fields, { Size: "3", Priority: "1" });
    assert.deepEqual(own?.orderOnly, ["Priority"]);
    const judged = await orgBoard([], false, { ...fieldMap, readinessFields: ["Size", "Priority"] }).adapter.getItem("7");
    assert.deepEqual(judged?.fields, { Size: "3", Priority: "1" });
    assert.equal(judged?.orderOnly, undefined);
  });

  test("an item carries its issue's creation time (PBI 187)", async () => {
    const { adapter } = orgBoard([]);
    assert.equal((await adapter.getItem("7"))?.createdAt, "2026-11-05T08:00:00Z");
  });

  test("acceptance criteria are the list under the heading, up to the next heading", () => {
    const body = "Intro\n\n## Acceptance criteria\n\n- [ ] First thing\n- Second thing\n* [x] Third\n\nNot a criterion.\n\n## Notes\n- not this";
    assert.deepEqual(acceptanceCriteria(body, "Acceptance criteria"), ["First thing", "Second thing", "Third"]);
    assert.deepEqual(acceptanceCriteria("no heading", "Acceptance criteria"), []);
  });
});

describe("githubBacklog: the split board (PBI 144)", () => {
  function splitClient() {
    const calls: { route: string; params: Record<string, any> }[] = [];
    const edits = new Map<number, ({ __typename: string; login: string } | null)[]>();
    const recent: any[] = [
      { id: 900, node_id: "N9", number: 9, title: "planted", body: "factory-split-k-1", html_url: "u9", user: { type: "User" } },
      { id: 800, node_id: "N8", number: 8, title: "a PR", body: "factory-split-k-1", html_url: "u8", user: { type: "Bot", login: "factory[bot]" }, pull_request: {} },
      { id: 700, node_id: "N7", number: 70, title: "other bot", body: "factory-split-k-1", html_url: "u70", user: { type: "Bot", login: "github-actions[bot]" } },
      { id: 300, node_id: "N3", number: 3, title: "Card", body: "x factory-split-k-1 <!-- factory:split-k-1 -->", html_url: "u3", user: { type: "Bot", login: "factory[bot]" } },
    ];
    const client = {
      async request(route: string, params: Record<string, any> = {}) {
        calls.push({ route, params });
        if (route === "GET /app") return { data: { id: 42, slug: "factory" } };
        if (route === "GET /repos/{owner}/{repo}/issues") return { data: recent };
        if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}/sub_issues") return { data: [recent[3], recent[0]] };
        if (route === "POST /repos/{owner}/{repo}/issues") return { data: { id: 500, node_id: "N5", number: 5, title: params.title, html_url: "u5" } };
        if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}") {
          const user = params.issue_number === 3 ? { type: "Bot", login: "factory[bot]" } : { type: "User", login: "ann" };
          return { data: { id: params.issue_number * 100, node_id: `N${params.issue_number}`, number: params.issue_number, user } };
        }
        if (route.startsWith("DELETE")) throw Object.assign(new Error("Label does not exist"), { status: 404 });
        return { data: [] };
      },
      async graphql(query: string, vars: Record<string, any> = {}) {
        calls.push({ route: "graphql", params: { query, ...vars } });
        if (query.includes("projectV2(number")) {
          return { organization: { projectV2: { id: "P1", fields: { nodes: [{ id: "F1", name: "Status", options: [{ id: "O1", name: "Backlog" }] }] } } } };
        }
        if (query.includes("addProjectV2ItemById")) return { addProjectV2ItemById: { item: { id: "I5" } } };
        if (query.includes("updateProjectV2ItemFieldValue")) return {};
        if (query.includes("userContentEdits")) return { repository: { issue: { userContentEdits: { nodes: (edits.get(vars.number) ?? []).map((e) => ({ editor: e })) } } } };
        return { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{
          id: "I1", updatedAt: "2026-11-06T00:00:00Z", fieldValues: { nodes: [] },
          content: { number: 7, title: "parent", body: "", state: "OPEN", updatedAt: "2026-11-06T00:00:00Z", repository: { nameWithOwner: "o/r" }, labels: { nodes: [{ name: "factory" }] } },
        }] } } };
      },
    };
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1, fieldMap });
    return { board: adapter.splitBoard, calls, client, edits };
  }

  test("findIssues counts only the factory App's own issues, never a person's, another bot's or a PR", async () => {
    const { board } = splitClient();
    assert.deepEqual(await board.findIssues("o/r", "factory-split-k-1"), [{ externalId: "3", title: "Card", url: "u3" }]);
  });

  test("subIssues carries each sub-issue's body and whether the factory App opened it, so recovery needs no repo search (PBI 226)", async () => {
    const { board, calls } = splitClient();
    const subs = await board.subIssues("7");
    assert.deepEqual(subs.map((x) => [x.externalId, x.body, x.openedByApp]), [["3", "x factory-split-k-1 <!-- factory:split-k-1 -->", true], ["9", "factory-split-k-1", false]]);
    assert.ok(!calls.some((c) => c.route === "GET /repos/{owner}/{repo}/issues"));
  });

  test("a filed child is linked by its id, put on the board in the status and blocked by its blocker's id, off the board", async () => {
    const { board, calls } = splitClient();
    await board.findIssues("o/r", "factory-split-k-1");
    const c = await board.createIssue("o/r", "Bank", "body");
    assert.deepEqual(calls.at(-1)!.params, { owner: "o", repo: "r", title: "Bank", body: "body" });
    assert.equal(await board.boardStatus(c.externalId), null);
    await board.addSubIssue("7", c.externalId);
    assert.deepEqual(calls.at(-1), { route: "POST /repos/{owner}/{repo}/issues/{issue_number}/sub_issues", params: { owner: "o", repo: "r", issue_number: 7, sub_issue_id: 500 } });
    await board.addToBoard(c.externalId, "Backlog");
    const gql = calls.filter((x) => x.route === "graphql").map((x) => x.params);
    assert.ok(gql.some((v) => v.query.includes("addProjectV2ItemById") && v.content === "N5" && v.project === "P1"));
    assert.ok(gql.some((v) => v.query.includes("updateProjectV2ItemFieldValue") && v.item === "I5" && v.option === "O1"));
    await board.addBlockedBy(c.externalId, "3");
    assert.deepEqual(calls.at(-1), { route: "POST /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by", params: { owner: "o", repo: "r", issue_number: 5, issue_id: 300 } });
  });

  test("addRepoIssue puts an issue of a named repo on the board in the status, though the board never saw it (PBI 452)", async () => {
    const { board, calls } = splitClient();
    await board.addRepoIssue!("acme/factory", 41, "Backlog");
    assert.deepEqual(calls.find((c) => c.route === "GET /repos/{owner}/{repo}/issues/{issue_number}")!.params, { owner: "acme", repo: "factory", issue_number: 41 });
    const gql = calls.filter((x) => x.route === "graphql").map((x) => x.params);
    assert.ok(gql.some((v) => v.query.includes("addProjectV2ItemById") && v.content === "N41" && v.project === "P1"));
    assert.ok(gql.some((v) => v.query.includes("updateProjectV2ItemFieldValue") && v.item === "I5" && v.option === "O1"));
    assert.ok(!gql.some((v) => v.query.includes("items(")), "no board read to find the issue");
  });

  test("fileItem files an issue with the labels and its dedupe marker, and puts it on the board in the Eligible status (PBI 255)", async () => {
    const { client, calls } = splitClient();
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1,
      fieldMap: { ...fieldMap, optInLabel: "factory-work", statusFor: { ...fieldMap.statusFor, Eligible: "Backlog" } } });
    assert.equal(await adapter.fileItem({ title: "main is red", body: "the body", labels: ["factory"], repo: "o/r" }, "main-break:abc"), "5");
    const created = calls.find((c) => c.route === "POST /repos/{owner}/{repo}/issues")!.params;
    assert.deepEqual([created.title, created.body, created.labels], ["main is red", "<!-- factory:main-break:abc -->\nthe body", ["factory", "factory-work"]]);
    const gql = calls.filter((x) => x.route === "graphql").map((x) => x.params);
    assert.ok(gql.some((v) => v.query.includes("addProjectV2ItemById") && v.content === "N5"));
    assert.ok(gql.some((v) => v.query.includes("updateProjectV2ItemFieldValue") && v.option === "O1"));
  });

  test("fileItem files nothing when the App already filed an issue with the dedupe marker, and answers that one, put on the board (PBI 255)", async () => {
    const { client, calls } = splitClient();
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1, fieldMap });
    assert.equal(await adapter.fileItem({ title: "t", body: "b", labels: ["factory"], repo: "o/r" }, "split-k-1"), "3");
    assert.ok(!calls.some((c) => c.route === "POST /repos/{owner}/{repo}/issues"));
    assert.ok(calls.some((c) => c.route === "graphql" && c.params.query.includes("addProjectV2ItemById") && c.params.content === "N3"));
  });

  test("fileItem refuses an item with no repo, since an issue needs one (PBI 255)", async () => {
    const { client } = splitClient();
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1, fieldMap });
    await assert.rejects(adapter.fileItem({ title: "t", body: "b", labels: [], repo: null }, "k"), /repo/);
  });

  test("authorship says whether this App opened the issue and who has edited its body since (PBI 264)", async () => {
    const { board, edits } = splitClient();
    await board.findIssues("o/r", "factory-split-k-1");
    assert.deepEqual(await board.authorship!("3"), { openedByApp: true, editedByOthers: false, editedByApp: false });
    edits.set(3, [{ __typename: "Bot", login: "factory" }]);
    assert.deepEqual(await board.authorship!("3"), { openedByApp: true, editedByOthers: false, editedByApp: true });
    edits.set(3, [{ __typename: "Bot", login: "factory" }, { __typename: "User", login: "ann" }, null]);
    assert.deepEqual(await board.authorship!("3"), { openedByApp: true, editedByOthers: true, editedByApp: true });
    edits.set(3, [{ __typename: "Bot", login: "github-actions" }]);
    assert.equal((await board.authorship!("3")).editedByOthers, true);
  });

  test("an issue a person opened isn't the App's, and editBody writes the body over the issue (PBI 264)", async () => {
    const { board, calls } = splitClient();
    await board.findIssues("o/r", "factory-split-k-1");
    const c = await board.createIssue("o/r", "Bank", "body");
    assert.equal((await board.authorship!(c.externalId)).openedByApp, false);
    await board.editBody!("3", "new body");
    assert.deepEqual(calls.at(-1), { route: "PATCH /repos/{owner}/{repo}/issues/{issue_number}", params: { owner: "o", repo: "r", issue_number: 3, body: "new body" } });
  });

  test("a child filed with labels carries them from the moment it's filed (PBI 237)", async () => {
    const { board, calls } = splitClient();
    await board.createIssue("o/r", "Bank", "body", ["factory"]);
    assert.deepEqual(calls.at(-1)!.params, { owner: "o", repo: "r", title: "Bank", body: "body", labels: ["factory"] });
  });

  test("taking off a label the parent lacks succeeds", async () => {
    const { board } = splitClient();
    await board.removeLabel("7", "factory");
  });

  test("splitFiling uses the board's Eligible status, and a field map without one only proposes", () => {
    const { board } = splitClient();
    const withBacklog = { ...fieldMap, statusFor: { ...fieldMap.statusFor, Eligible: "Backlog" } };
    assert.deepEqual(splitFiling(board, withBacklog), { board, optInLabel: "factory", backlogStatus: "Backlog", criteriaHeading: "Acceptance criteria" });
    assert.equal(splitFiling(board, fieldMap), undefined);
  });
});

describe("parseGitHubWebhook", () => {
  const h = (event: string) => ({ "x-github-event": event });

  test("an issue_comment created maps to comment, and one by a bot user is ignored", () => {
    const body = { action: "created", repository, issue: { number: 11 }, comment: { id: 99, body: "/approve", user: { login: "ricksu978", type: "User" } } };
    assert.deepEqual(parseGitHubWebhook(h("issue_comment"), body), { kind: "comment", externalId: "11", repo: repository.full_name, login: "ricksu978", body: "/approve", commentId: "99" });
    const own = { ...body, comment: { ...body.comment, user: { login: "ricksu978-software-factory[bot]", type: "Bot" } } };
    assert.deepEqual(parseGitHubWebhook(h("issue_comment"), own), { kind: "ignored" });
    assert.deepEqual(parseGitHubWebhook(h("issue_comment"), { ...body, action: "edited" }), { kind: "ignored" });
  });

  test("PBI 525: an issue_comment carries the time it was posted, from the comment's created_at", () => {
    const body = { action: "created", repository, issue: { number: 11 }, comment: { id: 99, body: "/approve", created_at: "2026-12-12T10:00:00Z", user: { login: "pat", type: "User" } } };
    assert.deepEqual(parseGitHubWebhook(h("issue_comment"), body),
      { kind: "comment", externalId: "11", repo: repository.full_name, login: "pat", body: "/approve", commentId: "99", postedAt: "2026-12-12T10:00:00Z" });
  });

  test("a pull_request_review submitted maps to review with the state lowercased and the author's login", () => {
    const body = { action: "submitted", repository, pull_request: { number: 5 }, review: { state: "CHANGES_REQUESTED", body: "Split it", submitted_at: "2026-11-06T01:00:00Z", user: { login: "dev", type: "User" } } };
    assert.deepEqual(parseGitHubWebhook(h("pull_request_review"), body), { kind: "review", prNumber: 5, repo: "o/r", state: "changes_requested", submittedAt: "2026-11-06T01:00:00Z", author: "dev", body: "Split it" });
    assert.equal((parseGitHubWebhook(h("pull_request_review"), { ...body, review: { ...body.review, body: null } }) as { body: string }).body, "", "GitHub sends null for no summary");
  });

  test("issues, merged and closed PRs and completed check suites map to their events", () => {
    assert.deepEqual(parseGitHubWebhook(h("issues"), { action: "labeled", repository, issue: { number: 3 } }), { kind: "item_changed", externalId: "3" });
    assert.deepEqual(parseGitHubWebhook(h("pull_request"), { action: "closed", repository, pull_request: { number: 5, merged: true, merge_commit_sha: "m1" } }), { kind: "pr_merged", prNumber: 5, repo: "o/r", mergeSha: "m1" });
    assert.deepEqual(parseGitHubWebhook(h("pull_request"), { action: "closed", repository, sender: { login: "dev" }, pull_request: { number: 5, merged: false } }), { kind: "pr_closed", prNumber: 5, repo: "o/r", by: "dev" });
    // A bot's close still maps, naming the bot, so the webhook can tell the factory's own App from any other.
    assert.deepEqual(parseGitHubWebhook(h("pull_request"), { action: "closed", repository, sender: { login: "github-actions[bot]", type: "Bot" }, pull_request: { number: 5, merged: false } }), { kind: "pr_closed", prNumber: 5, repo: "o/r", by: "github-actions[bot]" });
    assert.deepEqual(parseGitHubWebhook(h("check_suite"), { action: "completed", repository, check_suite: { head_sha: "s1" } }), { kind: "checks_completed", sha: "s1", repo: "o/r" });
  });

  test("unknown or malformed payloads are ignored and never throw", () => {
    for (const [event, body] of [["nonsense", {}], ["issue_comment", null], ["pull_request", "x"], ["issue_comment", { action: "created", issue: {} }]] as [string, unknown][]) {
      assert.deepEqual(parseGitHubWebhook(h(event), body), { kind: "ignored" });
    }
    assert.deepEqual(parseGitHubWebhook({}, undefined), { kind: "ignored" });
  });
});

describe("githubBacklog: one board read per poll (PBI 470)", () => {
  type Node = { id: string; number: number; repo: string; labels?: string[]; /** Left out of what the board's search finds. */ unlisted?: boolean };
  /** An org board of `nodes`, 100 a page, counting each page asked for, each REST call, and answering `noProject` on that page. */
  type Field = { id: string; name: string; options?: { id: string; name: string }[] };
  function pagedBoard(nodes: Node[], noProject?: { page: number; answer: unknown }, priority: () => Field[] = () => [], search?: (q: string) => unknown) {
    const written: Record<string, unknown>[] = [];
    const pages: number[] = [];
    const rest: { route: string; params: Record<string, any> }[] = [];
    const sets: string[] = [];
    const asked: string[] = [];
    const client = {
      async request(route: string, params: Record<string, any> = {}) {
        rest.push({ route, params });
        if (route.endsWith("/dependencies/blocked_by")) return { data: [{ number: 90, state: "closed" }, { number: 91, state: "open" }] };
        if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}") {
          // Issue 140 is open after a reopen; 141 to 143 are closed with a reason; the rest are closed with none.
          const reasons: Record<number, string> = { 140: "reopened", 141: "completed", 142: "not_planned", 143: "duplicate" };
          const state = params.issue_number === 140 ? "open" : "closed";
          return { data: { number: params.issue_number, state, state_reason: reasons[params.issue_number] ?? null, labels: [{ name: "factory" }, "bug"] } };
        }
        return { data: [] };
      },
      async graphql(query: string, vars: Record<string, any> = {}) {
        if (query.includes("projectV2(number")) {
          return { organization: { projectV2: { id: "P1", fields: { nodes: [{ id: "F1", name: "Status", options: [{ id: "O1", name: "Todo" }] }, ...priority()] } } } };
        }
        if (query.includes("updateProjectV2ItemFieldValue")) {
          sets.push(vars.item);
          written.push(vars);
          if (!nodes.some((x) => x.id === vars.item)) throw new Error(`Could not resolve to a node with the global id of '${vars.item}'`);
          return {};
        }
        // The board's own search. It finds an issue by its number, and others whose text names it, in any repo.
        if (query.includes("items(first: 20, query: $q)")) {
          asked.push(vars.q);
          if (search) return search(vars.q);
          const found = nodes.filter((x) => `#${x.number}` === vars.q && !x.unlisted);
          return { node: { items: { nodes: [
            { id: "draft", content: {} }, null, { id: "mentions", content: { number: 99999, repository: { nameWithOwner: "o/a" } } },
            ...found.map((x) => ({ id: x.id, content: { number: x.number, repository: { nameWithOwner: x.repo } } })),
          ].slice(0, 20) } } };
        }
        const n = vars.after ? Number(vars.after) + 1 : 1;
        pages.push(n);
        if (noProject?.page === n) return noProject.answer;
        const more = n * 100 < nodes.length;
        return { node: { items: { pageInfo: { hasNextPage: more, endCursor: more ? String(n) : null }, nodes: nodes.slice((n - 1) * 100, n * 100).map((x) => ({
          id: x.id, updatedAt: "2026-11-06T00:00:00Z", fieldValues: { nodes: [] },
          content: { number: x.number, title: "t", body: "", state: "OPEN", updatedAt: "2026-11-06T00:00:00Z", repository: { nameWithOwner: x.repo }, labels: { nodes: (x.labels ?? ["factory"]).map((name) => ({ name })) } },
        })) } } };
      },
    };
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 7, fieldMap });
    return { adapter, pages, rest, sets, written, asked };
  }
  const many = (count: number): Node[] => Array.from({ length: count }, (_, k) => ({ id: `I${k + 1}`, number: k + 1, repo: k % 2 ? "o/b" : "o/a" }));

  test("listEligible hands back every item its one read found, the unlabelled ones too", async () => {
    const { adapter, pages } = pagedBoard([...many(150), { id: "X", number: 500, repo: "o/a", labels: [] }]);
    const listed = await adapter.listEligible(null);
    assert.deepEqual(pages, [1, 2]);
    assert.equal(listed.items.length, 150);
    assert.equal(listed.board?.length, 151);
    assert.ok(listed.board?.some((i) => i.externalId === "500"));
  });

  test("openDependencies given the item's repo asks only about that issue, and counts only open blockers", async () => {
    const { adapter, pages, rest } = pagedBoard(many(150));
    assert.deepEqual(await adapter.openDependencies("131", "acme/gadgets"), ["91"]);
    assert.deepEqual(pages, []);
    assert.deepEqual(rest.map((r) => [r.params.owner, r.params.repo, r.params.issue_number]), [["acme", "gadgets", 131]]);
  });

  test("readIssue given the item's repo reads that one issue over REST, its state and labels, and pages through no board (PBI 520)", async () => {
    const { adapter, pages, rest } = pagedBoard(many(150));
    assert.deepEqual(await adapter.readIssue!("131", "acme/gadgets"), { closed: true, labels: ["factory", "bug"] });
    assert.deepEqual(pages, []);
    assert.deepEqual(rest.map((r) => [r.route, r.params.owner, r.params.repo, r.params.issue_number]), [["GET /repos/{owner}/{repo}/issues/{issue_number}", "acme", "gadgets", 131]]);
  });

  test("readIssue says how a closed issue was closed, from its state reason, and nothing for an open one (PBI 426)", async () => {
    const { adapter } = pagedBoard(many(1));
    const labels = ["factory", "bug"];
    assert.deepEqual(await adapter.readIssue!("140", "acme/gadgets"), { closed: false, labels });
    assert.deepEqual(await adapter.readIssue!("141", "acme/gadgets"), { closed: true, labels, closedAs: "completed" });
    assert.deepEqual(await adapter.readIssue!("142", "acme/gadgets"), { closed: true, labels, closedAs: "not_planned" });
    assert.deepEqual(await adapter.readIssue!("143", "acme/gadgets"), { closed: true, labels, closedAs: "duplicate" });
  });

  test("readIssue names who closed a closed issue and when, with the comments posted around the close (#879)", async () => {
    const asked: Record<string, any>[] = [];
    let comments: () => unknown = () => [{ body: "Not needed.", created_at: "2026-12-20T10:15:00Z", user: { login: "maria" } }, { created_at: "2026-12-20T10:15:01Z", user: null }];
    const client = {
      async request(route: string, params: Record<string, any> = {}) {
        if (route.endsWith("/comments")) {
          asked.push(params);
          return { data: comments() };
        }
        return { data: { number: 7, state: "closed", state_reason: "not_planned", labels: [], closed_by: { login: "maria" }, closed_at: "2026-12-20T10:15:00Z" } };
      },
      async graphql() {
        throw new Error("reads no board");
      },
    };
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 7, fieldMap });
    const close = { closed: true, labels: [], closedAs: "not_planned", closedBy: "maria", closedAt: "2026-12-20T10:15:00Z" };
    // Only a withdrawal asks for the comments, so any other read spends no request on them.
    assert.deepEqual(await adapter.readIssue!("7", "acme/gadgets"), close);
    assert.deepEqual(asked, []);
    assert.deepEqual(await adapter.readIssue!("7", "acme/gadgets", { closeComments: true }), {
      ...close, comments: [{ login: "maria", body: "Not needed.", postedAt: "2026-12-20T10:15:00Z" }, { login: "", body: "", postedAt: "2026-12-20T10:15:01Z" }],
    });
    assert.deepEqual(asked, [{ owner: "acme", repo: "gadgets", issue_number: 7, since: "2026-12-20T10:14:00.000Z", per_page: 100 }]);
    // Comments that can't be read don't hide that the issue is closed.
    comments = () => {
      throw new Error("502");
    };
    const error = console.error;
    console.error = () => {};
    try {
      assert.deepEqual(await adapter.readIssue!("7", "acme/gadgets", { closeComments: true }), close);
    } finally {
      console.error = error;
    }
  });

  test("readIssue with no repo given or known throws, and reads no board for it (PBI 520)", async () => {
    const { adapter, pages, rest } = pagedBoard(many(150));
    await assert.rejects(adapter.readIssue!("131", null), /no repo known for issue 131/);
    assert.deepEqual(pages, []);
    assert.deepEqual(rest, []);
  });

  test("after a board read, writes to an item take its repo and project item from that read, with no second one", async () => {
    const { adapter, pages, rest } = pagedBoard(many(150));
    await adapter.listEligible(null);
    await adapter.openDependencies("132");
    await adapter.claim("131");
    await adapter.setStatus("131", "Todo");
    assert.deepEqual(pages, [1, 2]);
    assert.deepEqual(rest.map((r) => `${r.params.owner}/${r.params.repo}#${r.params.issue_number}`), ["o/b#132", "o/a#131"]);
  });

  test("a status write refused for a project item the last read saw, since replaced on the board, reads the board again and writes the new one", async () => {
    const nodes = many(150);
    const { adapter, pages, sets } = pagedBoard(nodes);
    await adapter.listEligible(null);
    nodes[130] = { ...nodes[130], id: "J131" };
    await adapter.setStatus("131", "Todo");
    assert.deepEqual(sets, ["I131", "J131"]);
    assert.deepEqual(pages, [1, 2, 1, 2]);
  });

  const priorityField = (...names: string[]): Field[] => [{ id: "F2", name: "Priority", options: names.map((name) => ({ id: `P-${name}`, name })) }];

  test("the Priority options are the board's, in its order, without any that isn't a priority from 1 to 5 (#755)", async () => {
    const options = (fields: Field[]) => pagedBoard(many(1), undefined, () => fields).adapter.priorityOptions();
    assert.deepEqual(await options(priorityField("3", "1", "High", "6", " 2 ")), [3, 1, 2]);
    assert.deepEqual(await options([{ id: "F2", name: "Priority" }]), [], "a number field has no options");
    assert.deepEqual(await options([]), []);
  });

  test("setting a priority writes the option of that name to the item's Priority field (#755)", async () => {
    const { adapter, written } = pagedBoard(many(3), undefined, () => priorityField("1", "2"));
    await adapter.setPriority("2", 1);
    assert.deepEqual(written, [{ project: "P1", item: "I2", field: "F2", option: "P-1" }]);
  });

  test("a pick on a fresh adapter searches the board for the one issue and reads no page of it, and the next pick asks nothing (#755)", async () => {
    // #7 is in both repos, and the search finds other issues' items too.
    const { adapter, pages, sets, asked } = pagedBoard([...many(1500), { id: "B7", number: 7, repo: "o/b" }], undefined, () => priorityField("1", "2"));
    await adapter.setPriority("1432", 1, undefined, "o/b");
    await adapter.setPriority("1432", 2, undefined, "o/b");
    await adapter.setPriority("7", 1, undefined, "o/b");
    assert.deepEqual(sets, ["I1432", "I1432", "B7"]);
    assert.deepEqual(asked, ["#1432", "#7"]);
    assert.deepEqual(pages, []);
  });

  test("a pick on an item added to the board, or put back on it, since the last read reads no page for it (#755)", async () => {
    const nodes = many(150);
    const { adapter, pages, sets } = pagedBoard(nodes, undefined, () => priorityField("1"));
    await adapter.listEligible(null);
    nodes.push({ id: "I900", number: 900, repo: "o/a" });
    nodes[130] = { ...nodes[130], id: "J131" };
    await adapter.setPriority("900", 1, undefined, "o/a");
    await adapter.setPriority("131", 1, undefined, "o/a");
    assert.deepEqual(sets, ["I900", "I131", "J131"]);
    assert.deepEqual(pages, [1, 2]);
  });

  for (const [how, repo, node] of [
    ["with no repo known", null, {}],
    ["whose issue isn't in the repo given, as after a transfer", "o/gone", {}],
    ["the board's search doesn't find", "o/a", { unlisted: true }],
  ] as const) {
    test(`a pick on a fresh adapter for an item ${how} finds it by reading the board (#755)`, async (t) => {
      t.mock.method(console, "error", () => {});
      const nodes = many(150);
      nodes[130] = { ...nodes[130], ...node };
      const { adapter, pages, sets } = pagedBoard(nodes, undefined, () => priorityField("1"));
      await adapter.setPriority("131", 1, undefined, repo);
      assert.deepEqual(sets, ["I131"]);
      assert.deepEqual(pages, [1, 2]);
    });
  }

  for (const [how, answer] of [
    ["fails", () => { throw new Error("502"); }],
    ["answers with no project", () => ({ node: null })],
    ["still has the item GitHub refused", () => ({ node: { items: { nodes: [{ id: "I131", content: { number: 131, repository: { nameWithOwner: "o/a" } } }] } } })],
  ] as const) {
    test(`a pick on an item put back on the board reads the board when its search ${how} (#755)`, async (t) => {
      const logged = t.mock.method(console, "error", () => {});
      const nodes = many(150);
      const { adapter, pages, sets, asked } = pagedBoard(nodes, undefined, () => priorityField("1"), answer);
      await adapter.listEligible(null);
      nodes[130] = { ...nodes[130], id: "J131" };
      await adapter.setPriority("131", 1, undefined, "o/a");
      assert.deepEqual(sets, ["I131", "J131"]);
      assert.deepEqual(asked, ["#131"]);
      assert.deepEqual(pages, [1, 2, 1, 2]);
      assert.match(String(logged.mock.calls[0]?.arguments[0]), /o\/a#131.*the whole board is read for it/);
    });
  }

  test("a pick given up while the board is searched for it reads no board and writes nothing (#755)", async () => {
    const { adapter, pages, sets, asked } = pagedBoard(many(3), undefined, () => priorityField("1"));
    const giveUp = new AbortController();
    const push = asked.push.bind(asked);
    asked.push = (...items) => {
      giveUp.abort(new Error("gave up"));
      return push(...items);
    };
    // The issue isn't in the repo given, so the search finds none too.
    await assert.rejects(adapter.setPriority("2", 1, giveUp.signal, "o/gone"), /gave up/);
    assert.equal(asked.length, 1);
    assert.deepEqual(pages, []);
    assert.deepEqual(sets, []);
  });

  test("a priority the board has no option for throws and writes nothing, and the next call reads the options again (#755)", async () => {
    let fields = priorityField("1", "2");
    const { adapter, written } = pagedBoard(many(3), undefined, () => fields);
    await assert.rejects(adapter.setPriority("2", 5), /project 7 has no Priority option "5"/);
    assert.equal(written.length, 0);
    fields = priorityField("1", "2", "5");
    assert.deepEqual(await adapter.priorityOptions(), [1, 2, 5]);
    await adapter.setPriority("2", 5);
    assert.deepEqual(written.map((w) => w.option), ["P-5"]);
  });

  test("the Priority options follow the board's field as it changes, with no failed write in between (#755)", async () => {
    let fields: Field[] = [];
    const { adapter } = pagedBoard(many(3), undefined, () => fields);
    assert.deepEqual(await adapter.priorityOptions(), []);
    fields = priorityField("1", "2", "3");
    assert.deepEqual(await adapter.priorityOptions(), [1, 2, 3]);
    fields = priorityField("1", "2");
    assert.deepEqual(await adapter.priorityOptions(), [1, 2]);
  });

  test("a priority write given up while it's under way isn't tried again, and one given up before it goes isn't sent (#755)", async () => {
    const nodes = many(3);
    const { adapter, pages, sets } = pagedBoard(nodes, undefined, () => priorityField("1"));
    await adapter.listEligible(null);
    // The remembered project item is refused, which would be tried again with a fresh read.
    nodes[1] = { ...nodes[1], id: "J2" };
    const giveUp = new AbortController();
    const write = adapter.setPriority("2", 1, giveUp.signal);
    const push = sets.push.bind(sets);
    sets.push = (...items) => {
      giveUp.abort(new Error("gave up"));
      return push(...items);
    };
    await assert.rejects(write, /gave up/);
    assert.deepEqual([...sets], ["I2"]);
    assert.deepEqual(pages, [1]);
    await assert.rejects(adapter.setPriority("1", 1, giveUp.signal), /gave up/);
    assert.deepEqual([...sets], ["I2"]);
  });

  for (const [how, answer] of [["names the project as null", { node: null }], ["leaves the project out", {}]] as const) {
    for (const page of [1, 2]) {
      test(`a board page ${page} whose answer ${how} fails the read naming the board, not with a TypeError`, async () => {
        const { adapter } = pagedBoard(many(150), { page, answer });
        await assert.rejects(adapter.listEligible(null), (e: Error) => {
          assert.ok(!(e instanceof TypeError), String(e));
          assert.match(e.message, /acme project 7/);
          assert.match(e.message, /GitHub's answer had no project/);
          return true;
        });
      });
    }
  }
});

describe("githubBacklog: a deleted issue counts as closed (PBI 579)", () => {
  /** Octokit's error for GitHub answering `status`. */
  const http = (status: number, message = "x") => Object.assign(new Error(message), { name: "HttpError", status });
  /**
   * An org board whose issue read throws `issue` and whose repo read throws `repo`, or answers the repo when it's unset,
   * with Issues turned on unless `hasIssues` says otherwise.
   */
  function refusing(issue: Error, repo?: Error, hasIssues = true) {
    const rest: string[] = [];
    const client = {
      async request(route: string, params: Record<string, any> = {}) {
        rest.push(`${route} ${params.owner}/${params.repo}`);
        if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}") throw issue;
        if (route === "GET /repos/{owner}/{repo}") {
          if (repo) throw repo;
          return { data: { full_name: `${params.owner}/${params.repo}`, has_issues: hasIssues } };
        }
        return { data: {} };
      },
      async graphql() {
        return {};
      },
    };
    const adapter = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 7, fieldMap });
    return { adapter, rest };
  }

  test("an issue read that answers 410 Gone in a repo with Issues turned on says the issue was deleted, closed", async () => {
    const { adapter, rest } = refusing(http(410, "This issue was deleted"));
    assert.deepEqual(await adapter.readIssue!("131", "acme/widgets"), { closed: true, labels: [], deleted: true });
    assert.deepEqual(rest, ["GET /repos/{owner}/{repo}/issues/{issue_number} acme/widgets", "GET /repos/{owner}/{repo} acme/widgets"]);
  });

  test("an issue read that answers 410 Gone in a repo with Issues turned off throws the issue read's error", async () => {
    // GitHub answers 410 for every issue in a repo with Issues turned off, deleted or not.
    const issue = http(410, "Issues are disabled for this repo");
    const { adapter } = refusing(issue, undefined, false);
    await assert.rejects(adapter.readIssue!("131", "acme/widgets"), (e) => e === issue);
  });

  test("an issue read that answers 404 in a repo with Issues turned off throws the issue read's error", async () => {
    const issue = http(404, "Not Found");
    const { adapter } = refusing(issue, undefined, false);
    await assert.rejects(adapter.readIssue!("131", "acme/widgets"), (e) => e === issue);
  });

  test("an issue read that answers 410 Gone in a repo whose read fails throws the issue read's error", async () => {
    const issue = http(410, "This issue was deleted");
    const { adapter } = refusing(issue, http(404, "Not Found: the repo"));
    await assert.rejects(adapter.readIssue!("131", "acme/widgets"), (e) => e === issue);
  });

  test("an issue read that answers 404 in a repo that reads says the issue was deleted", async () => {
    const { adapter, rest } = refusing(http(404, "Not Found"));
    assert.deepEqual(await adapter.readIssue!("131", "acme/widgets"), { closed: true, labels: [], deleted: true });
    assert.deepEqual(rest, ["GET /repos/{owner}/{repo}/issues/{issue_number} acme/widgets", "GET /repos/{owner}/{repo} acme/widgets"]);
  });

  test("an issue read that answers 404 in a repo that answers 404 too throws the issue read's error", async () => {
    const issue = http(404, "Not Found: the issue");
    const { adapter } = refusing(issue, http(404, "Not Found: the repo"));
    await assert.rejects(adapter.readIssue!("131", "acme/widgets"), (e) => e === issue);
  });

  test("an issue read that answers 404 in a repo whose read fails any other way throws the issue read's error", async () => {
    const issue = http(404, "Not Found: the issue");
    const { adapter } = refusing(issue, http(502, "Bad Gateway"));
    await assert.rejects(adapter.readIssue!("131", "acme/widgets"), (e) => e === issue);
  });

  test("an issue read that fails any other way throws, and reads no repo", async () => {
    for (const status of [500, 502, 503, 403, 429]) {
      const issue = http(status);
      const { adapter, rest } = refusing(issue);
      await assert.rejects(adapter.readIssue!("131", "acme/widgets"), (e) => e === issue);
      assert.equal(rest.length, 1);
    }
  });
});
