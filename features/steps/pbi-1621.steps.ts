// Step definitions for features/pbi-1621-watch-floor-withdraws-its-restart-after-an-hour.feature.
//
// The Givens record what the fake Floor shows and when. "The restart script runs to its end" then runs the real script,
// `node .claude/skills/watch-floor/watch-floor.mjs --restart`, from its start to its exit.
//
// The scratch repo is a clone of a bare `origin`. "aaa111" and "bbb222" name its commits, each with a real SHA. The
// checkout and the services are on "aaa111", and origin's main on "bbb222".
//
// The stand-in for Aspire is a shell script named `aspire`, first on the PATH, that only records its arguments and the
// commit the checkout is on. Windows can't run it, so the scenarios skip there.
//
// The fake clock is a module loaded into the script's process ahead of the script. It stands still but for the waits the
// skill's own code asks of setTimeout, each of which moves it on by that long and ends at once, so no result depends on
// how fast the machine is. Node's own timers stay real, and AbortSignal.timeout never fires. The module writes the time
// that has passed to a file before a wait ends, and the fake Floor reads it there.
//
// The fake Floor is the BFF and Keycloak in one HTTP server. It answers as the real one does (src/api/main.ts,
// src/api/reads.ts, src/store/overrides.ts): Resume lifts Prepare restart, Drain and Pause alike, a withdrawal
// clears only the Prepare restart posted with the reason it gives, an item whose cell has
// ended its claim is back in the queue, and a restarted worker clears Prepare restart.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";

const WATCH = join(process.cwd(), ".claude", "skills", "watch-floor", "watch-floor.mjs");
const RUN_LIMIT_MS = 240_000;
const long = { timeout: RUN_LIMIT_MS + 60_000 };
const MINUTE_MS = 60_000;
const NAMES = ["aaa111", "bbb222"];
const SERVICES = ["api", "cell-api", "bff", "worker"];
const LIFTED_BY_RESUME = ["pause", "drain", "kill", "restart"];

/** A request to withdraw Prepare restart, the minute it came and whether the factory took it. */
type Withdrawal = { minute: number; taken: boolean };
type Ctx = {
  from?: string; // the commit the services run
  to?: string; // the commit the restart is for
  foundInForce?: boolean; // whether Prepare restart is in force when the script starts
  cells: Map<string, number>; // each item's external id, with the minute its cell ends its claim
  silent?: { from: number; to: number }; // the minutes between which the Floor gives no answer
  refuses?: boolean; // whether the factory refuses each Resume
  drainAt?: number; // the minute the owner sets Drain
  inForce: Map<string, string>; // the factory-wide overrides in force, each kind with its reason
  drained: boolean; // whether the owner has set Drain yet
  posted: boolean; // whether the script posted Prepare restart
  withdrawals: Withdrawal[];
  dir?: string;
  server?: Server;
  shas?: Map<string, string>;
  run?: { out: string; aspire: string[] };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1621?: Ctx };
  return (w.pbi1621 ??= { cells: new Map(), inForce: new Map(), drained: false, posted: false, withdrawals: [] });
}

After({ tags: "@pbi-1621" }, async function () {
  const c = ctx(this);
  if (c.server) {
    const closed = new Promise<void>((ok) => c.server!.close(() => ok()));
    c.server.closeAllConnections();
    await closed;
  }
  if (c.dir) rmSync(c.dir, { recursive: true, force: true });
});

const CLOCK = `import { writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import timers from "node:timers/promises";
const RealDate = Date;
const start = RealDate.now();
let passed = 0;
const tell = () => writeFileSync(process.env.PBI1621_CLOCK, String(passed));
tell();
// The stack's lines are "Error", this function, the stand-in that called it, and that one's caller.
const fromSkill = () => (new Error().stack.split("\\n")[3] ?? "").includes("/skills/watch-floor/");
const wait = (ms, then) => setImmediate(() => { passed += Number(ms) || 0; tell(); then(); });
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(start + passed); }
  static now() { return start + passed; }
};
const realNow = performance.now.bind(performance);
performance.now = function now() { return fromSkill() ? passed : realNow(); };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = Object.assign(function setTimeout(fn, ms, ...args) {
  return fromSkill() ? wait(ms, () => fn(...args)) : realSetTimeout(fn, ms, ...args);
}, realSetTimeout);
const realPromised = timers.setTimeout;
timers.setTimeout = function setTimeout(ms, value, options) {
  return fromSkill() ? new Promise((ok) => wait(ms, () => ok(value))) : realPromised(ms, value, options);
};
syncBuiltinESMExports();
AbortSignal.timeout = () => new AbortController().signal;
`;

