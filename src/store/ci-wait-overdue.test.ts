// #893: when a CI wait that is over ended.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fakeRepoHost } from "../adapters/fake.ts";
import { RateLimited, type RateLimitHold } from "../adapters/github/rate-limit.ts";
import type { CiCheck } from "../adapters/types.ts";
import { CI_WAIT_OVERDUE, currentWaits, overdueItems, recordOverdue, waitEndedAt } from "./ci-wait-overdue.ts";
import type { CiWait } from "./ci-wait.ts";
import { createPool } from "./db.ts";
import { dbTest, startTestDb } from "./test-db.ts";

const at = (hhmm: string) => new Date(`2026-12-06T${hhmm}:00Z`);
const wait: CiWait = { itemId: "1", repo: "acme/shop", sha: "c1", since: at("09:00") };
/** The cap of a repo with no `ci_pending_minutes`, which ends `wait` at 10:00. */
const CAP = 60 * 60_000;
const check = (name: string, conclusion: CiCheck["conclusion"], done?: string, url = `https://ci/${name}`): CiCheck =>
  ({ name, conclusion, url, ...(done ? { completedAt: at(done).toISOString() } : {}) });
const host = (...checks: CiCheck[]) => {
  const h = fakeRepoHost();
  if (checks.length) h.ciChecks.set("acme/shop@c1", checks);
  const has = (c: CiCheck["conclusion"]) => checks.some((x) => x.conclusion === c);
  if (checks.length) h.checks.set("acme/shop@c1", has("failure") ? "failure" : has("pending") ? "pending" : has("cancelled") ? "cancelled" : "success");
  return h;
};
const ended = async (h: ReturnType<typeof host> | null, now = at("12:00"), w: Parameters<typeof waitEndedAt>[0] = wait, capMs = CAP) =>
  (await waitEndedAt(w, capMs, h, now))?.toISOString().slice(11, 16) ?? null;
/** The wait of an item at address with its PR open, whose head's rule holds it too. */
const onHead = { ...wait, headPr: 7 };

