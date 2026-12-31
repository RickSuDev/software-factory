// Step definitions for features/pbi-1268-log-line-cut-keeps-emoji-whole.feature.
//
// The log is always cut by the real GitHub repo host, `githubRepoHost(...).failedChecksOnSha`, on a stub GitHub that
// answers with one failed check, "unit", and the scenario's log as its job's log.
//
// The @db scenario runs the real cell engine against the real cell API on the test database, with PBI 140's and PBI
// 301's hooks and harness, which also run for it. Green's Definition of Done names the check "unit", so Green's gate
// reads CI (PBI 550), and CI answers with what the repo host gave. "The stored findings of attempt 1" are the ones its
// row in stage_run carries for the next claim (`retry_carry`, PBI 393). "The brief of Green's next attempt" is the
// prompt of the first agent call of the cell the scheduler starts once the drain is cleared, whose context is the one
// the cell API gives that claim. That agent never answers, so the claim ends there.
//
// A line is written as its parts, such as `499 letters, then "🤖", then 20 letters`; "…" is a part too. A text with no
// such part, such as an AssertionError, is the line itself. Characters are UTF-16 units, as the 500 limit counts them.
import { Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { githubRepoHost } from "../../src/adapters/github/repo-host.ts";
import type { FailedCheck } from "../../src/adapters/types.ts";
import { LeaseLost } from "../../src/cell/api-client.ts";
import { setOverride } from "../../src/store/overrides.ts";
import { long, need } from "./pbi-8.steps.ts";
import { ctx as p17, newItem, tick } from "./pbi-17.steps.ts";
import { newCellContext } from "./pbi-140.steps.ts";
import { finished, pbi18, runAsCell, runAsRun, stageCalls } from "./pbi-301.steps.ts";
import { carriedContext } from "./pbi-393.steps.ts";

const REPO = "acme/widgets";
const SHA = "c0ffee1";
const CELL = "cell-1268";
const CHECK_URL = "https://ci.example/runs/1/jobs/unit";
const LIMIT = 500;

type Ctx = {
  check?: string;
  /** The failed check's log, line by line, before any cut. */
  log: string[];
  /** The lines the factory kept of it. */
  kept?: string[];
  /** The first prompt of the claim after the drain, and the Green attempt it was sent in. */
  brief?: { attempt: number; prompt: string };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1268?: Ctx };
  w.pbi1268 ??= { log: [] };
  return w.pbi1268;
}

const letters = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");

/** One part of a line as the feature writes it, or null when it's no such part. */
function part(text: string): string | null {
  const n = /^(\d+) letters?$/.exec(text);
  if (n) return letters(Number(n[1]));
  const many = /^(\d+) of "([^"]+)"$/.exec(text);
  if (many) return many[2].repeat(Number(many[1]));
  return /^"([^"]+)"$/.exec(text)?.[1] ?? null;
}

function lineOf(text: string): string {
  const parts = text.split(", then ").map(part);
  if (parts.every((p) => p === null)) return text;
  assert.ok(parts.every((p) => p !== null), `can't read the line ${text}`);
  return parts.join("");
}

/** What the factory keeps of the scenario's log, through the real repo host. */
async function failedChecks(c: Ctx): Promise<FailedCheck[]> {
  assert.ok(c.check && c.log.length, "no check failed with a log");
  const request = async (route: string) => {
    if (route === "GET /repos/{owner}/{repo}/commits/{ref}/check-runs") {
      return { data: { total_count: 1, check_runs: [{ id: 1, name: c.check, status: "completed", conclusion: "failure", html_url: CHECK_URL, details_url: CHECK_URL, head_sha: SHA }] } };
    }
    if (route === "GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs") return { data: `${c.log.join("\n")}\n` };
    throw Object.assign(new Error(`404 ${route}`), { status: 404 });
  };
  const app = { octokit: { request }, getInstallationOctokit: async () => ({ request }) };
  return githubRepoHost(app as never, 1).failedChecksOnSha(REPO, SHA);
}

// ---- the log ----

function failsWith(world: object, check: string, lines: string[]): void {
  const c = ctx(world);
  c.check = check;
  c.log = lines.map(lineOf);
}

Given(/^the check "([^"]+)" failed with a log whose only line is (.+)$/, function (check: string, line: string) {
  failsWith(this, check, [line]);
});

Given("the check {string} failed with a log of these lines:", function (check: string, table: DataTable) {
  failsWith(this, check, table.hashes().map((r) => r.line));
});

Given("the check {string} failed on Green's commit with a log of these lines:", function (check: string, table: DataTable) {
  failsWith(this, check, table.hashes().map((r) => r.line));
});

