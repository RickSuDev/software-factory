// Step definitions for features/pbi-447-manage-workspaces.feature and features/pbi-447-workspaces-take-pbis.feature.
//
// They run the factory in this process: the orchestrator API (apiApp), the SPA's own pages drawn from what it answers,
// the worker's poll of the Workspaces, the scheduler's tick and the outbox, on PBI 8's shared test database.
// features/support/workspace-github.ts stands in for GitHub, and src/adapters/fake.ts for its PRs and files.
//
// The contract these steps read, which the code follows:
// - web/src/forms.ts's submitWorkspace sends each WorkspaceChange (web/src/api.ts). The page shows the message it
//   answers with for a change the factory turned down. An empty field goes to the factory, whose message says what's wrong.
// - The API takes them as POST /v1/workspaces { name, source }, and under /v1/workspaces/{id}: POST /name { name },
//   /source { source }, /repos { repo } and /repos/remove { repo }. Anyone but an owner gets 403 { error }.
// - GET /v1/configuration also answers `workspaces` and `canChangeWorkspaces`.
// - The Configuration page's "Workspaces" section, an <h2> and what follows it, holds one <tr data-workspace="{id}"> per
//   Workspace: its name in the <th>, its source in the first <td>, and one <li> per repo. An owner's forms are each a
//   <form data-change="{WorkspaceChange's change}">, with the fields `name`, `source` and `value`, or `repo`, and a field
//   `workspace` holding the id on all but "create".
// - An item's page says "Workspace: {name}" in a <p> of its own once a Workspace owns the item.
// - src/watcher/workspaces.ts's workspaces() is the poll, and the worker calls it on each board poll's interval when it's
//   given one as `workspaces`.
//
// A Given or When that finds the factory short of what the scenario needs keeps why in `trouble`, and the next Then
// fails on it.
import { After, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { githubBacklog, type FieldMap } from "../../src/adapters/github/backlog.ts";
import { fakeRepoHost } from "../../src/adapters/fake.ts";
import type { BacklogAdapter } from "../../src/adapters/types.ts";
import { apiApp } from "../../src/api/main.ts";
import { fakeClock, type FakeClock } from "../../src/clock.ts";
import { tick } from "../../src/scheduler/scheduler.ts";
import { withTx } from "../../src/store/db.ts";
import { transitionItem } from "../../src/store/items.ts";
import { pollOnce, POLL_INTERVAL_MS } from "../../src/watcher/poller.ts";
import { workspaces, type Workspaces } from "../../src/watcher/workspaces.ts";
import { startWorker, type Worker } from "../../src/worker/main.ts";
import { workOutbox } from "../../src/worker/outbox.ts";
import type { Call, ConfigurationData, Submitted, WorkspaceChange, WorkspaceSource } from "../../web/src/api.ts";
import { submitWorkspace } from "../../web/src/forms.ts";
import { callApi, renderPage, TEST_AUDIENCE, TEST_ISSUER, testBearer, type Answer } from "../support/split-services.ts";
import { FakeGitHub, issueRef } from "../support/workspace-github.ts";
import { baseFiles } from "./pbi-12.steps.ts";
import { all, parse, text, type El } from "./pbi-279.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const LABEL = "factory";
const OWNER = "olga";
const SECRET = "pbi-447-secret";
const CONTROL = "http://control.test";
const SOP = "0.1.0";
/** Wider than any scenario here, so the factory has a free WIP slot for each item. */
const SLOTS = 1000;
const NOBODY = "00000000-0000-0000-0000-000000000000";

const fieldMap: FieldMap = {
  acceptanceCriteriaHeading: "Acceptance criteria", statusField: "Status", optInLabel: LABEL, sprintField: null, readinessFields: [],
  statusFor: {
    Eligible: "Backlog", NotReady: "Backlog", Queued: "Ready", InProgress: "In progress", SignOff: "In progress", NeedsInput: "In progress",
    InReview: "In review", FeatureChangeRequest: "In review", Accepted: "In review", Done: "Done", Failed: "Backlog", Abandoned: "Backlog", Split: null,
  },
};

type Ctx = {
  gh: FakeGitHub;
  host: ReturnType<typeof fakeRepoHost>;
  api: ReturnType<typeof apiApp>;
  workspaces: Workspaces;
  /** How many times the Workspaces were polled. */
  polls: number;
  /** The board the sources file names, with its source's id. */
  file?: { id: string; adapter: BacklogAdapter };
  /** What the Givens gave each Workspace as its source, by name. */
  sources: Map<string, WorkspaceSource>;
  /** The ITEM_ID of each cell the scheduler started, in order. */
  started: string[];
  /** What the factory did with the last change sent from the page. */
  change?: Submitted<ConfigurationData>;
  /** What the API answered the last request sent without the page. */
  refused?: Answer;
  /** The Configuration page each person last opened. */
  opened: Map<string, string>;
  worker?: { running: Worker; clock: FakeClock };
  trouble: string[];
};

const pool = () => need().pool;

function ctx(world: object): Ctx {
  const c = (world as { pbi447?: Ctx }).pbi447;
  assert.ok(c, "the scenario set up no factory");
  return c;
}

/** The factory as the scenario's Givens and Whens left it, for a Then. */
function settled(world: object): Ctx {
  const c = ctx(world);
  assert.deepEqual(c.trouble, [], "the factory didn't do what the steps before this one needed");
  return c;
}

const quoted = (list: string) => [...list.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
const sorted = (list: string[]) => [...list].sort();

// ---- the factory ----

Given("a factory on a fake GitHub that holds no Workspace", long, async function () {
  await testDb();
  // The tables that hold the Workspaces go too, whatever they're called, so no scenario sees another's.
  const own = (await pool().query<{ name: string }>(
    "select quote_ident(table_name) as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name like '%workspace%'",
  )).rows.map((r) => r.name);
  await pool().query(`truncate ${["item", "event", "backlog_source", "repo", '"user"', "override", ...own].join(", ")} cascade`);
  await pool().query("update wip_policy set mode = 'fixed', current_wip = $1, wip_max = $1, review_capacity = $1, usage_paused_until = null", [SLOTS]);

  const gh = new FakeGitHub();
  const host = fakeRepoHost();
  const real = workspaces({ pool: pool(), app: gh.app(), projectToken: null, repoHost: host, judge });
  const c: Ctx = {
    gh, host, polls: 0, sources: new Map(), started: [], opened: new Map(), trouble: [],
    workspaces: {
      async poll() {
        await real.poll();
        c.polls++;
      },
      backlogFor: (id) => real.backlogFor(id),
    },
    api: apiApp({
      pool: pool(), issuer: TEST_ISSUER, audience: TEST_AUDIENCE, webhookSecret: "unused", readBlob: async () => null, env: {}, verify: testBearer,
    }),
  };
  (this as { pbi447?: Ctx }).pbi447 = c;
  // PBI 583's "a person closes issue" closes this GitHub's.
  (this as { closeIssue?: (ref: string) => void }).closeIssue = (ref) => gh.setClosed(gh.get(ref), true);
  for (const repo of ["acme/widgets", "acme/gadgets"]) files(c, repo);
  await person(OWNER, "owner");
});

After({ tags: "@pbi-447", ...long }, async function () {
  const c = (this as { pbi447?: Ctx }).pbi447;
  await c?.worker?.running.stop();
  await c?.api.close();
});

/** Every line of the Definition of Ready passes. */
const judge: Parameters<typeof workspaces>[0]["judge"] = async (_item, dor) =>
  [...dor.criteria.map(({ index }) => JSON.stringify({ index, status: "passed", reason: "passed" })), JSON.stringify({ flags: [], oversized: false })].join("\n");

/** Gives `repo` its .factory files on the fake repo host. */
function files(c: Ctx, repo: string): void {
  for (const [path, body] of Object.entries(baseFiles)) c.host.files.set(`${repo}@c1:${path}`, body);
  c.host.heads.set(repo, "c1");
}

async function person(name: string, role: "owner" | "operator" | "viewer"): Promise<void> {
  await pool().query(
    `insert into "user" (issuer, subject, role) values ($1, $2, $3) on conflict on constraint user_issuer_subject do update set role = excluded.role`,
    [TEST_ISSUER, name, role],
  );
}

Given("{string} the owner, {string} the operator and {string} the viewer can each sign in to it", long, async function (owner: string, operator: string, viewer: string) {
  await person(owner, "owner");
  await person(operator, "operator");
  await person(viewer, "viewer");
});

Given(/^the readiness judge passes every issue of the repos ("[^"]+", "[^"]+" and "[^"]+")$/, function (repos: string) {
  for (const repo of quoted(repos)) files(ctx(this), repo);
});

Given("the factory has never held the repo {string}", long, async function (repo: string) {
  const held = await pool().query("select 1 from repo where lower(url) = lower($1)", [`https://github.com/${repo}`]);
  assert.equal(held.rowCount, 0, `the factory holds ${repo}`);
});

Given("the repo {string} has its .factory files, and the readiness judge passes every line", function (repo: string) {
  files(ctx(this), repo);
});

// ---- the Configuration page ----

const request = (c: Ctx, who: string, method: string, path: string, body?: unknown) => callApi(c.api.app, pool(), who, method, path, body);

/** The SPA's call as `who`: what the BFF forwards to the API. */
const callAs = (c: Ctx, who: string): Call => async (path, init) => {
  const body = typeof init?.body === "string" ? JSON.parse(init.body) as unknown : undefined;
  const r = await request(c, who, init?.method ?? "GET", path.replace(/^\/bff\/v1\//, "/v1/"), body);
  return new Response(r.text, { status: r.status, headers: { "content-type": "application/json" } });
};

async function configuration(c: Ctx, who: string): Promise<ConfigurationData> {
  const r = await request(c, who, "GET", "/v1/configuration");
  assert.equal(r.status, 200, `GET /v1/configuration answered ${who} with ${r.status}: ${r.text.slice(0, 300)}`);
  return r.json as ConfigurationData;
}

async function openConfiguration(c: Ctx, who: string): Promise<string> {
  const html = await renderPage("configuration", await configuration(c, who));
  c.opened.set(who, html);
  return html;
}

/** What follows the page's <h2> `name`, up to the next <h2>, or undefined when the page has none. */
function findSection(html: string, name: string): El | undefined {
  for (const part of html.split(/<h2\b[^>]*>/i).slice(1)) {
    const end = part.search(/<\/h2>/i);
    if (text(parse(part.slice(0, end))) === name) return parse(part.slice(end + 5));
  }
  return undefined;
}

function section(html: string, name: string): El {
  const found = findSection(html, name);
  assert.ok(found, `the Configuration page has no "${name}" section`);
  return found;
}

/** An element without the forms and buttons inside it, which an owner sees beside what a Workspace holds. */
const withoutForms = (e: El): El => ({
  ...e, children: e.children.flatMap((k): (El | string)[] => typeof k === "string" ? [k] : k.tag === "form" || k.tag === "button" ? [] : [withoutForms(k)]),
});

type Listed = { id: string; name: string; source: string; repos: string[] };

function listed(html: string): Listed[] {
  return all(section(html, "Workspaces")).filter((e) => e.tag === "tr" && e.attrs["data-workspace"] !== undefined).map((tr) => {
    const row = all(withoutForms(tr));
    const first = (tag: string) => {
      const e = row.find((x) => x.tag === tag);
      assert.ok(e, `a Workspace's row has no <${tag}>: ${text(tr)}`);
      return text(e);
    };
    return { id: tr.attrs["data-workspace"]!, name: first("th"), source: first("td"), repos: row.filter((e) => e.tag === "li").map(text) };
  });
}

/** The Workspaces as the owner's Configuration page lists them now. */
const shown = async (c: Ctx) => listed(await openConfiguration(c, OWNER));

function named(list: Listed[], name: string): Listed {
  const found = list.filter((w) => w.name === name);
  assert.equal(found.length, 1, `the page lists ${found.length} Workspaces named "${name}"; it lists: ${list.map((w) => w.name).join(", ") || "none"}`);
  return found[0]!;
}

/** The id of the Workspace `name`, or undefined with the trouble kept, when the factory holds none. */
async function idOf(c: Ctx, name: string): Promise<string | undefined> {
  const id = (await configuration(c, OWNER)).workspaces?.find((w) => w.name === name)?.id;
  if (!id) c.trouble.push(`the factory holds no Workspace "${name}"`);
  return id;
}

// ---- changing a Workspace ----

/** `board "<address>"`, `label "<label>"` or `all labelled`, as a step writes a PBI source. */
const SOURCE = `(board "[^"]*"|label "[^"]*"|all labelled)`;

function sourceOf(words: string): WorkspaceSource {
  if (words === "all labelled") return { kind: "all" };
  const m = /^(board|label) "([^"]*)"$/.exec(words);
  assert.ok(m, `"${words}" is no PBI source`);
  return { kind: m[1] as "board" | "label", value: m[2]! };
}

const FIELDS: Record<WorkspaceChange["change"], string[]> = {
  create: ["name", "source", "value"], rename: ["workspace", "name"], source: ["workspace", "source", "value"],
  "add-repo": ["workspace", "repo"], "remove-repo": ["workspace", "repo"],
};

/** Why `who`'s Configuration page has no form that makes `change`, or undefined when it has one. */
async function missingForm(c: Ctx, who: string, change: WorkspaceChange): Promise<string | undefined> {
  const s = findSection(await openConfiguration(c, who), "Workspaces");
  if (!s) return `the Configuration page shows ${who} no "Workspaces" section`;
  const forms = all(s).filter((e) => e.tag === "form" && e.attrs["data-change"] === change.change).filter((f) => {
    const field = (name: string) => all(f).find((e) => ["input", "select"].includes(e.tag) && e.attrs.name === name);
    return FIELDS[change.change].every((name) => field(name) !== undefined)
      && (change.change === "create" || field("workspace")!.attrs.value === change.workspace)
      && (change.change !== "remove-repo" || field("repo")!.attrs.value === change.repo);
  });
  return forms.length > 0 ? undefined : `the Configuration page offers ${who} no form to ${change.change} ${JSON.stringify(change)}`;
}

/** Sends `change` from `who`'s Configuration page, and keeps what came of it. */
async function change(c: Ctx, who: string, what: WorkspaceChange): Promise<void> {
  const missing = await missingForm(c, who, what);
  if (missing) c.trouble.push(missing);
  c.change = await submitWorkspace(callAs(c, who), what);
}

/** Sends `change` as the owner, for a step that needs the factory to take it. */
async function mustChange(c: Ctx, what: WorkspaceChange): Promise<void> {
  const r = await submitWorkspace(callAs(c, OWNER), what);
  if (r.outcome !== "accepted") c.trouble.push(`the factory didn't take ${JSON.stringify(what)}: ${r.outcome === "failed" ? r.message : `${r.field} is empty`}`);
}

async function addRepos(c: Ctx, name: string, repos: string[]): Promise<void> {
  if (repos.length === 0) return;
  const workspace = await idOf(c, name);
  if (workspace) for (const repo of repos) await mustChange(c, { change: "add-repo", workspace, repo });
}

Given(new RegExp(`^the Workspace "([^"]+)" has the PBI source ${SOURCE}(?: and the repos? ("[^"]+"(?: and "[^"]+")?))?$`), long, async function (name: string, source: string, repos?: string) {
  const c = ctx(this);
  c.sources.set(name, sourceOf(source));
  await mustChange(c, { change: "create", name, source: sourceOf(source) });
  await addRepos(c, name, quoted(repos ?? ""));
});

When(new RegExp(`^"([^"]+)" creates the Workspace "([^"]*)" with the PBI source ${SOURCE}$`), long, async function (who: string, name: string, source: string) {
  await change(ctx(this), who, { change: "create", name, source: sourceOf(source) });
});

When(new RegExp(`^"([^"]+)" the owner creates the Workspace "([^"]+)" with the PBI source ${SOURCE} and the repo "([^"]+)"$`), long, async function (who: string, name: string, source: string, repo: string) {
  const c = ctx(this);
  await person(who, "owner");
  await change(c, who, { change: "create", name, source: sourceOf(source) });
  await addRepos(c, name, [repo]);
});

When(/^"([^"]+)"(?: the owner)? renames the Workspace "([^"]+)" to "([^"]*)"$/, long, async function (who: string, from: string, name: string) {
  const c = ctx(this);
  const workspace = await idOf(c, from);
  if (workspace) await change(c, who, { change: "rename", workspace, name });
});

