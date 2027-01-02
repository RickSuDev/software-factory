// Runs the watch-floor skill's script, .claude/skills/watch-floor/watch-floor.mjs, with a stand-in `gh` first on PATH.
// The board's own scenarios are in features/pbi-1566-watch-floor-sets-priority-by-board-entry.feature and
// features/pbi-1648-watch-floor-priority-costs-few-points.feature. The wait for the cells before a restart runs here on a
// fake clock, and its scenarios are in features/pbi-1621-watch-floor-withdraws-its-restart-after-an-hour.feature.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { floorSession, waitForCells } from "../.claude/skills/watch-floor/watch-floor.mjs";
import { apiApp } from "./api/main.ts";
import { dbTest, startTestDb } from "./store/test-db.ts";
import type { Board, Call } from "../features/fixtures/pbi-1566-stand-in-gh.ts";

const STAND_IN = join(import.meta.dirname, "../features/fixtures/pbi-1566-stand-in-gh.ts");
const SCRIPT = join(import.meta.dirname, "../.claude/skills/watch-floor/watch-floor.mjs");

/** Windows passes over a shell script named gh and runs the machine's own gh.exe, which would reach the real board. */
const posixOnly = { skip: process.platform === "win32" ? "the stand-in gh is a shell script" : false };

describe("watch-floor --priority", posixOnly, () => {
  let dir: string;
  let asked: string; // the stand-in creates this file when it's called
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "watch-floor-"));
    asked = join(dir, "asked");
    // It never answers. exec leaves no child behind when the script kills it.
    writeFileSync(join(dir, "gh"), '#!/bin/sh\n: > "$GH_ASKED"\nexec sleep 100000\n', { mode: 0o755 });
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const priority = (...args: string[]) => {
    rmSync(asked, { force: true });
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}`, GH_ASKED: asked, GH_TIMEOUT_MS: "1000" };
    return spawnSync(process.execPath, [SCRIPT, "--priority", ...args], { encoding: "utf8", env, timeout: 120_000, killSignal: "SIGKILL" });
  };

  for (const args of [[], ["7"], ["", "1"], ["0", "1"], ["7x", "1"], ["#7", "1"], ["7", "P1"], ["7", "0"], ["7", "3"], ["7", "5"], ["7", "6"], ["7", "12"]]) {
    test(`refuses ${JSON.stringify(args)} before it asks gh for anything`, () => {
      const r = priority(...args);
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /--priority takes an issue's number and a priority of 1 or 2/);
      assert.equal(existsSync(asked), false, "gh should not have been called");
    });
  }

  test("ends with an error when gh doesn't answer", () => {
    const r = priority("7", "1");
    assert.equal(r.status, 1, `it should end by itself, not with ${r.signal}`);
    assert.match(r.stderr, /gh api graphql failed: no answer within 1000 ms/);
  });

  /** Runs `--priority 7 1` with a gh that is this shell script, in a directory of its own, and answers the run and what `read` makes of it. */
  const withGh = <T>(script: string, files: Record<string, string>, read: (dir: string) => T) => {
    const ghDir = mkdtempSync(join(tmpdir(), "watch-floor-gh-"));
    try {
      for (const [name, text] of Object.entries(files)) writeFileSync(join(ghDir, name), text);
      writeFileSync(join(ghDir, "gh"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      const env = { ...process.env, PATH: `${ghDir}${delimiter}${process.env["PATH"] ?? ""}`, PBI1566_DIR: ghDir };
      const r = spawnSync(process.execPath, [SCRIPT, "--priority", "7", "1"], { encoding: "utf8", env, timeout: 120_000, killSignal: "SIGKILL" });
      return { r, read: read(ghDir) };
    } finally {
      rmSync(ghDir, { recursive: true, force: true });
    }
  };

  test("ends with an error when a page says more follow but gives no cursor to read them from", () => {
    const page = { data: { user: { projectV2: { items: { nodes: [null], pageInfo: { hasNextPage: true, endCursor: null } } } } } };
    const { r } = withGh(`echo '${JSON.stringify(page)}'`, {}, () => null);
    assert.equal(r.status, 1, `it should end by itself, not with ${r.signal}`);
    assert.match(r.stderr, /no cursor for the board's next page, so issue #7 wasn't edited/);
  });

  // GitHub answers null for a field the board doesn't have, and {} for one that isn't a single select.
  for (const field of [null, {}, { id: "F", options: [{ id: "o", name: "P1" }] }]) {
    test(`ends with an error and edits nothing when the board's Priority field is ${JSON.stringify(field)}`, () => {
      const content = { __typename: "Issue", number: 7, repository: { nameWithOwner: "RickSuDev/software-factory" } };
      const items = { nodes: [{ id: "E7", content }], pageInfo: { hasNextPage: false, endCursor: null } };
      const page = { data: { user: { projectV2: { id: "P", field, items } } } };
      const { r, read } = withGh(`echo "$1 $2" >> "$PBI1566_DIR/asked"\necho '${JSON.stringify(page)}'`, {}, (d) => readFileSync(join(d, "asked"), "utf8"));
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /Priority field has no option 1, so issue #7 wasn't edited/);
      assert.equal(read, "api graphql\n");
    });
  }

  // `gh project field-list` and `item-list` read 100 entries a page with all their field values, about 100 points each
  // time (#1648). So the edit is the only gh project command allowed, whichever page holds the issue.
  for (const [where, before, status] of [["on the first page", 0, 0], ["on a later page", 250, 0], ["not on the board", null, 1]] as const) {
    test(`runs no gh project command but the edit for an issue ${where}`, () => {
      const others = Array.from({ length: before ?? 250 }, (_, i) => ({ issue: 1000 + i, entry: `E${1000 + i}`, priority: "3" }));
      const board: Board = { entries: before === null ? others : [...others, { issue: 7, entry: "E7", priority: "3" }] };
      const { r, read } = withGh(`exec "${process.execPath}" "${STAND_IN}" "$@"`, { "board.json": JSON.stringify(board) },
        (d) => readFileSync(join(d, "calls.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Call));
      assert.equal(r.status, status, r.stderr);
      const commands = read.filter((c) => c.args[0] !== "api").map((c) => c.args.slice(0, 2).join(" "));
      assert.deepEqual(commands, status === 0 ? ["project item-edit"] : []);
    });
  }
});

describe("watch-floor --restart, the wait for the cells", () => {
  const OURS = "ours";
  type Shown = { restart: { running: number } | null; factory: { kind: string; reason: string }[]; productionLine: object[] };
  /** What the Floor shows while #1379's cell runs, or once it has ended, with the overrides in force. */
  const shown = (running: number, factory = [{ kind: "restart", reason: OURS }]): Shown => ({
    restart: factory.some((o) => o.kind === "restart") ? { running } : null,
    factory,
    productionLine: [
      ...(running ? [{ external_id: "1379", state: "InProgress", stage: "self_review" }] : []),
      { external_id: "7", state: "Queued", stage: null },
    ],
  });

  /** Runs the wait on a fake clock. `at` gives the Floor's answer at a minute, and `withdraw` what a request to withdraw does then. */
  const wait = async (at: (minute: number) => Shown | null, withdraw: (minute: number) => void = () => {}, reason: string | null = OURS) => {
    let ms = 0;
    const asked: number[] = [];
    const end = await waitForCells({
      reason,
      floor: async () => at(ms / 60_000),
      withdraw: async () => { asked.push(ms / 60_000); withdraw(ms / 60_000); },
      say: () => {}, now: () => ms, sleep: async (n: number) => { ms += n; },
    });
    return { end, asked, minute: ms / 60_000 };
  };
  const fail = (status?: number) => { throw Object.assign(new Error("no luck"), { status }); };

  test("withdraws its own Prepare restart after an hour and names what held it", async () => {
    const { end, asked } = await wait(() => shown(1));
    assert.deepEqual(asked, [60]);
    assert.deepEqual(end, { held: ["#1379 (self_review)"], minutes: 60 });
  });

  test("leaves one it found in force on for the whole wait", async () => {
    const { end, asked, minute } = await wait(() => shown(1), undefined, null);
    assert.deepEqual(asked, []);
    assert.equal(minute, 120);
    assert.match(end.stop!, /1 cell\(s\) still running after 120 minutes; Prepare restart is left on/);
  });

  test("goes ahead when the last cell has ended by the hour", async () => {
    assert.deepEqual((await wait((m) => shown(m < 60 ? 1 : 0))).end, {});
  });

  // The withdrawal clears only the script's own request, so none of these holds it up, and a second restart is the owner's.
  for (const kind of ["drain", "pause", "kill", "restart", "wip"]) {
    test(`withdraws its own at the hour while the owner's ${kind} is in force`, async () => {
      const { end, asked } = await wait(() => shown(1, [{ kind: "restart", reason: OURS }, { kind, reason: "the owner's" }]));
      assert.deepEqual(asked, [60]);
      assert.deepEqual(end, { held: ["#1379 (self_review)"], minutes: 60 });
    });

    test(`lifts no ${kind} the owner sets after the Floor's answer and before the withdrawal`, async () => {
      let ms = 0;
      const ours = { kind: "restart", reason: OURS }, owners = { kind, reason: "the owner's" };
      let inForce = [ours];
      const { floor, override } = floorSession({
        jar: "s", signIn: async () => "s",
        call: async (_jar, path, init) => {
          if (path.endsWith("/floor")) {
            const answer = shown(1, inForce);
            if (ms === 60 * 60_000) inForce = [...inForce, owners];
            return answer;
          }
          // As src/api/main.ts answers: withdraw_restart clears the one it names, and resume would clear them all.
          const sent = JSON.parse((init as { body: string }).body) as { kind: string; restart?: string };
          inForce = sent.kind === "resume" ? [] : inForce.filter((o) => !(sent.kind === "withdraw_restart" && o.kind === "restart" && o.reason === sent.restart));
          return { ok: true };
        },
      });
      const end = await waitForCells({
        reason: OURS, floor, withdraw: () => override("withdraw_restart", "r", { restart: OURS }),
        say: () => {}, now: () => ms, sleep: async (n: number) => { ms += n; },
      });
      assert.deepEqual(end.held, ["#1379 (self_review)"]);
      assert.deepEqual(inForce, [owners]);
    });
  }

  test("counts a lost withdrawal as done when the next poll shows only the owner's Prepare restart", async () => {
    const { end } = await wait((m) => shown(1, [{ kind: "restart", reason: m > 60 ? "the owner's" : OURS }]), () => fail());
    assert.deepEqual(end, { held: ["#1379 (self_review)"], minutes: 60 });
  });

  test("goes on under the owner's Prepare restart once its own is cleared, and never withdraws that one", async () => {
    const at = (ends: number) => (m: number) => shown(m < ends ? 1 : 0, [{ kind: "restart", reason: m > 10 ? "the owner's" : OURS }]);
    const ended = await wait(at(90));
    assert.deepEqual([ended.end, ended.asked], [{}, []]);
    const held = await wait(at(250));
    assert.deepEqual(held.asked, []);
    assert.match(held.end.stop!, /after 120 minutes; Prepare restart is left on/);
  });

  test("asks once and stops when Prepare restart is already gone as it withdraws", async () => {
    const { end, asked } = await wait(() => shown(1), () => fail(409));
    assert.deepEqual(asked, [60]);
    assert.match(end.stop!, /already cleared when the script asked to withdraw it after 60 minutes, by Resume or a worker restart, with #1379/);
  });

  test("says an earlier lost withdrawal may have cleared it when a later one finds it gone", async () => {
    const { end, asked } = await wait(() => shown(1), (m) => fail(m > 60 ? 409 : 502));
    assert.deepEqual(asked, [60, 60.5]);
    assert.match(end.stop!, /or an earlier withdrawal of the script's own/);
  });

  test("waits for the Floor to name an item before it withdraws", async () => {
    const { asked } = await wait((m) => (m < 61 ? { ...shown(1), productionLine: [] } : shown(1)));
    assert.deepEqual(asked, [61]);
  });

  test("stops at once when the factory refuses the withdrawal", async () => {
    const { end, asked } = await wait(() => shown(1), () => fail(403));
    assert.deepEqual(asked, [60]);
    assert.match(end.stop!, /withdrawal failed \(no luck\).*Prepare restart is still on/);
  });

  for (const status of [undefined, 401, 502]) {
    test(`asks again at the next poll when the withdrawal ends with ${status ?? "no answer"}`, async () => {
      const { end, asked } = await wait(() => shown(1), (m) => { if (m < 61) fail(status); });
      assert.deepEqual(asked, [60, 60.5, 61]);
      assert.deepEqual(end, { held: ["#1379 (self_review)"], minutes: 61 });
    });
  }

  test("counts a withdrawal whose answer was lost as done once the Floor shows no Prepare restart", async () => {
    const { end } = await wait((m) => shown(1, m > 60 ? [] : undefined), () => fail());
    assert.deepEqual(end, { held: ["#1379 (self_review)"], minutes: 60 });
  });

  test("never claims a clearing that comes after the Floor showed the failed withdrawal hadn't gone through", async () => {
    // With no item to name, the script doesn't ask again.
    const { end, asked, minute } = await wait((m) => (m > 60 && m < 90 ? { ...shown(1), productionLine: [] } : shown(1, m >= 90 ? [] : undefined)), () => fail(502));
    assert.deepEqual(asked, [60]);
    assert.equal(minute, 90);
    assert.match(end.stop!, /cleared during the drain, by Resume or a worker restart;/);
  });

  test("says it can't tell who cleared Prepare restart when the Floor was away after the failed withdrawal", async () => {
    const { end } = await wait((m) => (m > 60 && m < 65 ? null : shown(1, m >= 65 ? [] : undefined)), () => fail(502));
    assert.equal(end.held, undefined);
    assert.match(end.stop!, /by Resume, a worker restart or the script's own withdrawal after 60 minutes.*#1379/);
  });

  test("never claims a clearing after a withdrawal that got a 401", async () => {
    const { end } = await wait((m) => shown(1, m > 60 ? [] : undefined), () => fail(401));
    assert.match(end.stop!, /cleared during the drain, by Resume or a worker restart;/);
  });

  test("signs in again at the next poll when the session ends at the withdrawal", async () => {
    let ms = 0, live = "first";
    const posted: number[] = [];
    const { floor, override } = floorSession({
      jar: "first",
      signIn: async () => (live = "second"),
      call: async (jar, path) => {
        if (path.endsWith("/overrides")) { posted.push(ms / 60_000); if (posted.length === 1) live = "ended"; }
        if (jar !== live) fail(401);
        return shown(1);
      },
    });
    const end = await waitForCells({
      reason: OURS, floor, withdraw: () => override("withdraw_restart", "r", { restart: OURS }),
      say: () => {}, now: () => ms, sleep: async (n: number) => { ms += n; },
    });
    assert.deepEqual(posted, [60, 60.5]);
    assert.deepEqual(end, { held: ["#1379 (self_review)"], minutes: 60 });
  });

  test("says the withdrawal failed when it never went through", async () => {
    // The 502s may have gone through, but the Floor shows Prepare restart still on. The last one, a 401, can't have.
    const { end } = await wait(() => shown(1), (m) => fail(m < 120 ? 502 : 401));
    assert.match(end.stop!, /after 120 minutes; the withdrawal failed \(no luck\); Prepare restart is left on/);
  });

  // The withdrawal at minute 60 or at the last poll loses its answer, and the time runs out before the Floor answers again.
  for (const [when, at, minutes] of [
    ["the Floor stays silent to the end", (m: number) => (m > 60 ? null : shown(1)), 60],
    ["it was sent at the last poll", (m: number) => (m < 120 ? { ...shown(1), productionLine: [] } : shown(1)), 120],
  ] as const) {
    test(`says at the limit that an unanswered withdrawal may have gone through when ${when}`, async () => {
      const { end, asked, minute } = await wait(at, () => fail());
      assert.deepEqual(asked, [minutes]);
      assert.equal(minute, 120);
      assert.match(end.stop!, new RegExp(`after 120 minutes; the withdrawal after ${minutes} minutes got no good answer \\(no luck\\) while #1379 \\(self_review\\) held the restart.*Prepare restart may be off`));
      assert.doesNotMatch(end.stop!, /left on/);
    });
  }

  test("stops when somebody else clears Prepare restart", async () => {
    assert.match((await wait((m) => shown(1, m > 10 ? [] : undefined))).end.stop!, /cleared during the drain/);
  });
});

// The script itself, against the real API behind a stand-in for the BFF's and Keycloak's sign-in.
test("watch-floor --approve approves a sign-off, and nothing else an item waits on (#411)", dbTest, async () => {
  const db = await startTestDb();
  const commits: string[] = [];
  const { app, close } = apiApp({
    pool: db.pool, issuer: "i", audience: "a", webhookSecret: "s", readBlob: async () => null, env: {},
    verify: async () => ({ issuer: "i", subject: "pia" }),
    repoHost: { commitFiles: async (c: { message: string }) => { commits.push(c.message); return "newlock"; } },
  } as unknown as Parameters<typeof apiApp>[0]);
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (req.url === "/auth/login") return void res.end('<form id="kc-form-login" action="/signed-in"></form>');
    if (req.url === "/signed-in") return void res.writeHead(200, { "set-cookie": "factory_session=x" }).end();
    const r = await app.request(req.url!.slice("/bff".length), { method: req.method, ...(req.method === "POST" && { body: Buffer.concat(chunks).toString() }) });
    res.writeHead(r.status).end(await r.text());
  });
  try {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const env = { ...process.env, FLOOR_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, FLOOR_USER: "pia", FLOOR_PASSWORD: "p" };
    const approve = (item: string) => new Promise<{ failed: boolean; stdout: string; stderr: string }>((done) =>
      execFile(process.execPath, [SCRIPT, "--approve", item], { env, timeout: 60_000 }, (e, stdout, stderr) => done({ failed: e !== null, stdout, stderr })));
    const insert = async (sql: string, p: unknown[] = []) => (await db.pool.query<{ id: string }>(`${sql} returning id`, p)).rows[0].id;
    await insert(`insert into "user" (issuer, subject, role, product_owner) values ('i', 'pia', 'owner', true)`);
    const source = await insert("insert into backlog_source (adapter, url) values ('fake', 'u')");
    const repo = await insert("insert into repo (host_adapter, url) values ('fake', 'https://github.com/o/r')");
    const files = JSON.stringify([{ path: "features/a.feature", reason: "Held", before: "a\n", after: "b\n" }]);
    const waiting = async (n: string, state: string, stage: string, lock: string | null, change: string | null) => {
      const item = await insert("insert into item (source_id, external_id, title, state) values ($1, $2, 't', $3)", [source, n, state]);
      await insert("insert into run (item_id, run_number, next_stage, scenarios_sha, features_lock_sha, repo_id, branch, feature_change) values ($1, 1, $2, 'sha1', $3, $4, 'b', $5)",
        [item, stage, lock, repo, change]);
      return item;
    };
    const standing = async (item: string) => (await db.pool.query(
      `select i.state, r.features_lock_sha as lock, (select count(*)::int from event where item_id = i.id and kind = 'decision') as decisions,
         (select count(*)::int from question where item_id = i.id and answer is null and closed_at is null) as open
       from item i join run r on r.item_id = i.id where i.id = $1`, [item])).rows[0];

    const change = await waiting("1", "FeatureChangeRequest", "green", "sha1", files);
    const question = await waiting("2", "NeedsInput", "red", null, null);
    await insert("insert into question (item_id, kind, body) values ($1, 'needs_input', 'which?')", [question]);
    for (const item of [change, question]) {
      const was = await standing(item);
      const r = await approve(item);
      assert.equal(r.failed, true, r.stdout);
      assert.match(r.stderr, /HTTP 409 .*isn't waiting for this decision/);
      assert.doesNotMatch(r.stdout, /approved/);
      assert.deepEqual(await standing(item), was);
    }
    assert.deepEqual(commits, []);

    // The worker queues the item again later, from the run the sign-off moved on.
    const signOff = await waiting("3", "SignOff", "sign-off", null, null);
    await insert("insert into question (item_id, kind, body) values ($1, 'sign_off', 'ok?')", [signOff]);
    const r = await approve(signOff);
    assert.equal(r.failed, false, r.stderr);
    assert.match(r.stdout, /^approved: applied; .*resumes at red/);
    assert.deepEqual(await standing(signOff), { state: "SignOff", lock: "sha1", decisions: 1, open: 0 });
  } finally {
    await new Promise((r) => server.close(r));
    await close();
    await db.stop();
  }
});