const readLines = (path: string): string[] => readFileSync(path, "utf8").split("\n").filter(Boolean);

/** An environment of the scenario's own for git: no GIT_* from whoever runs the suite, no global or system config. */
function gitEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("GIT_")) env[k] = v;
  return {
    ...env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
  };
}

/** Starts the fake Floor, which reads the fake clock and what the stand-in for Aspire was asked from the files named. Answers its URL. */
async function startFloor(c: Ctx, clockFile: string, aspireFile: string): Promise<string> {
  let zero: number | undefined; // the clock when the script posted Prepare restart or found it in force
  const clock = () => Number(readFileSync(clockFile, "utf8"));
  const minute = () => (zero === undefined ? 0 : (clock() - zero) / MINUTE_MS);
  let workerRestarted = false;
  if (c.foundInForce) c.inForce.set("restart", "The owner prepares a restart.");

  /** Brings what the Floor shows up to the clock: the owner's Drain, and the worker's restart. */
  const catchUp = () => {
    if (c.drainAt !== undefined && !c.drained && minute() >= c.drainAt) {
      c.drained = true;
      c.inForce.set("drain", "The owner drains the factory.");
    }
    if (!workerRestarted && readLines(aspireFile).some((l) => restartOf(l)?.service === "worker")) {
      workerRestarted = true;
      c.inForce.delete("restart");
    }
  };
  const floor = () => {
    if (c.foundInForce) zero ??= clock();
    const row = (n: string, more: object) => ({
      id: `00000000-0000-4000-8000-${n.padStart(12, "0")}`, external_id: n, repo: "o/r", title: `Item ${n}`, partOf: null, waitsOn: [], badges: [], ...more,
    });
    const cells = [...c.cells];
    const running = cells.filter(([, ends]) => minute() < ends);
    const ended = cells.filter(([, ends]) => minute() >= ends);
    const restart = c.inForce.get("restart");
    return {
      waitingOnYou: [],
      productionLine: [
        ...running.map(([n]) => row(n, { state: "InProgress", stage: "self_review" })),
        ...ended.map(([n]) => row(n, { state: "Queued", stage: null, resumes_at: "open_pr" })),
      ],
      productionMore: 0, failed: [], waitingCount: 0, capacity: 4, keys: {}, baseFails: [], mainBreaks: [],
      factory: [...c.inForce].map(([kind, reason]) => ({ kind, reason })),
      restart: restart === undefined ? null : { running: running.length, reason: restart },
      ...(restart !== undefined || c.inForce.has("drain") ? { running: running.length } : {}),
      cellImage: { started: shaOf(c, workerRestarted ? c.to! : c.from!), built: null, restart: workerRestarted ? null : shaOf(c, c.to!) },
      canOperate: true, claudeToken: null,
    };
  };
  const override = (body: string): { status: number; error?: string } => {
    const { kind, reason, restart } = JSON.parse(body) as { kind?: string; reason?: string; restart?: string };
    if (!kind || !["resume", "withdraw_restart", ...LIFTED_BY_RESUME].includes(kind) || !reason?.trim()) {
      return { status: 400, error: "an override needs a kind that fits its scope and a reason" };
    }
    if (kind === "resume") {
      c.withdrawals.push({ minute: minute(), taken: !c.refuses });
      if (c.refuses) return { status: 403, error: "you can't override the factory" };
      for (const k of LIFTED_BY_RESUME) c.inForce.delete(k);
      return { status: 201 };
    }
    if (kind === "withdraw_restart") {
      const found = restart !== undefined && c.inForce.get("restart") === restart;
      c.withdrawals.push({ minute: minute(), taken: found && !c.refuses });
      if (c.refuses) return { status: 403, error: "you can't override the factory" };
      if (!found) return { status: 409, error: "no Prepare restart you posted with that reason is in force" };
      c.inForce.delete("restart");
      return { status: 200 };
    }
    if (kind === "restart") {
      c.posted = true;
      zero ??= clock();
    }
    c.inForce.set(kind, reason);
    return { status: 201 };
  };

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const send = (status: number, body: string, headers: Record<string, string> = {}) => { res.writeHead(status, headers); res.end(body); };
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => { body += chunk; });
    req.on("end", () => {
      catchUp();
      if (c.silent && minute() >= c.silent.from && minute() < c.silent.to) return void req.socket.destroy();
      const what = `${req.method} ${path}`;
      if (what === "GET /auth/login") return send(200, `<html><form id="kc-form-login" action="/kc/login" method="post"></form></html>`);
      if (what === "POST /kc/login") return send(302, "", { location: "/", "set-cookie": "factory_session=s; Path=/; HttpOnly" });
      if (what === "GET /") return send(200, "<html>Floor</html>");
      if (what === "GET /bff/v1/floor") return send(200, JSON.stringify(floor()));
      if (what === "POST /bff/v1/overrides") {
        const { status, error } = override(body);
        return send(status, JSON.stringify(error ? { error } : { ok: true }));
      }
      send(404, "{}");
    });
  });
  c.server = server;
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Runs the restart script to its exit. Fails when it didn't exit by itself, or never got as far as waiting for the cells. */
async function runRestart(c: Ctx): Promise<void> {
  assert.ok(c.from && c.to && c.foundInForce !== undefined && c.cells.size, "the Givens don't say all the Floor shows");
  const dir = mkdtempSync(join(tmpdir(), "pbi-1621-"));
  c.dir = dir;
  const at = (name: string) => join(dir, name);
  const home = at("home"), bin = at("bin"), origin = at("origin.git"), dev = at("dev"), work = at("work");
  const aspire = at("aspire-calls"), clockFile = at("clock"), clock = at("clock.mjs");
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(join(home, "gitconfig"), "");
  writeFileSync(aspire, "");
  writeFileSync(clockFile, "0");
  writeFileSync(clock, CLOCK);
  writeFileSync(join(bin, "aspire"), `#!/bin/sh\nprintf '%s\\n' "$(git rev-parse HEAD) $*" >> "$PBI1621_ASPIRE"\n`, { mode: 0o755 });

  const env = gitEnv(home);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "clone", "-q", origin, dev);
  git(dev, "checkout", "-q", "-B", "main");
  c.shas = new Map();
  for (const name of NAMES) {
    mkdirSync(join(dev, "src", "worker"), { recursive: true });
    writeFileSync(join(dev, "src", "worker", "poller.ts"), `export const at = "${name}";\n`);
    git(dev, "add", "-A");
    git(dev, "commit", "-q", "-m", name);
    c.shas.set(name, git(dev, "rev-parse", "HEAD"));
  }
  const push = (name: string) => git(dev, "push", "-q", "origin", `${shaOf(c, name)}:refs/heads/main`);
  push(c.from);
  git(dir, "clone", "-q", origin, work);
  push(c.to);

  const url = await startFloor(c, clockFile, aspire);
  const ran = await new Promise<{ code: number | null; out: string }>((ok) => {
    execFile(process.execPath, ["--import", pathToFileURL(clock).href, WATCH, "--restart"], {
      cwd: work, encoding: "utf8", timeout: RUN_LIMIT_MS,
      env: {
        ...env, PATH: `${bin}${delimiter}${process.env.PATH}`, PBI1621_ASPIRE: aspire, PBI1621_CLOCK: clockFile,
        FLOOR_URL: url, FLOOR_USER: "owner", FLOOR_PASSWORD: "pw",
      },
    }, (err, stdout, stderr) => ok({ code: err ? (typeof err.code === "number" ? err.code : null) : 0, out: `${stdout}${stderr}` }));
  });
  assert.notEqual(ran.code, null, `the restart script was killed or never ran to its own exit:\n${ran.out}`);
  assert.equal(c.posted, !c.foundInForce, `the restart script posts Prepare restart only when none is in force:\n${ran.out}`);
  assert.ok(Number(readFileSync(clockFile, "utf8")) > 0, `the restart script never waited for the cells:\n${ran.out}`);
  c.run = { out: ran.out, aspire: readLines(aspire) };
}