When(new RegExp(`^"([^"]+)"(?: the owner)? changes the PBI source of the Workspace "([^"]+)" to ${SOURCE}$`), long, async function (who: string, name: string, source: string) {
  const c = ctx(this);
  const workspace = await idOf(c, name);
  if (workspace) await change(c, who, { change: "source", workspace, source: sourceOf(source) });
});

When(/^"([^"]+)" (adds|removes) the repo "([^"]*)" (?:to|from) the Workspace "([^"]+)"$/, long, async function (who: string, verb: string, repo: string, name: string) {
  const c = ctx(this);
  const workspace = await idOf(c, name);
  if (workspace) await change(c, who, { change: verb === "adds" ? "add-repo" : "remove-repo", workspace, repo });
});

/** The path and body of a change named as a scenario's outline names it. */
async function requestFor(c: Ctx, what: string): Promise<[path: string, body: unknown]> {
  const at = async (name: string) => `/v1/workspaces/${(await idOf(c, name)) ?? NOBODY}`;
  let m: RegExpExecArray | null;
  if ((m = /^create the Workspace "([^"]+)"$/.exec(what))) return ["/v1/workspaces", { name: m[1], source: { kind: "all" } }];
  if ((m = /^rename the Workspace "([^"]+)" to "([^"]+)"$/.exec(what))) return [`${await at(m[1]!)}/name`, { name: m[2] }];
  if ((m = /^change the PBI source of the Workspace "([^"]+)"$/.exec(what))) return [`${await at(m[1]!)}/source`, { source: { kind: "all" } }];
  if ((m = /^add the repo "([^"]+)" to the Workspace "([^"]+)"$/.exec(what))) return [`${await at(m[2]!)}/repos`, { repo: m[1] }];
  if ((m = /^remove the repo "([^"]+)" from the Workspace "([^"]+)"$/.exec(what))) return [`${await at(m[2]!)}/repos/remove`, { repo: m[1] }];
  throw new Error(`no request is known to ${what}`);
}