When("the factory cuts that log for Green's findings", async function () {
  const c = ctx(this);
  const [failed] = await failedChecks(c);
  assert.ok(typeof failed?.log === "string", "the repo host gave no log for the failed check");
  c.kept = failed.log.split("\n");
});

function kept(world: object): string[] {
  const k = ctx(world).kept;
  assert.ok(k, "the factory never cut the log");
  return k;
}

function onlyLine(world: object): string {
  const k = kept(world);
  assert.equal(k.length, 1, `the factory kept ${k.length} lines, not 1`);
  return k[0];
}

/** No unpaired surrogate and no U+FFFD, which is what the store puts in place of one. */
function undamaged(text: string, what: string): void {
  assert.ok(text.isWellFormed(), `${what} holds half a character: ${JSON.stringify(text)}`);
  assert.ok(!text.includes("\uFFFD"), `${what} holds a replacement character: ${JSON.stringify(text)}`);
}

Then(/^the line kept is (.+), then "…"$/, function (line: string) {
  assert.equal(onlyLine(this), `${lineOf(line)}…`);
});

Then("the line kept holds no half character and no {string}", function (replacement: string) {
  assert.equal(replacement, "\uFFFD");
  undamaged(onlyLine(this), "the line kept");
});

Then("the line kept holds no more than {int} characters before the {string}", function (max: number, mark: string) {
  assert.equal(max, LIMIT);
  const line = onlyLine(this);
  assert.ok(line.endsWith(mark), `the line kept doesn't end in ${mark}: ${JSON.stringify(line)}`);
  const n = line.length - mark.length;
  assert.ok(n <= max, `the line kept holds ${n} characters before the ${mark}`);
});

Then("the lines kept are, in order:", function (table: DataTable) {
  assert.deepEqual(kept(this), table.hashes().map((r) => lineOf(r.kept)));
});

Then("the line kept is the same as the log's line, with no {string} added", function (mark: string) {
  const line = onlyLine(this);
  assert.equal(line, ctx(this).log[0]);
  assert.ok(!line.includes(mark), `the line kept holds ${mark}`);
});

Then("line {int} and line {int} of the log are kept unchanged, with no {string} added", function (a: number, b: number, mark: string) {
  const k = kept(this);
  const { log } = ctx(this);
  assert.equal(k.length, log.length, "the factory kept another number of lines");
  for (const n of [a, b]) {
    assert.equal(k[n - 1], log[n - 1], `line ${n} changed`);
    assert.ok(!k[n - 1].includes(mark), `line ${n} holds ${mark}`);
  }
});

// ---- a failed Green attempt and the next claim, with Postgres ----

const itemName = (n: number) => String(n);

Given("item {int} is at Green, and Green has retries left", long, async function (n: number) {
  const s = p17(this);
  const pool = need().pool;
  // PBI 140's hook starts each scenario with one repo of its own. This feature's is acme/widgets.
  await pool.query("update repo set url = $1", [`https://github.com/${REPO}`]);
  s.repoHost!.heads.set(REPO, "c0ffee0");
  const id = await newItem(s, itemName(n), "InProgress", { owner: CELL, expires: new Date(s.now!.getTime() + 4 * 60_000) });
  await s.backlog!.seed({ externalId: itemName(n), repo: REPO });
  const run = await pool.query<{ id: string }>(
    "insert into run (item_id, next_stage, execution_name, branch) values ($1, 'green', $2, $3) returning id", [id, CELL, `factory/pbi-${n}-r1`]);
  await pool.query("insert into stage_run (run_id, stage_id, attempt, status) values ($1, 'understand', 1, 'passed'), ($1, 'red', 1, 'passed')", [run.rows[0].id]);
});

Given("the factory is draining, so a failed attempt ends its cell's claim", long, async function () {
  await setOverride(need().pool, { scope: "factory", targetId: null, kind: "drain", reason: "scenario: drain", createdBy: null as never, expiresAt: null });
});