function shaOf(c: Ctx, name: string): string {
  const s = c.shas?.get(name);
  assert.ok(s, `the scratch repo has no commit ${name}`);
  return s;
}
const short = (c: Ctx, name: string): string => shaOf(c, name).slice(0, 7);
const known = (name: string): string => { assert.ok(NAMES.includes(name), `the scratch repo has no commit ${name}`); return name; };

/** The service a recorded call to Aspire starts, stops or restarts, and the commit the checkout was on, or null for a call that only reads. */
function restartOf(call: string): { sha: string; service: string } | null {
  const [sha, command, service] = call.split(" ");
  return command === "resource" ? { sha: sha!, service: service! } : null;
}

function ranOf(world: object) {
  const c = ctx(world);
  assert.ok(c.run, "the restart script didn't run");
  const lines = c.run.out.split("\n").filter((l) => l.trim());
  return { c, ...c.run, lines, last: lines.at(-1) ?? "" };
}

/** An item's number as the scenarios write it, "#1379", without its "#". */
function numberOf(item: string): string {
  const n = /^#(\d+)$/.exec(item)?.[1];
  assert.ok(n, `"${item}" isn't an item's number`);
  return n;
}
const names = (line: string, item: string): boolean => new RegExp(`#${numberOf(item)}(?!\\d)`).test(line);