When(/^"([^"]+)" sends the factory a request to (.+), without using the page$/, long, async function (who: string, what: string) {
  const c = ctx(this);
  const [path, body] = await requestFor(c, what);
  c.refused = await request(c, who, "POST", path, body);
});

Then(/^the Workspace change is turned down with the message "(.+)"$/, function (message: string) {
  assert.deepEqual(settled(this).change, { outcome: "failed", message });
});

Then("the Workspace request is refused with status {int} and the message {string}", function (status: number, message: string) {
  const r = settled(this).refused;
  assert.ok(r, "no request was sent");
  assert.equal(r.status, status, `the API answered ${r.status}: ${r.text.slice(0, 300)}`);
  assert.equal((r.json as { error?: unknown }).error, message);
});

// ---- what the Configuration page shows ----

Then("the Configuration page lists the Workspace {string} with the PBI source {string}", long, async function (name: string, source: string) {
  assert.equal(named(await shown(settled(this)), name).source, source);
});

Then("the Configuration page lists only the Workspace {string}", long, async function (name: string) {
  assert.deepEqual((await shown(settled(this))).map((w) => w.name), [name]);
});

Then("the Configuration page lists no Workspace {string}", long, async function (name: string) {
  assert.ok(!(await shown(settled(this))).some((w) => w.name === name), `the page lists a Workspace "${name}"`);
});

