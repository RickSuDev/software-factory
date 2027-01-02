import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test, type TestContext } from "node:test";
import { FakeGitHub, issueRef } from "../../features/support/workspace-github.ts";
import { fakeRepoHost } from "../adapters/fake.ts";
import type { AppLike } from "../adapters/github/repo-host.ts";
import { withTx } from "../store/db.ts";
import { claimNext, nextUp, transitionItem, upsertItem } from "../store/items.ts";
import { dbTest, startTestDb } from "../store/test-db.ts";
import { addWorkspaceRepo, changeWorkspaceSource, createWorkspace, owningWorkspace, rateLimitKeys, removeWorkspaceRepo, renameWorkspace, type WorkspaceSource } from "../store/workspaces.ts";
import { pollOnce } from "./poller.ts";
import { activity } from "../api/reads.ts";
import { activityLog } from "../api/activity.ts";
import { workspaceBacklogs, workspaces, type Workspaces } from "./workspaces.ts";

const BOARD = "https://github.com/orgs/acme/projects/7";
const USER = "00000000-0000-4000-8000-000000000447";

describe("the Workspaces' poll (#447)", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  let gh: FakeGitHub;
  let ws: Workspaces;
  let app: AppLike;
  /** Fails a request whose route or query this matches, as GitHub does now and then. */
  let broken: ((what: string) => boolean) | undefined;
  /** The Priority every item on a board has. */
  let priority: string | undefined;

  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db.stop();
  });

  beforeEach(async () => {
    await db.pool.query("truncate item, event, backlog_source, repo, workspace, workspace_repo, workspace_match cascade");
    gh = new FakeGitHub();
    broken = undefined;
    priority = undefined;
    const real = gh.app();
    app = {
      octokit: real.octokit,
      async getInstallationOctokit(id) {
        const client = (await real.getInstallationOctokit(id)) as { request: (...a: unknown[]) => unknown; graphql: (...a: unknown[]) => unknown };
        const guard = (fn: (...a: unknown[]) => unknown) => async (...a: unknown[]) => {
          if (broken?.(String(a[0]))) throw new Error("GitHub is down");
          const answer = await fn(...a) as { node?: { items?: { nodes: { fieldValues?: { nodes: unknown[] } }[] } } };
          if (priority) for (const n of answer.node?.items?.nodes ?? []) n.fieldValues?.nodes.push({ name: priority, field: { name: "Priority" } });
          return answer;
        };
        return { request: guard(client.request), graphql: guard(client.graphql) };
      },
    };
    const host = fakeRepoHost();
    for (const repo of ["acme/widgets", "acme/gadgets", "globex/gears"]) {
      host.heads.set(repo, "c1");
      host.files.set(`${repo}@c1:.factory/config.yml`, "bdd:\n  parse: p\n  run: r\n  report: x.ndjson\ncommands:\n  test: t\n  lint: l\n");
      host.files.set(`${repo}@c1:.factory/dor.md`, "- [ ] The title names an outcome.\n");
      host.files.set(`${repo}@c1:.factory/dod.md`, "- [ ] Tests pass.\n");
    }
    const judge: Parameters<typeof workspaces>[0]["judge"] = async (_item, dor) =>
      [...dor.criteria.map(({ index }) => JSON.stringify({ index, status: "passed", reason: "ok" })), JSON.stringify({ flags: [], oversized: false })].join("\n");
    ws = workspaces({ pool: db.pool, app, projectToken: null, repoHost: host, judge });
  });

  async function workspace(name: string, source: WorkspaceSource, ...repos: string[]): Promise<string> {
    const made = await createWorkspace(db.pool, USER, { name, source });
    assert.ok("id" in made, JSON.stringify(made));
    for (const repo of repos) assert.ok("id" in await addWorkspaceRepo(db.pool, USER, made.id, repo));
    return made.id;
  }
  const row = async (ref: string) => {
    const { repo, number } = issueRef(ref);
    return (await db.pool.query<{ id: string; state: string; source_id: string; board_priority: number | null }>(
      "select id, state, source_id, board_priority from item where repo = $1 and external_id = $2", [repo, String(number)])).rows;
  };
  const states = async (ref: string) => (await row(ref)).map((r) => r.state);
  const claim = () => withTx(db.pool, (c) => claimNext(c, "test", new Date()));
  const quiet = (t: TestContext) => t.mock.method(console, "error", () => {});

  test("the owner's board shows the item's status, on this repo's issue and not another's of the same number", async () => {
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/gadgets");
    gh.open("acme/widgets#12", { labels: ["factory"], board: BOARD });
    gh.open("acme/gadgets#12", { labels: ["factory"], board: BOARD });
    await ws.poll();
    const [item] = await row("acme/gadgets#12");
    const backlog = ws.backlogFor(item!.source_id)!;
    await backlog.setStatus("12", "Ready");
    assert.equal(gh.get("acme/gadgets#12").boards.get(BOARD), "Backlog", "no Workspace owns it yet, so its status stays");
    await claim();
    await backlog.setStatus("12", "In progress");
    assert.equal(gh.get("acme/gadgets#12").boards.get(BOARD), "In progress");
    assert.equal(gh.get("acme/widgets#12").boards.get(BOARD), "Backlog");
  });

  test("a status the Workspace's board has no column for, or an item taken off it, is passed over", async (t) => {
    const logged = quiet(t);
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/gadgets");
    gh.open("acme/gadgets#12", { labels: ["factory"], board: BOARD });
    await ws.poll();
    await claim();
    const backlog = ws.backlogFor((await row("acme/gadgets#12"))[0]!.source_id)!;
    await backlog.setStatus("12", "Parked");
    assert.equal(gh.get("acme/gadgets#12").boards.get(BOARD), "Backlog");
    assert.match(String(logged.mock.calls.at(-1)?.arguments[0]), /has no Status option "Parked"/);
    gh.get("acme/gadgets#12").boards.clear();
    // A backlog of its own remembers no project item, as after a restart.
    await workspaceBacklogs({ pool: db.pool, app, projectToken: null }).backlogFor((await row("acme/gadgets#12"))[0]!.source_id).setStatus("12", "Done");
    assert.match(String(logged.mock.calls.at(-1)?.arguments[0]), /no issue #12 on project 7/);
  });

  test("a board that can't be read withdraws nothing and the other Workspaces are still polled", async (t) => {
    quiet(t);
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/widgets");
    await workspace("Labels", { kind: "label", value: "widgets-team" }, "acme/widgets", "acme/gadgets");
    gh.open("acme/widgets#12", { labels: ["factory"], board: BOARD });
    await ws.poll();
    assert.deepEqual(await states("acme/widgets#12"), ["Queued"]);
    gh.open("acme/widgets#13", { labels: ["widgets-team"] });
    gh.open("acme/gadgets#14", { labels: ["widgets-team"] });
    broken = (what) => what.includes("items(first: 100");
    await ws.poll();
    await ws.poll();
    assert.deepEqual([await states("acme/widgets#12"), await states("acme/widgets#13"), await states("acme/gadgets#14")], [["Queued"], ["Queued"], ["Queued"]]);
  });

  test("a repo the App can't reach doesn't stop the poll of the others", async (t) => {
    quiet(t);
    await workspace("All", { kind: "all" }, "acme/widgets", "globex/gears");
    gh.open("acme/widgets#1", { labels: ["factory"] });
    gh.open("globex/gears#1", { labels: ["factory"] });
    const ask = app.octokit.request;
    app.octokit = { request: async (route, p) => {
      if (p?.owner === "acme") throw Object.assign(new Error("Not Found"), { status: 404 });
      return ask(route, p);
    } };
    await ws.poll();
    assert.deepEqual([await states("acme/widgets#1"), await states("globex/gears#1")], [[], ["Queued"]]);
  });

  test("an unclaimed item taken off its board is withdrawn by the second read that leaves it out, not the first", async () => {
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/widgets");
    const issue = gh.open("acme/widgets#12", { labels: ["factory"], board: BOARD });
    await ws.poll();
    issue.boards.clear();
    await ws.poll();
    assert.deepEqual(await states("acme/widgets#12"), ["Queued"]);
    issue.boards.set(BOARD, "Backlog");
    await ws.poll();
    issue.boards.clear();
    await ws.poll();
    assert.deepEqual(await states("acme/widgets#12"), ["Queued"], "a read that held it again starts the count afresh");
    await ws.poll();
    assert.deepEqual(await states("acme/widgets#12"), ["Abandoned"]);
  });

  test("an unclaimed item isn't claimable from the moment its Workspace's source changes or its repo is removed", async () => {
    const id = await workspace("Widgets", { kind: "label", value: "widgets-team" }, "acme/widgets", "acme/gadgets");
    gh.open("acme/widgets#12", { labels: ["widgets-team"] });
    gh.open("acme/gadgets#13", { labels: ["widgets-team"] });
    await ws.poll();
    assert.equal((await nextUp(db.pool, 10)).length, 2);
    await removeWorkspaceRepo(db.pool, USER, id, "ACME/widgets");
    assert.deepEqual((await nextUp(db.pool, 10)).map((i) => i.external_id), ["13"]);
    await changeWorkspaceSource(db.pool, USER, id, { kind: "label", value: "other" });
    assert.equal(await claim(), null);
    await ws.poll();
    assert.deepEqual([await states("acme/widgets#12"), await states("acme/gadgets#13")], [["Abandoned"], ["Abandoned"]]);
  });

  test("the first Workspace to match an item gets it, and no later claim moves it", async () => {
    await workspace("Widgets", { kind: "label", value: "widgets-team" }, "acme/widgets");
    gh.open("acme/widgets#12", { labels: ["widgets-team", "factory"] });
    await ws.poll();
    await workspace("Everything", { kind: "all" }, "acme/widgets");
    await ws.poll();
    const { id } = (await row("acme/widgets#12"))[0]!;
    await claim();
    assert.equal(await owningWorkspace(db.pool, id), "Widgets");
    await db.pool.query("delete from workspace_match where workspace_id = (select id from workspace where name = 'Widgets')");
    await withTx(db.pool, (c) => transitionItem(c, id, "lease_expired", { actor: "system", actorId: "test" }));
    await claim();
    assert.equal(await owningWorkspace(db.pool, id), "Widgets");
  });

  test("a label is matched in any letter case, and one with a comma in it is found too", async () => {
    await workspace("Comma", { kind: "label", value: "team: a, b" }, "acme/widgets");
    await workspace("Case", { kind: "label", value: "Widgets-Team" }, "acme/gadgets");
    gh.open("acme/widgets#1", { labels: ["team: a, b"] });
    gh.open("acme/widgets#2", { labels: ["team: a"] });
    gh.open("acme/gadgets#3", { labels: ["widgets-team"] });
    await ws.poll();
    assert.deepEqual([await states("acme/widgets#1"), await states("acme/widgets#2"), await states("acme/gadgets#3")], [["Queued"], [], ["Queued"]]);
  });

  test("an item's priority is its board's Priority, whichever Workspace matched it first", async () => {
    priority = "1";
    await workspace("Labels", { kind: "label", value: "widgets-team" }, "acme/widgets");
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/widgets");
    gh.open("acme/widgets#12", { labels: ["factory", "widgets-team"], board: BOARD });
    await ws.poll();
    assert.equal((await row("acme/widgets#12"))[0]!.board_priority, 1);
  });

  test("a board read that fails, or leaves an issue out, leaves the stored Priority, and one that gives none makes it 3", async (t) => {
    quiet(t);
    priority = "1";
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/widgets");
    await workspace("Labels", { kind: "label", value: "widgets-team" }, "acme/widgets");
    // #12 is unclaimed and both match it, and #13 is claimed and the board's alone.
    const both = gh.open("acme/widgets#12", { labels: ["factory", "widgets-team"], board: BOARD });
    await ws.poll();
    const mine = gh.open("acme/widgets#13", { labels: ["factory"], board: BOARD });
    await db.pool.query("update item set held = true");
    await ws.poll();
    assert.ok(await claim());
    const stored = async () => [...await row("acme/widgets#12"), ...await row("acme/widgets#13")].map((r) => r.board_priority);
    assert.deepEqual(await stored(), [1, 1]);
    broken = (what) => what.includes("items(first: 100");
    await ws.poll();
    assert.deepEqual(await stored(), [1, 1], "a failed read");
    broken = undefined;
    for (const i of [both, mine]) i.boards.clear();
    await ws.poll();
    assert.deepEqual(await stored(), [1, 1], "a read that left both out once");
    for (const i of [both, mine]) i.boards.set(BOARD, "Backlog");
    priority = undefined;
    await ws.poll();
    assert.deepEqual(await stored(), [3, 3], "a board whose Priority is empty");
  });

  test("an item that has left its board for good has no Priority, so it counts as 3", async () => {
    priority = "1";
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/widgets");
    await workspace("Labels", { kind: "label", value: "widgets-team" }, "acme/widgets");
    const issue = gh.open("acme/widgets#12", { labels: ["factory", "widgets-team"], board: BOARD });
    await ws.poll();
    issue.boards.clear();
    await ws.poll();
    await ws.poll();
    assert.equal((await row("acme/widgets#12"))[0]!.board_priority, 3);
  });

  test("an owned item whose owner's label is off is withdrawn once, though another Workspace matches it", async () => {
    await workspace("Widgets", { kind: "label", value: "widgets-team" }, "acme/widgets");
    const issue = gh.open("acme/widgets#12", { labels: ["widgets-team", "factory"] });
    await ws.poll();
    await workspace("Everything", { kind: "all" }, "acme/widgets");
    const { id } = (await row("acme/widgets#12"))[0]!;
    await claim();
    await withTx(db.pool, (c) => transitionItem(c, id, "rules_edited", { actor: "system", actorId: "test" }));
    gh.label(issue, "widgets-team", false, "a-person");
    for (let i = 0; i < 3; i++) await ws.poll();
    const moves = (await db.pool.query<{ event: string }>(
      "select payload->>'event' as event from event where item_id = $1 and kind = 'transition' order by at, id", [id])).rows.map((r) => r.event);
    assert.deepEqual(moves.slice(moves.indexOf("rules_edited")), ["rules_edited", "withdrawn"]);
    gh.label(issue, "widgets-team", true, "a-person");
    await ws.poll();
    assert.notDeepEqual(await states("acme/widgets#12"), ["Abandoned"], "its owner's label brings it back");
  });

  test("a claim whose item's last match goes after it was picked claims nothing", async () => {
    const workspaceId = await workspace("All", { kind: "all" }, "acme/widgets");
    gh.open("acme/widgets#12", { labels: ["factory"] });
    await ws.poll();
    const got = await withTx(db.pool, (c) => {
      let picked = false;
      const slow = new Proxy(c, { get: (t, k) => k !== "query" ? Reflect.get(t, k) : async (...a: unknown[]) => {
        const answer = await (t.query as (...a: unknown[]) => Promise<unknown>)(...a);
        if (!picked) {
          picked = true;
          await removeWorkspaceRepo(db.pool, USER, workspaceId, "acme/widgets");
        }
        return answer;
      } });
      return claimNext(slow, "test", new Date());
    });
    assert.equal(got, null);
    assert.deepEqual(await states("acme/widgets#12"), ["Queued"]);
    assert.equal((await db.pool.query("select 1 from run")).rowCount, 0);
  });

  test("a board is read again once the App has a new installation on its org", async (t) => {
    quiet(t);
    const [ask, client, old] = [app.octokit.request, app.getInstallationOctokit, gh.installation("acme")];
    // Once installed anew, every call on the old installation fails, one through a client made before included.
    let current = old;
    app.octokit = { request: async (route, p) => {
      const answer = await ask(route, p) as { data: { id: number } };
      return route.endsWith("/installation") ? { data: { ...answer.data, id: current } } : answer;
    } };
    app.getInstallationOctokit = async (id) => {
      const real = await client(old) as Record<"request" | "graphql", (...a: unknown[]) => unknown>;
      const live = (fn: (...a: unknown[]) => unknown) => async (...a: unknown[]) => {
        if (id !== current) throw Object.assign(new Error("Not Found"), { status: 404 });
        return fn(...a);
      };
      return { request: live(real.request), graphql: live(real.graphql) };
    };
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/widgets");
    gh.open("acme/widgets#12", { labels: ["factory"], board: BOARD });
    await ws.poll();
    assert.deepEqual(await states("acme/widgets#12"), ["Queued"]);
    current = 900;
    gh.open("acme/widgets#13", { labels: ["factory"], board: BOARD });
    await ws.poll();
    await ws.poll();
    assert.deepEqual(await states("acme/widgets#13"), ["Queued"]);
  });

  test("Activity says who changed a Workspace, and what from and to", async () => {
    const id = await workspace("Widgets", { kind: "all" }, "acme/widgets");
    await changeWorkspaceSource(db.pool, USER, id, { kind: "label", value: "w" });
    await renameWorkspace(db.pool, USER, id, "Gadgets");
    await removeWorkspaceRepo(db.pool, USER, id, "acme/widgets");
    const rows = activityLog(await activity(db.pool)).reverse();
    assert.ok(rows.every((r) => r.kind === "workspace" && r.actor === USER));
    assert.deepEqual(rows.map((r) => [r.change, r.workspace, r.from, r.to]), [
      ["create", "Widgets", null, "every issue labelled factory"],
      ["add-repo", "Widgets", null, "acme/widgets"],
      ["source", "Widgets", "every issue labelled factory", 'the label "w"'],
      ["rename", "Gadgets", "Widgets", "Gadgets"],
      ["remove-repo", "Gadgets", "acme/widgets", null],
    ]);
  });

  test("the budgets a tick keeps to are every repo's installation and every user board's token", async () => {
    await workspace("Org board", { kind: "board", value: BOARD }, "acme/widgets", "globex/gears");
    await workspace("User board", { kind: "board", value: "https://github.com/users/olga/projects/3" }, "acme/widgets");
    await ws.poll();
    assert.deepEqual(await rateLimitKeys(db.pool), {
      installations: [String(gh.installation("acme")), String(gh.installation("globex"))].sort(), boards: ["board:olga"],
    });
  });

  test("the board of config/sources.yml takes no issue a Workspace's repo has an item for", async () => {
    await workspace("All", { kind: "all" }, "acme/widgets");
    gh.open("acme/widgets#12", { labels: ["factory"] });
    await ws.poll();
    const sourceId = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('github', $1) returning id", [BOARD])).rows[0]!.id;
    const repoItem = await ws.backlogFor((await row("acme/widgets#12"))[0]!.source_id)!.getItem("12");
    const other = { ...repoItem!, externalId: "13" };
    const adapter = { listEligible: async () => ({ items: [repoItem!, other], cursor: "" }), getItem: async () => other, openDependencies: async () => [] };
    await pollOnce({ pool: db.pool, adapter: adapter as never, repoHost: fakeRepoHost(), judge: async () => "", sourceId });
    assert.equal((await row("acme/widgets#12")).length, 1);
    assert.equal((await row("acme/widgets#13")).length, 1);
  });

  test("a bug item it files carries the label of the repo's Workspace, and goes on its board", async () => {
    await workspace("Board team", { kind: "board", value: BOARD }, "acme/widgets");
    await workspace("Labels", { kind: "label", value: "gadgets-team" }, "acme/gadgets");
    gh.open("acme/widgets#1", { labels: ["factory"], board: BOARD });
    gh.open("acme/gadgets#1", { labels: ["gadgets-team"] });
    await ws.poll();
    const filed: Record<string, unknown>[] = [];
    const installation = app.getInstallationOctokit;
    app.getInstallationOctokit = async (id) => {
      const client = (await installation(id)) as { request: (route: string, p: Record<string, unknown>) => Promise<unknown>; graphql: unknown };
      return { ...client, request: async (route: string, p: Record<string, unknown>) => {
        if (route !== "POST /repos/{owner}/{repo}/issues") return client.request(route, p);
        filed.push(p);
        const i = gh.open(`${String(p.owner)}/${String(p.repo)}#50`, { labels: p.labels as string[] });
        return { data: { id: 50, node_id: `I_${i.repo}#50`, number: 50, title: i.title, html_url: "u" } };
      } };
    };
    const backlogs = workspaceBacklogs({ pool: db.pool, app, projectToken: null });
    for (const repo of ["acme/widgets", "acme/gadgets"]) {
      const source = (await row(`${repo}#1`))[0]!.source_id;
      assert.equal(await backlogs.backlogFor(source).fileItem({ title: "Main is red", body: "b", labels: ["bug"], repo }, "k"), "50");
    }
    assert.deepEqual(filed.map((p) => p.labels), [["bug", "factory"], ["bug", "gadgets-team"]]);
    assert.equal(gh.get("acme/widgets#50").boards.get(BOARD), "Backlog");
  });

  test("a process that polls nothing reaches a source made after it started, and no other source", async () => {
    const other = workspaceBacklogs({ pool: db.pool, app, projectToken: null });
    await workspace("All", { kind: "all" }, "acme/widgets");
    gh.open("acme/widgets#12", { labels: ["factory"] });
    await ws.poll();
    const source = (await row("acme/widgets#12"))[0]!.source_id;
    assert.equal((await other.backlogFor(source).getItem("12"))?.repo, "acme/widgets");
    await assert.rejects(other.backlogFor(USER).getItem("12"), /no backlog source/);
    const restarted = workspaces({ pool: db.pool, app, projectToken: null, repoHost: fakeRepoHost(), judge: async () => "" });
    assert.equal(restarted.backlogFor(source), undefined);
    await restarted.load!();
    assert.equal((await restarted.backlogFor(source)!.getItem("12"))?.title, "Issue acme/widgets#12");
  });

  test("the poll keeps the repo's installation and the App's own login", async () => {
    await workspace("All", { kind: "all" }, "globex/gears");
    await ws.poll();
    assert.deepEqual((await db.pool.query("select installation_id::int as installation, trusted_bot from repo")).rows, [{ installation: gh.installation("globex"), trusted_bot: "factory[bot]" }]);
  });

  test("an item no poll of a Workspace made is claimed as before", async () => {
    const source = (await db.pool.query<{ id: string }>("insert into backlog_source (adapter, url) values ('github', $1) returning id", [BOARD])).rows[0]!.id;
    const id = await upsertItem(db.pool, { sourceId: source, externalId: "1", title: "t", repo: "acme/widgets" });
    await db.pool.query("update item set state = 'Queued' where id = $1", [id]);
    assert.equal((await claim())?.itemId, id);
    assert.equal(await owningWorkspace(db.pool, id), null);
  });
});