// --- What the Floor shows -------------------------------------------------------------------------------------------

Given("the factory runs commit {string} and its Floor asks for a restart onto commit {string}", function (from: string, to: string) {
  const c = ctx(this);
  c.from = known(from);
  c.to = known(to);
});

Given("no Prepare restart is in force when the restart script starts", function () {
  ctx(this).foundInForce = false;
});

Given("Prepare restart is already in force when the restart script starts", function () {
  ctx(this).foundInForce = true;
});

Given("the cell of item {string} runs for {int} more minutes", function (item: string, minutes: number) {
  ctx(this).cells.set(numberOf(item), minutes);
});

Given("the fake Floor gives no answer from minute {int} to minute {int}", function (from: number, to: number) {
  ctx(this).silent = { from, to };
});

Given("the factory refuses every request to withdraw Prepare restart", function () {
  ctx(this).refuses = true;
});

Given("the owner sets Drain at minute {int}", function (minute: number) {
  ctx(this).drainAt = minute;
});

// --- The run --------------------------------------------------------------------------------------------------------

When("the restart script runs to its end", long, async function () {
  // Windows passes over a shell script named aspire and runs the machine's own aspire.exe, which controls the real factory.
  if (process.platform === "win32") return "skipped";
  await runRestart(ctx(this));
});

// --- What was posted to the factory ---------------------------------------------------------------------------------

Then("the restart script withdrew its Prepare restart, no sooner than {int} minutes after posting it", function (minutes: number) {
  const { c, out } = ranOf(this);
  assert.ok(c.posted, `the restart script posted no Prepare restart of its own:\n${out}`);
  assert.ok(c.withdrawals.some((w) => w.taken), `the restart script didn't withdraw its Prepare restart:\n${out}`);
  const first = c.withdrawals[0]!.minute;
  assert.ok(first >= minutes, `the restart script withdrew its Prepare restart after ${first} minutes, not ${minutes} or more:\n${out}`);
});

Then("the restart script asked the factory to withdraw Prepare restart", function () {
  const { c, out } = ranOf(this);
  assert.ok(c.withdrawals.length, `the restart script never asked the factory to withdraw Prepare restart:\n${out}`);
});