Then("the Workspace {string} is listed with no repo", long, async function (name: string) {
  assert.deepEqual(named(await shown(settled(this)), name).repos, []);
});

Then("the Workspace {string} is listed with the repo {string}", long, async function (name: string, repo: string) {
  const { repos } = named(await shown(settled(this)), name);
  assert.ok(repos.includes(repo), `"${name}" is listed with: ${repos.join(", ") || "no repo"}`);
});

Then(/^the Workspace "([^"]+)" is listed with exactly the repos? ("[^"]+"(?: and "[^"]+")?)$/, long, async function (name: string, repos: string) {
  assert.deepEqual(sorted(named(await shown(settled(this)), name).repos), sorted(quoted(repos)));
});

Then("the Workspace {string} is listed with the PBI source {string} and only the repo {string}", long, async function (name: string, source: string, repo: string) {
  const w = named(await shown(settled(this)), name);
  assert.deepEqual({ source: w.source, repos: w.repos }, { source, repos: [repo] });
});

When(/^"([^"]+)" opens the Configuration page to see the (?:Workspaces|Global settings)$/, long, async function (who: string) {
  const c = ctx(this);
  const page = await openConfiguration(c, who);
  // PBI 132's "the ... section says ..." reads the page this step opened.
  (this as { pbi132?: unknown }).pbi132 = { checks: [], items: new Map(), status: 200, page };
});