When("Green's attempt {int} fails with that log in its findings", long, async function (attempt: number) {
  const checks = await failedChecks(ctx(this));
  await runAsCell(this, CELL, (p) => {
    p.dod = `- [ ] Tests pass. \`run: true\` \`ci: ${ctx(this).check}\`\n`;
    p.editSop = (sop: { stages: { id: string; retries?: unknown }[] }) => {
      for (const st of sop.stages) if (st.id === "green") st.retries = 2;
    };
    p.api = { ...p.api, async checks() { return { status: "failure", failedChecks: checks }; } };
  }, ["transition"]);
  const p = finished(this);
  const ended = stageCalls(p).filter((x) => x.body.stageId === "green" && x.body.status !== "started");
  assert.deepEqual(ended.map((x) => [x.body.attempt, x.body.status]), [[attempt, "failed"]], "how the cell reported Green's attempts");
  const findings = ((ended[0].body.retryCarry as { findings?: string[] } | undefined)?.findings ?? []).join("\n");
  assert.ok(findings.includes(ctx(this).log.at(-1)!), `the attempt's findings don't hold the log: ${JSON.stringify(findings)}`);
});

When("the drain is cleared and item {int} is claimed again", long, async function (n: number) {
  const c = ctx(this);
  const s = p17(this);
  await setOverride(need().pool, { scope: "factory", targetId: null, kind: "resume", reason: "scenario: resume", createdBy: null as never, expiresAt: null });
  s.now = new Date(s.now!.getTime() + 60_000);
  await tick(s);
  const env = s.started.find((e) => e.ITEM_ID === s.items[itemName(n)]);
  assert.ok(env, `no cell started for item ${n}`);
  const context = await newCellContext(this, itemName(n));
  await runAsRun(this, { runId: env.RUN_ID, generation: Number(env.GENERATION) }, (p) => {
    p.context = { stageAttempts: {}, resume: null, ...carriedContext(context) };
    p.agent = async (a) => {
      const started = stageCalls(p).filter((x) => x.body.stageId === "green" && x.body.status === "started").at(-1);
      c.brief ??= { attempt: Number(started?.body.attempt), prompt: String(a.prompt) };
      throw new LeaseLost("the scenario reads only this attempt's brief");
    };
  }, ["transition"]);
  assert.ok(pbi18(this).calls.length, "the new claim's cell never ran");
  assert.ok(c.brief, `the new claim's cell never briefed Green: ${String(pbi18(this).error)}`);
});

async function storedAttempt(world: object, attempt: number): Promise<{ status: string; findings: string }> {
  const r = await need().pool.query<{ status: string; retry_carry: { findings: string[] } | null }>(
    `select s.status, s.retry_carry from stage_run s join run r on r.id = s.run_id
     where r.item_id = $1 and s.stage_id = 'green' and s.attempt = $2`, [Object.values(p17(world).items)[0], attempt]);
  assert.equal(r.rowCount, 1, `Green's attempt ${attempt} isn't stored`);
  return { status: r.rows[0].status, findings: (r.rows[0].retry_carry?.findings ?? []).join("\n") };
}

function nextBrief(world: object): string {
  const b = ctx(world).brief;
  assert.ok(b, "Green's next attempt was never briefed");
  assert.equal(b.attempt, 2, "the brief isn't that of Green's second attempt");
  return b.prompt;
}

/** `text` has the whole log line `line` as a line of its own, whatever indents it. */
function holdsLine(text: string, line: string, what: string): void {
  const lines = text.split("\n").map((l) => l.trim());
  const like = lines.filter((l) => l.startsWith(line.slice(0, 20)));
  assert.ok(lines.includes(line), `the log line isn't in ${what}: ${JSON.stringify(line)}, only ${JSON.stringify(like)}`);
}

Then("Green's attempt {int} is stored as failed", long, async function (attempt: number) {
  assert.equal((await storedAttempt(this, attempt)).status, "failed");
});

Then("the stored findings of attempt {int} hold the log line of {int} letters and {string}", long, async function (attempt: number, n: number, mark: string) {
  holdsLine((await storedAttempt(this, attempt)).findings, letters(n) + mark, "the stored findings");
});

Then("the stored findings of attempt {int} hold the log line {string}", long, async function (attempt: number, line: string) {
  holdsLine((await storedAttempt(this, attempt)).findings, line, "the stored findings");
});

Then("the stored findings of attempt {int} hold no half character and no {string}", long, async function (attempt: number, replacement: string) {
  assert.equal(replacement, "\uFFFD");
  undamaged((await storedAttempt(this, attempt)).findings, "the stored findings");
});

Then("the brief of Green's next attempt holds the log line of {int} letters and {string}", function (n: number, mark: string) {
  holdsLine(nextBrief(this), letters(n) + mark, "the brief");
});

Then("the brief of Green's next attempt holds the log line {string}", function (line: string) {
  holdsLine(nextBrief(this), line, "the brief");
});

Then("the brief of Green's next attempt holds no half character and no {string}", function (replacement: string) {
  assert.equal(replacement, "\uFFFD");
  undamaged(nextBrief(this), "the brief");
});