describe("waitEndedAt", () => {
  it("is when the last check finished, whatever order the host lists them in", async () => {
    assert.equal(await ended(host(check("ci", "failure", "09:40"), check("lint", "success", "09:10"))), "09:40");
  });
  it("is the limit when CI finished after it or still runs, and none before the limit", async () => {
    assert.equal(await ended(host(check("ci", "success", "10:20"))), "10:00");
    for (const beside of ["success", "failure"] as const) {
      const running = host(check("lint", beside, "09:10"), check("ci", "pending"));
      assert.equal(await ended(running), "10:00");
      assert.equal(await ended(running, at("09:59")), null);
      assert.equal(await ended(running, at("10:00")), "10:00");
    }
  });
  it("waits for a pending commit status at address alone", async () => {
    const status = host(check("ci", "success", "09:10"));
    status.statuses.set("acme/shop@c1", [{ context: "deploy", state: "pending" }]);
    assert.equal(await ended(status, at("09:30"), onHead), null);
    assert.equal(await ended(status, at("12:00"), onHead), "10:00");
    assert.equal(await ended(status, at("09:30")), "09:10");
  });
  it("waits for a required check that hasn't reported to the limit at address, and for 10 minutes at any other stage", async () => {
    const h = host(check("lint", "success", "09:05"));
    h.branchRules.set("acme/shop@main", ["ci"]);
    h.prState = async () => ({ mergeable: true }) as Awaited<ReturnType<typeof h.prState>>;
    assert.equal(await ended(h, at("09:59"), onHead), null);
    assert.equal(await ended(h, at("12:00"), onHead), "10:00");
    assert.equal(await ended(h, at("09:09")), null);
    assert.equal(await ended(h, at("09:30")), "09:10");
    // No workflow runs on a PR that conflicts with its base, so the check can't report and doesn't hold the item.
    h.prState = async () => ({ mergeable: false }) as Awaited<ReturnType<typeof h.prState>>;
    assert.equal(await ended(h, at("09:30"), onHead), "09:10");
  });
  it("goes past what a person's answer about the commit went past", async () => {
    const h = host(check("lint", "success", "09:05"));
    h.statuses.set("acme/shop@c1", [{ context: "deploy", state: "pending" }]);
    const body = "CI on c1 stayed pending for 60 minutes, so the cell stopped waiting. This check is still pending: \"deploy\". Look at why the check hasn't reported, then rerun it.";
    assert.equal((await waitEndedAt(onHead, CAP, h, at("09:30"), [{ sha: "c1", body }]))?.toISOString(), at("09:05").toISOString());
    h.statuses.set("acme/shop@c1", [{ context: "deploy", state: "success", updatedAt: at("09:20").toISOString() }]);
    assert.equal((await waitEndedAt(onHead, CAP, h, at("09:30"), [{ sha: "c1", body }]))?.toISOString(), at("09:05").toISOString());
  });
  it("is 10 minutes after the wait began on a commit no check reported on, and at once on a head that moved on", async () => {
    assert.equal(await ended(host()), "09:10");
    assert.equal(await ended(host(), at("09:09")), null);
    assert.equal(await ended(host(), at("09:09"), { ...onHead, moved: true }), "09:00");
  });
  it("is the tick that first saw CI finished when a check or status doesn't say when it finished, and never after the limit", async () => {
    const h = host(check("ci", "success"), check("lint", "success", "09:10"));
    assert.equal(await ended(h, at("09:30")), "09:30");
    assert.equal(await ended(h), "10:00");
    const status = host(check("ci", "success", "09:10"));
    status.statuses.set("acme/shop@c1", [{ context: "deploy", state: "success" }]);
    assert.equal(await ended(status, at("09:41"), onHead), "09:41");
  });
  it("is when a commit status finished after the checks at address, on the pushed commit and on a head that moved on", async () => {
    const h = host(check("ci", "success", "09:10"));
    const deploy = (state: "pending" | "failure", hhmm: string) => h.statuses.set("acme/shop@c1", [{ context: "deploy", state, updatedAt: at(hhmm).toISOString() }]);
    deploy("pending", "09:05");
    assert.equal(await ended(h, at("09:39"), onHead), null);
    deploy("failure", "09:40");
    assert.equal(await ended(h, at("09:45"), onHead), "09:40");
    assert.equal(await ended(h, at("09:45"), { ...onHead, moved: true }), "09:40");
    assert.equal(await ended(h, at("09:45")), "09:10", "no other stage waits on a status nothing requires");
    // GitHub's verdict reads pending on a commit only statuses reported on, which holds the pushed commit to the limit.
    h.ciChecks.clear();
    h.checks.set("acme/shop@c1", "pending");
    assert.equal(await ended(h, at("09:45"), { ...onHead, moved: true }), "09:40");
    assert.equal(await ended(h, at("09:45"), onHead), null);
  });
  it("is when a required status reported after the checks at any other stage, for 10 minutes at most", async () => {
    const h = host(check("ci", "success", "09:02"));
    h.branchRules.set("acme/shop@main", ["deploy"]);
    for (const [done, end] of [["09:06", "09:06"], ["09:40", "09:10"]] as const) {
      h.statuses.set("acme/shop@c1", [{ context: "deploy", state: "success", updatedAt: at(done).toISOString() }]);
      assert.equal(await ended(h, at("09:45")), end);
    }
  });
  it("takes rules that can't be read as requiring nothing, and waits when the rate limit refused them", async (t) => {
    t.mock.method(console, "error", () => {});
    const rules = (e: Error) => Object.assign(host(check("ci", "success", "09:10")), { async requiredChecks(): Promise<string[]> { throw e; } });
    const refused = rules(Object.assign(new Error("403"), { status: 403 }));
    const limited = rules(new RateLimited({ installation: "unit", until: at("10:30") } as RateLimitHold));
    for (const w of [wait, onHead]) {
      assert.equal(await ended(refused, at("09:30"), w), "09:10");
      assert.equal(await ended(limited, at("09:30"), w), null);
      assert.equal(await ended(limited, at("12:00"), w), "10:00");
    }
  });
  it("is never before the wait began, nor after now", async () => {
    assert.equal(await ended(host(check("ci", "success", "08:30"))), "09:00");
    assert.equal(await ended(host(check("ci", "success", "09:40")), at("09:30")), "09:30");
  });
  it("doesn't take a re-run's old run for the end", async () => {
    const w = { ...wait, rerunOld: [{ name: "ci", url: "https://ci/ci" }] };
    assert.equal(await ended(host(check("ci", "failure", "09:05")), at("12:00"), w), "10:00");
    assert.equal(await ended(host(check("ci", "failure", "09:05")), at("09:30"), w), null);
    assert.equal(await ended(host(check("ci", "success", "09:30", "https://ci/2")), at("12:00"), w), "09:30");
  });
  it("is the end of the hour a person's cancelled run waits, even under a shorter cap (#1040)", async () => {
    const w = { ...wait, cancelledAt: at("08:50") };
    const cap = 30 * 60_000;
    assert.equal(await ended(host(check("ci", "cancelled", "08:50")), at("12:00"), w, cap), "09:50");
    assert.equal(await ended(host(check("ci", "cancelled", "08:50")), at("09:49"), w, cap), null);
    assert.equal(await ended(host(check("ci", "cancelled")), at("09:55"), w, 90 * 60_000), "09:50");
  });
  it("is by the cap alone once a person's cancelled run is re-run, and by the later limit while CI can't be read (#1040)", async (t) => {
    const w = { ...wait, cancelledAt: at("08:55") };
    const cap = 30 * 60_000;
    assert.equal(await ended(host(check("ci", "pending")), at("09:29"), w, cap), null);
    assert.equal(await ended(host(check("ci", "pending")), at("09:30"), w, cap), "09:30");
    assert.equal(await ended(host(check("ci", "success", "09:45")), at("09:46"), w, cap), "09:30");
    assert.equal(await ended(host(check("ci", "success", "09:20")), at("09:46"), w, cap), "09:20");
    t.mock.method(console, "error", () => {});
    const broken = Object.assign(host(), { async checksOnSha(): Promise<never> { throw new Error("boom"); } });
    for (const h of [broken, null]) {
      assert.equal(await ended(h, at("09:54"), w, cap), null);
      assert.equal(await ended(h, at("09:55"), w, cap), "09:55");
    }
  });
  it("is the limit when CI can't be read, and none before the limit", async (t) => {
    t.mock.method(console, "error", () => {});
    const broken = Object.assign(host(), { async ciChecksOnSha(): Promise<CiCheck[]> { throw new Error("boom"); } });
    assert.equal(await ended(broken), "10:00");
    assert.equal(await ended(broken, at("09:20")), null);
    assert.equal(await ended(null), "10:00");
    assert.equal(await ended(null, at("09:20")), null);
  });
});