function pageOf(c: Ctx, who: string): string {
  const html = c.opened.get(who);
  assert.ok(html, `${who} hasn't opened the Configuration page`);
  return html;
}

/** The fields, forms and buttons among `elements`. */
const controls = (elements: El[]) => elements
  .filter((e) => ["input", "select", "textarea", "form", "button"].includes(e.tag) || e.attrs.role === "button").map((e) => `<${e.tag}> ${text(e)}`.trim());

Then("{string} sees the Workspace {string} with the PBI source {string} and the repo {string}", function (who: string, name: string, source: string, repo: string) {
  const w = named(listed(pageOf(settled(this), who)), name);
  assert.deepEqual({ source: w.source, repos: w.repos }, { source, repos: [repo] });
});

Then("{string} sees no field, form or button that creates or changes a Workspace", function (who: string) {
  const html = pageOf(settled(this), who);
  assert.deepEqual(controls(all(section(html, "Workspaces"))), []);
  assert.deepEqual(all(parse(html)).filter((e) => e.attrs["data-change"] !== undefined).map((e) => e.attrs["data-change"]), []);
});

Then("the {string} section has no field, form or button", function (name: string) {
  const pages = [...settled(this).opened.values()];
  assert.ok(pages.length > 0, "nobody opened the Configuration page");
  for (const html of pages) assert.deepEqual(controls(all(section(html, name))), []);
});

// ---- the issues on GitHub ----

Given(/^issue "([^"]+)" is open(?:ed)? with the labels? ("[^"]+"(?: and "[^"]+")?)$/, function (ref: string, labels: string) {
  ctx(this).gh.open(ref, { labels: quoted(labels) });
});