Then("the restart script never asked the factory to withdraw Prepare restart", function () {
  const { c, out } = ranOf(this);
  assert.deepEqual(c.withdrawals, [], `the restart script asked the factory to withdraw Prepare restart:\n${out}`);
});

Then("Prepare restart is no longer in force on the fake Floor", function () {
  const { c, out } = ranOf(this);
  assert.ok(!c.inForce.has("restart"), `Prepare restart is still in force:\n${out}`);
});

Then("Prepare restart is still in force on the fake Floor", function () {
  const { c, out } = ranOf(this);
  assert.ok(c.inForce.has("restart"), `Prepare restart is no longer in force:\n${out}`);
});

Then("the owner's Drain was never lifted", function () {
  const { c, out } = ranOf(this);
  assert.ok(c.drained, `the restart script ended before the owner set Drain:\n${out}`);
  assert.ok(c.inForce.has("drain"), `the owner's Drain was lifted:\n${out}`);
});

// --- What was asked of Aspire ---------------------------------------------------------------------------------------

Then("the restart script restarted no service", function () {
  const { aspire, out } = ranOf(this);
  assert.deepEqual(aspire.filter(restartOf), [], `the restart script restarted a service:\n${out}`);
});

Then("the restart script restarted the services onto commit {string}", function (name: string) {
  const { c, aspire, out } = ranOf(this);
  const want = SERVICES.map((service) => ({ sha: shaOf(c, name), service }));
  assert.deepEqual(aspire.map(restartOf).filter(Boolean), want, `the restart script didn't restart each service with the checkout on ${name}:\n${out}`);
});

// --- What the script printed ----------------------------------------------------------------------------------------

Then("the restart script names item {string} as holding the restart", function (item: string) {
  const { lines, out } = ranOf(this);
  assert.ok(lines.some((l) => names(l, item) && /\b(held|holds|holding)\b/i.test(l)), `no line names ${item} as holding the restart:\n${out}`);
});

Then("the restart script says the factory stays on commit {string}", function (name: string) {
  const { c, lines, out } = ranOf(this);
  const sha = short(c, name);
  assert.ok(lines.some((l) => l.includes(sha) && /\b(stays|still|keeps|remains)\b/i.test(l)), `no line says the factory stays on ${name} (${sha}):\n${out}`);
});

Then("the restart script's last line says the withdrawal failed and Prepare restart is still on", function () {
  const { last, out } = ranOf(this);
  assert.match(last, /withdr[ae]w/i, `the last line doesn't speak of the withdrawal:\n${out}`);
  assert.match(last, /\b(failed|refused|couldn't|could not)\b/i, `the last line doesn't say the withdrawal failed:\n${out}`);
  assert.match(last, /Prepare restart (is|stays|remains) (still |left )?(on|in force)\b/i, `the last line doesn't say Prepare restart is still on:\n${out}`);
});

Then("the restart script's last line says the factory runs commit {string}", function (name: string) {
  const { c, last, out } = ranOf(this);
  assert.ok(last.includes(`the factory runs ${short(c, name)}`), `the last line doesn't say the factory runs ${name}:\n${out}`);
});

Then("the restart script's last line names item {string}", function (item: string) {
  const { last, out } = ranOf(this);
  assert.ok(names(last, item), `the last line doesn't name ${item}:\n${out}`);
});

Then("the restart script's last line doesn't name item {string}", function (item: string) {
  const { last, out } = ranOf(this);
  assert.ok(!names(last, item), `the last line names ${item}:\n${out}`);
});

Then("the restart script's last line says to run {string} again once the items it names have left their stage", function (flag: string) {
  const { last, out } = ranOf(this);
  assert.ok(last.includes(flag) && /\bagain\b/i.test(last), `the last line doesn't say to run ${flag} again:\n${out}`);
  assert.match(last, /\b(once|when|after)\b.*\bleft\b.*\bstages?\b/i, `the last line doesn't say to wait until the items have left their stage:\n${out}`);
});