describe("the record of overdue waits", dbTest, () => {
  let db: Awaited<ReturnType<typeof startTestDb>>;
  before(async () => {
    db = await startTestDb();
  });
  after(async () => {
    await db.stop();
  });

  it("can be read and kept by factory_app, the services' role", async () => {
    const id = async (sql: string, args: unknown[] = []) => (await db.pool.query<{ id: string }>(`${sql} returning id`, args)).rows[0]!.id;
    const source = await id("insert into backlog_source (adapter, url) values ('fake', 'overdue-role')");
    const repo = await id("insert into repo (host_adapter, url) values ('fake', 'https://github.com/acme/shop')");
    const item = await id("insert into item (source_id, external_id, title, state) values ($1, '893', 't', 'Queued')", [source]);
    await id("insert into run (item_id, repo_id, next_stage, pr_number) values ($1, $2, 'address', 7)", [item, repo]);
    await id("insert into event (item_id, actor, actor_id, kind, payload) values ($1, 'system', 't', 'transition', $2)",
      [item, { event: "ci_pending", sha: "c1", since: at("09:00").toISOString() }]);
    const pool = createPool(`${db.url}${db.url.includes("?") ? "&" : "?"}options=${encodeURIComponent("-c role=factory_app")}`);
    try {
      assert.equal((await pool.query("select current_user as u")).rows[0].u, "factory_app");
      const [w] = await currentWaits(pool);
      assert.equal(w?.itemId, item);
      const actor = { actor: "system", actorId: "t" } as const;
      for (const reasons of [["first"], ["second"]]) await recordOverdue(pool, actor, w!, { since: at("10:00"), reasons }, at("10:01"));
      assert.deepEqual((await overdueItems(pool)).get(item), { since: at("10:00"), reasons: ["second"] });
      assert.equal((await pool.query("select 1 from event where item_id = $1 and kind = $2", [item, CI_WAIT_OVERDUE])).rowCount, 1);

      // Two workers' ticks that record one wait at once log one event, whether the item has a row of an earlier wait or none.
      const logged = async (sha: string) =>
        (await pool.query("select 1 from event where item_id = $1 and kind = $2 and payload->>'sha' = $3", [item, CI_WAIT_OVERDUE, sha])).rowCount;
      // Open connections, so both records are in flight at once.
      await Promise.all([1, 2, 3, 4].map(() => pool.query("select pg_sleep(0.1)")));
      for (const [sha, earlier] of [["c2", true], ["c3", false]] as const) {
        if (!earlier) await db.pool.query("delete from ci_wait_overdue");
        await Promise.all(["x", "y"].map((r) => recordOverdue(pool, actor, { ...w!, sha }, { since: at("10:00"), reasons: [r] }, at("10:01"))));
        assert.equal(await logged(sha), 1, earlier ? "over an earlier wait's row" : "with no row yet");
      }
    } finally {
      await pool.end();
    }
  });
});