Given(/^these (open|closed) issues carry (?:the label "([^"]+)"|no label) and are on (?:the board "([^"]+)"|no board):$/, function (state: string, label: string | undefined, board: string | undefined, table: DataTable) {
  const { gh } = ctx(this);
  for (const [ref] of table.raw()) gh.open(ref!, { labels: label ? [label] : [], closed: state === "closed", ...(board ? { board } : {}) });
});

Given("pull request {string} is open with the label {string}", function (ref: string, label: string) {
  ctx(this).gh.open(ref, { labels: [label], pullRequest: true });
});

Given("the repo {string} has {int} open issues with the label {string}, which GitHub lists 100 to a page", function (repo: string, count: number, label: string) {
  const { gh } = ctx(this);
  for (let n = 1; n <= count; n++) gh.open(`${repo}#${n}`, { labels: [label] });
});

Given("issue {string} also carries the label {string}", function (ref: string, label: string) {
  const { gh } = ctx(this);
  gh.label(gh.get(ref), label, true, "a-person");
});

Given("issue {string} also carries the label {string} and has the status {string} on the board {string}", function (ref: string, label: string, status: string, board: string) {
  const { gh } = ctx(this);
  gh.label(gh.get(ref), label, true, "a-person");
  gh.setBoard(gh.get(ref), board, status);
});

When("a person takes the label {string} off issue {string}", function (label: string, ref: string) {
  const { gh } = ctx(this);
  gh.label(gh.get(ref), label, false, "a-person");
});

When("a person reopens issue {string} with only the label {string}", function (ref: string, label: string) {
  const { gh } = ctx(this);
  const i = gh.get(ref);
  for (const l of i.labels) gh.label(i, l, false, "a-person");
  gh.label(i, label, true, "a-person");
  gh.setClosed(i, false);
});

Then("issue {string} still has the status {string} on the board {string}", function (ref: string, status: string, board: string) {
  assert.equal(settled(this).gh.get(ref).boards.get(board), status);
});

// ---- the poll and the claims ----

function backlogFor(c: Ctx): (sourceId: string) => BacklogAdapter {
  return (id) => {
    const found = c.workspaces.backlogFor(id) ?? (c.file?.id === id ? c.file.adapter : undefined);
    if (!found) throw new Error(`no backlog source ${id}`);
    return found;
  };
}

const launcher = (c: Ctx) => ({
  async start(env: Record<string, string>) {
    c.started.push(env.ITEM_ID!);
    return `cell-${c.started.length}`;
  },
  async stop() {},
});

/** What the worker does on a board poll's interval, then the outbox it works through after. */
async function poll(c: Ctx): Promise<void> {
  try {
    if (c.file) await pollOnce({ pool: pool(), adapter: c.file.adapter, repoHost: c.host, judge, sourceId: c.file.id });
    await c.workspaces.poll();
    await outbox(c);
  } catch (e) {
    c.trouble.push(`the poll failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const outbox = (c: Ctx) => workOutbox({ pool: pool(), backlogFor: backlogFor(c), repoHost: c.host });

/** Ticks the scheduler until a tick starts no cell, and works through the outbox after each. */
async function claimAll(c: Ctx): Promise<void> {
  for (let n = 0; n < 20; n++) {
    const { started } = await tick({
      pool: pool(), now: new Date(), killFlag: false, repoHost: c.host, backlogFor: backlogFor(c), launcher: launcher(c),
      secret: SECRET, controlUrl: CONTROL, sopVersion: SOP,
    });
    await outbox(c);
    if (started.length === 0) return;
  }
  c.trouble.push("the scheduler still starts cells after 20 ticks");
}

When(/^the factory polls for the Workspaces' PBIs(?: (\d+) times)?$/, long, async function (times?: string) {
  for (let n = 0; n < Number(times ?? 1); n++) await poll(ctx(this));
});

When("the scheduler claims every queued item", long, async function () {
  await claimAll(ctx(this));
});

type Item = { id: string; state: string; issue: string };

/** Every item the factory holds. An item's external id ends in its issue's number, whatever comes before it. */
async function items(): Promise<Item[]> {
  return (await pool().query<Item>("select id, state, lower(repo) || '#' || regexp_replace(external_id, '^.*#', '') as issue from item")).rows;
}

const itemsFor = async (ref: string) => (await items()).filter((i) => i.issue === ref.toLowerCase());

async function itemFor(ref: string): Promise<Item> {
  const found = await itemsFor(ref);
  assert.equal(found.length, 1, `the factory holds ${found.length} items for ${ref}`);
  return found[0]!;
}

/** The one item for `ref` when it's in `state`, or undefined with the trouble kept. */
async function itemIn(c: Ctx, ref: string, state: string): Promise<Item | undefined> {
  const [found, ...more] = await itemsFor(ref);
  if (found && more.length === 0 && found.state === state) return found;
  c.trouble.push(`the factory should hold one item for ${ref}, in ${state}; it holds: ${[found, ...more].filter(Boolean).map((i) => i!.state).join(", ") || "none"}`);
  return undefined;
}

Given(/^the Workspace "([^"]+)" has claimed issue "([^"]+)"(, and its PR is open)?$/, long, async function (name: string, ref: string, withPr?: string) {
  const c = ctx(this);
  const source = c.sources.get(name);
  assert.ok(source, `no step gave the Workspace "${name}" a PBI source`);
  const label = source.kind === "label" ? source.value! : LABEL;
  c.gh.open(ref, { labels: [label], ...(source.kind === "board" ? { board: source.value! } : {}) });
  await poll(c);
  await claimAll(c);
  const item = await itemIn(c, ref, "InProgress");
  if (item && withPr) await openPr(c, item, ref);
});

/** The item's cell opens its PR and ends its claim, and the item waits in review. */
async function openPr(c: Ctx, item: Item, ref: string): Promise<void> {
  const { repo, number } = issueRef(ref);
  const pr = 1000 + number;
  const branch = `factory/pbi-${number}-r1`;
  c.host.prs.push({
    number: pr, repo, branch, base: "main", title: `Issue ${ref}`, body: "", headSha: "head", open: true, merged: false, mergeSha: null,
    mergeable: true, reviewers: [], comments: [], reviews: [],
  });
  await pool().query(
    "update run set branch = $2, pr_number = $3, pr_url = $4, next_stage = 'pr-review', reviews_seen_at = now() where item_id = $1 and ended_at is null",
    [item.id, branch, pr, `https://github.com/${repo}/pull/${pr}`],
  );
  await withTx(pool(), (tx) => transitionItem(tx, item.id, "pr_opened", { actor: "agent", actorId: "pbi-447" }));
}

When("the cell of issue {string} ends its claim and the item goes back to {string}", long, async function (ref: string, state: string) {
  const c = ctx(this);
  const item = await itemIn(c, ref, "InProgress");
  if (!item) return;
  const to = await withTx(pool(), (tx) => transitionItem(tx, item.id, "lease_expired", { actor: "system", actorId: "pbi-447" }));
  if (to !== state) c.trouble.push(`the item for ${ref} went to ${to}, not ${state}`);
});

When("{string} the operator re-queues the item for issue {string}", long, async function (who: string, ref: string) {
  const c = ctx(this);
  await person(who, "operator");
  const item = await itemIn(c, ref, "Abandoned");
  if (!item) return;
  const r = await request(c, who, "POST", "/v1/overrides", { kind: "requeue", itemId: item.id, reason: "The issue is open again" });
  if (r.status !== 201) c.trouble.push(`the re-queue of ${ref} was answered ${r.status}: ${r.text.slice(0, 300)}`);
});

Given("the factory's sources file names the board {string} for the repo {string}", long, async function (board: string, repo: string) {
  const c = ctx(this);
  const m = /^https:\/\/github\.com\/orgs\/([^/]+)\/projects\/(\d+)$/.exec(board);
  assert.ok(m, `${board} isn't an organisation's board`);
  const login = m[1]!;
  const projectNumber = Number(m[2]);
  const installationId = c.gh.installation(login);
  // The rows src/store/migrate-cli.ts writes for an entry of config/sources.yml.
  const repoId = (await pool().query<{ id: string }>(
    "insert into repo (host_adapter, url, installation_id) values ('github', $1, $2) returning id", [`https://github.com/${repo}`, installationId])).rows[0]!.id;
  const id = (await pool().query<{ id: string }>(
    `insert into backlog_source (adapter, url, owner_type, owner_login, project_number, field_map, repo_map) values ('github', $1, 'org', $2, $3, $4, $5) returning id`,
    [board, login, projectNumber, JSON.stringify(fieldMap), JSON.stringify({ [repo]: repoId })])).rows[0]!.id;
  c.file = { id, adapter: githubBacklog({ app: c.gh.app(), installationId, owner: { type: "org", login }, projectToken: null, projectNumber, fieldMap }) };
});

Given("the factory has claimed issue {string} from that board, outside any Workspace", long, async function (ref: string) {
  const c = ctx(this);
  const board = (await pool().query<{ url: string }>("select url from backlog_source where id = $1", [c.file?.id])).rows[0]!.url;
  c.gh.open(ref, { labels: [LABEL], board });
  await poll(c);
  await claimAll(c);
  await itemIn(c, ref, "InProgress");
});

// ---- the worker ----

Given("the factory's worker is running and has polled once", long, async function () {
  const c = ctx(this);
  const clock = fakeClock(new Date());
  const quiet = { log() {}, warn() {}, error: console.error };
  const running = await startWorker({
    pool: pool(), sources: [], repoHost: c.host, launcher: launcher(c), egress: async () => {}, image: "cell:pbi-447", controlUrl: CONTROL, blob: "unused",
    judge, killFlag: false, secret: SECRET, sopVersion: SOP, clock, log: quiet, workspaces: c.workspaces,
  });
  running.done.catch((e: Error) => c.trouble.push(`the worker stopped: ${e.message}`));
  c.worker = { running, clock };
  // The first polls start once the first scheduler tick has ended, which the clock waits for.
  await clock.advance(1000);
  if (c.polls !== 1) c.trouble.push(`the worker has polled the Workspaces ${c.polls} times, not once`);
});

When("the same worker polls again, with no restart", long, async function () {
  const c = ctx(this);
  assert.ok(c.worker, "no worker is running");
  const before = c.polls;
  await c.worker.clock.advance(POLL_INTERVAL_MS);
  if (c.polls !== before + 1) c.trouble.push(`the worker polled the Workspaces ${c.polls - before} times in one poll interval, not once`);
});

// ---- the items ----

Then(/^the factory holds (an|no|\d+) items? for issue "([^"]+)"$/, long, async function (count: string, ref: string) {
  settled(this);
  const want = count === "an" ? 1 : count === "no" ? 0 : Number(count);
  assert.equal((await itemsFor(ref)).length, want, `the items the factory holds for ${ref}`);
});

Then("the factory holds items for exactly these issues:", long, async function (table: DataTable) {
  settled(this);
  assert.deepEqual(sorted((await items()).map((i) => i.issue)), sorted(table.raw().map(([ref]) => ref!)));
});

Then("the factory holds {int} items for issues of the repo {string}", long, async function (count: number, repo: string) {
  settled(this);
  const held = (await items()).map((i) => i.issue).filter((i) => i.startsWith(`${repo}#`));
  assert.equal(new Set(held).size, count, `the issues of ${repo} the factory holds`);
  assert.equal(held.length, count, `the items the factory holds for issues of ${repo}`);
});

Then("the item for issue {string} is in state {string}", long, async function (ref: string, state: string) {
  settled(this);
  assert.equal((await itemFor(ref)).state, state);
});

Then("the item for issue {string} isn't in state {string}", long, async function (ref: string, state: string) {
  settled(this);
  assert.notEqual((await itemFor(ref)).state, state);
});

Then("the PR of issue {string} is still open", function (ref: string) {
  const { repo, number } = issueRef(ref);
  const pr = settled(this).host.prs.find((p) => p.repo === repo && p.number === 1000 + number);
  assert.ok(pr, `${ref} has no PR`);
  assert.equal(pr.open, true, `the PR of ${ref} is closed`);
});

Then("the factory has asked no question on issue {string}", long, async function (ref: string) {
  const c = settled(this);
  const { id } = await itemFor(ref);
  assert.deepEqual((await pool().query("select kind, body from question where item_id = $1", [id])).rows, []);
  assert.deepEqual(c.gh.get(ref).comments.map((m) => m.body), []);
});

Then(/^the scheduler has started (\d+) cells? for issue "([^"]+)"$/, long, async function (count: string, ref: string) {
  const c = settled(this);
  const { id } = await itemFor(ref);
  assert.equal(c.started.filter((s) => s === id).length, Number(count), `the cells started for ${ref}`);
});

/** The Workspaces the item page of `ref` names as its own. */
async function owners(world: object, ref: string): Promise<string[]> {
  const c = settled(world);
  const { id } = await itemFor(ref);
  const r = await request(c, OWNER, "GET", `/v1/items/${id}`);
  assert.equal(r.status, 200, `the item page of ${ref} answered ${r.status}: ${r.text.slice(0, 300)}`);
  return all(parse(await renderPage("item", r.json))).filter((e) => e.tag === "p")
    .flatMap((p) => /^Workspace: (.+)$/.exec(text(p))?.[1] ?? []);
}

Then("the item page of issue {string} names {string} as its Workspace", long, async function (ref: string, name: string) {
  assert.deepEqual(await owners(this, ref), [name]);
});

Then("the item page of issue {string} names no owning Workspace", long, async function (ref: string) {
  assert.deepEqual(await owners(this, ref), []);
});

Then("the item page of issue {string} names exactly one of {string} and {string} as its Workspace", long, async function (ref: string, a: string, b: string) {
  const named = await owners(this, ref);
  assert.equal(named.length, 1, `the item page names: ${named.join(", ") || "no Workspace"}`);
  assert.ok([a, b].includes(named[0]!), `the item page names "${named[0]}"`);
});
