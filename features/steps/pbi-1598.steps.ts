// Step definitions for features/pbi-1598-restart-done-when-main-moves-on.feature.
//
// The Givens record what the scenario's Floor shows. "The restart waits for the worker" then runs the real restart,
// `node .claude/skills/watch-floor/watch-floor.mjs --restart`, from its start to its exit, so the Background's drain and
// service restart happen in that run too. The step fails if the run didn't get through them.
//
// The scratch repo is a clone of a bare `origin`. "aaa111", "bbb222" and "ccc333" name its commits, each with a real SHA.
// The checkout and the services are on "aaa111", and origin's main on "bbb222". When the Floor is to ask for "ccc333",
// that commit is pushed to origin's main once Prepare restart is posted, after the restart picked "bbb222".
//
// The stand-in for Aspire is a shell script named `aspire`, first on the PATH, that only records its arguments.
// Windows can't run it, so the scenarios skip there.
//
// The fake Floor is the BFF and Keycloak in one HTTP server. Until the stand-in has been asked to restart the worker, it
// shows the services on "aaa111", asks for a restart onto "bbb222" and, once Prepare restart is posted, shows it in force
// with no cell running. After that it shows what the Givens say, counting its reads from the first one.
//
// The fake clock is a module loaded into the restart's process ahead of the script. A wait the skill's own code asks of
// setTimeout moves the clock on by that long and ends at once, and Date reads that clock. Node's own timers, such as
// fetch's, stay real. AbortSignal.timeout never fires, so a slow machine can't turn a Floor read into a missed one.
//
// All of them append to one events file, a line each, so the order of Floor reads and printed lines is known.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";

const WATCH = join(process.cwd(), ".claude", "skills", "watch-floor", "watch-floor.mjs");
const RUN_LIMIT_MS = 240_000;
const long = { timeout: RUN_LIMIT_MS + 60_000 };
const TEN_MINUTES_MS = 600_000;
const NAMES = ["aaa111", "bbb222", "ccc333"];

type Ctx = {
  from?: string; // the commit the services ran before the restart
  to?: string; // the commit the restart is for
  worker?: (read: number) => string; // the commit the worker runs at the nth read of the Floor after the restart
  inForce?: (read: number) => boolean; // whether Prepare restart is in force at that read
  asks?: string | null; // the commit the Floor then asks for a restart onto, null for none
  dir?: string;
  server?: Server;
  shas?: Map<string, string>;
  run?: { code: number | null; out: string; events: string[] };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1598?: Ctx };
  return (w.pbi1598 ??= {});
}

After({ tags: "@pbi-1598" }, async function () {
  const c = ctx(this);
  if (c.server) {
    const closed = new Promise<void>((ok) => c.server!.close(() => ok()));
    c.server.closeAllConnections();
    await closed;
  }
  if (c.dir) rmSync(c.dir, { recursive: true, force: true });
});

const CLOCK = `import { appendFileSync } from "node:fs";
const events = process.env.PBI1598_EVENTS;
const note = (line) => appendFileSync(events, line + "\\n");
const RealDate = Date;
const realSetTimeout = globalThis.setTimeout;
let ahead = 0;
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + ahead); }
  static now() { return RealDate.now() + ahead; }
};
globalThis.setTimeout = Object.assign(function setTimeout(fn, ms, ...args) {
  const caller = new Error().stack.split("\\n")[2] ?? "";
  if (!caller.includes("/skills/watch-floor/")) return realSetTimeout(fn, ms, ...args);
  return setImmediate(() => { ahead += ms; note("wait " + ms); fn(...args); });
}, realSetTimeout);
AbortSignal.timeout = () => new AbortController().signal;
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...rest) => { note("print " + JSON.stringify(String(chunk))); return write(chunk, ...rest); };
`;

const readEvents = (path: string): string[] => readFileSync(path, "utf8").split("\n").filter(Boolean);
const isWorkerRestart = (event: string): boolean => event.startsWith("aspire resource worker restart ");

/** An environment of the scenario's own for git: no GIT_* from whoever runs the suite, no global or system config. */
function gitEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("GIT_")) env[k] = v;
  return {
    ...env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
  };
}

/** Starts the fake Floor. moveMainOn runs once, when Prepare restart is posted. Answers its URL. */
async function startFloor(c: Ctx, events: string, sha: (name: string) => string, moveMainOn: () => void): Promise<string> {
  let posted = false;
  let reads = 0;
  const floor = () => {
    let started = c.from!, asks: string | null = c.to!, inForce = posted;
    if (readEvents(events).some(isWorkerRestart)) {
      reads++;
      appendFileSync(events, `floor-read ${reads}\n`);
      started = c.worker!(reads);
      asks = c.asks!;
      inForce = c.inForce!(reads);
    }
    return {
      waitingOnYou: [], productionLine: [], productionMore: 0, failed: [], waitingCount: 0, capacity: 4, factory: [], keys: {},
      baseFails: [], mainBreaks: [], restart: inForce ? { running: 0, reason: "r" } : null,
      cellImage: { started: sha(started), built: null, restart: asks === null ? null : sha(asks) },
      canOperate: true, claudeToken: null,
    };
  };
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const send = (status: number, body: string, headers: Record<string, string> = {}) => { res.writeHead(status, headers); res.end(body); };
    req.resume();
    req.on("end", () => {
      const what = `${req.method} ${path}`;
      if (what === "GET /auth/login") return send(200, `<html><form id="kc-form-login" action="/kc/login" method="post"></form></html>`);
      if (what === "POST /kc/login") return send(302, "", { location: "/", "set-cookie": "factory_session=s; Path=/; HttpOnly" });
      if (what === "GET /") return send(200, "<html>Floor</html>");
      if (what === "GET /bff/v1/floor") return send(200, JSON.stringify(floor()));
      if (what === "POST /bff/v1/overrides") {
        if (!posted) { posted = true; moveMainOn(); }
        return send(200, "{}");
      }
      send(404, "{}");
    });
  });
  c.server = server;
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Runs the restart to its exit and checks it got as far as waiting for the worker. */
async function runRestart(c: Ctx): Promise<void> {
  assert.ok(c.from && c.to && c.worker && c.inForce && c.asks !== undefined, "the Givens don't say all the Floor shows");
  const dir = mkdtempSync(join(tmpdir(), "pbi-1598-"));
  c.dir = dir;
  const at = (name: string) => join(dir, name);
  const [home, bin, origin, dev, work, events, clock] = ["home", "bin", "origin.git", "dev", "work", "events", "clock.mjs"].map(at) as [string, string, string, string, string, string, string];
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(join(home, "gitconfig"), "");
  writeFileSync(events, "");
  writeFileSync(clock, CLOCK);
  writeFileSync(join(bin, "aspire"), `#!/bin/sh\nprintf '%s\\n' "aspire $*" >> "$PBI1598_EVENTS"\n`, { mode: 0o755 });

  const env = gitEnv(home);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "clone", "-q", origin, dev);
  git(dev, "checkout", "-q", "-B", "main");
  const shas = new Map<string, string>();
  for (const name of NAMES) {
    mkdirSync(join(dev, "src", "worker"), { recursive: true });
    writeFileSync(join(dev, "src", "worker", "poller.ts"), `export const at = "${name}";\n`);
    git(dev, "add", "-A");
    git(dev, "commit", "-q", "-m", name);
    shas.set(name, git(dev, "rev-parse", "HEAD"));
  }
  c.shas = shas;
  const sha = (name: string) => shaOf(c, name);
  const push = (name: string) => git(dev, "push", "-q", "origin", `${sha(name)}:refs/heads/main`);
  push(c.from);
  git(dir, "clone", "-q", origin, work);
  push(c.to);

  const { asks, to } = c;
  const url = await startFloor(c, events, sha, () => { if (asks !== null && asks !== to) push(asks!); });
  const ran = await new Promise<{ code: number | null; out: string }>((ok) => {
    execFile(process.execPath, ["--import", pathToFileURL(clock).href, WATCH, "--restart"], {
      cwd: work, encoding: "utf8", timeout: RUN_LIMIT_MS,
      env: {
        ...env, PATH: `${bin}${delimiter}${process.env.PATH}`, PBI1598_EVENTS: events,
        FLOOR_URL: url, FLOOR_USER: "owner", FLOOR_PASSWORD: "pw",
      },
    }, (err, stdout, stderr) => ok({ code: err ? (typeof err.code === "number" ? err.code : null) : 0, out: `${stdout}${stderr}` }));
  });
  c.run = { ...ran, events: readEvents(events) };
  assert.ok(ran.out.includes(`posted Prepare restart for ${short(c, c.to)}`), `the restart didn't post Prepare restart for ${c.to}:\n${ran.out}`);
  assert.ok(ran.out.includes("no cell running"), `the restart didn't drain the factory:\n${ran.out}`);
  assert.ok(c.run.events.some(isWorkerRestart), `the restart didn't restart the worker:\n${ran.out}`);
  assert.equal(git(work, "rev-parse", "HEAD"), sha(c.to), `the restart didn't bring the checkout to ${c.to}`);
  assert.ok(c.run.events.includes("floor-read 1"), `the restart didn't read the Floor after it restarted the worker:\n${ran.out}`);
}

function shaOf(c: Ctx, name: string): string {
  const s = c.shas?.get(name);
  assert.ok(s, `the scratch repo has no commit ${name}`);
  return s;
}
const short = (c: Ctx, name: string): string => shaOf(c, name).slice(0, 7);

function ranOf(world: object) {
  const { run } = ctx(world);
  assert.ok(run, "the restart didn't run");
  return { ...run, lines: run.out.split("\n") };
}

const isStop = (line: string): boolean => /(^|\s)STOP: /.test(line);
const known = (name: string): string => { assert.ok(NAMES.includes(name), `the scratch repo has no commit ${name}`); return name; };

/** The scenario's context, once the Background has run and while no earlier Given has set this value: a second would overwrite it unseen. */
function unsaid(world: object, key: "worker" | "inForce" | "asks", what: string): Ctx {
  const c = ctx(world);
  assert.ok(c.from && c.to, "the Background names no commits to restart from and onto");
  assert.equal(c[key], undefined, `the scenario already says ${what}`);
  return c;
}

// --- Background -----------------------------------------------------------------------------------------------------

Given("the services ran commit {string} when the Floor asked for a restart onto commit {string}", function (from: string, to: string) {
  const c = ctx(this);
  c.from = known(from);
  c.to = known(to);
});

Given("the watch-floor restart has drained the factory and restarted the services onto commit {string}", function (to: string) {
  assert.equal(to, ctx(this).to, "the restart is for the commit the Floor asked for"); // the When's run does it, and checks it
});

// --- What the Floor shows after the restart -------------------------------------------------------------------------

Given("the worker now runs commit {string}", function (name: string) {
  known(name);
  unsaid(this, "worker", "which commit the worker runs").worker = () => name;
});

Given("the worker still runs commit {string} the first time the restart reads the Floor, and commit {string} from the second time on", function (first: string, then: string) {
  known(first);
  known(then);
  unsaid(this, "worker", "which commit the worker runs").worker = (read) => (read === 1 ? first : then);
});

Given("the worker still runs commit {string} however often the restart reads the Floor", function (name: string) {
  known(name);
  unsaid(this, "worker", "which commit the worker runs").worker = () => name;
});

Given("Prepare restart is now cleared", function () {
  unsaid(this, "inForce", "whether Prepare restart is in force").inForce = () => false;
});

Given("Prepare restart is still in force the first time the restart reads the Floor, and cleared from the second time on", function () {
  unsaid(this, "inForce", "whether Prepare restart is in force").inForce = (read) => read === 1;
});

Given("the Floor now asks for a restart onto commit {string}", function (name: string) {
  unsaid(this, "asks", "what the Floor asks for").asks = known(name);
});

Given("the Floor now asks for no restart", function () {
  unsaid(this, "asks", "what the Floor asks for").asks = null;
});

// --- The restart ----------------------------------------------------------------------------------------------------

// Windows passes over a shell script named aspire and runs the machine's own aspire.exe, which controls the real factory.
const noStandIn = process.platform === "win32";

When("the restart waits for the worker", long, async function () {
  if (noStandIn) return "skipped";
  await runRestart(ctx(this));
});

When("the restart waits for the worker and 10 minutes pass on the fake clock", long, async function () {
  if (noStandIn) return "skipped";
  const c = ctx(this);
  await runRestart(c);
  const { events, out } = ranOf(this);
  const waited = events.slice(events.findIndex(isWorkerRestart))
    .filter((e) => e.startsWith("wait ")).reduce((sum, e) => sum + Number(e.slice("wait ".length)), 0);
  assert.ok(waited >= TEN_MINUTES_MS, `the restart waited ${waited} ms on the fake clock for the worker, not 10 minutes:\n${out}`);
});

Then("the restart prints {string} with commit {string}", function (text: string, name: string) {
  const { lines, out } = ranOf(this);
  const want = `${text} ${short(ctx(this), name)}`;
  assert.ok(lines.some((l) => l.includes(want)), `the restart didn't print "${want}":\n${out}`);
});

Then("the restart read the Floor at least {int} times before it printed that line", function (n: number) {
  const { events, out } = ranOf(this);
  const printed = events.findIndex((e) => e.startsWith("print ") && e.includes("done: the factory runs"));
  assert.notEqual(printed, -1, `the restart didn't print that line:\n${out}`);
  const reads = events.slice(0, printed).filter((e) => e.startsWith("floor-read ")).length;
  assert.ok(reads >= n, `the restart read the Floor ${reads} time(s) before it printed that line:\n${out}`);
});

Then("the restart names commit {string} as still needing a restart", function (name: string) {
  const { lines, out } = ranOf(this);
  const sha = short(ctx(this), name);
  assert.ok(lines.some((l) => !isStop(l) && l.includes(sha) && /restart/i.test(l)), `no line names ${name} (${sha}) as needing a restart:\n${out}`);
});

Then("the restart names no commit as still needing a restart", function () {
  const c = ctx(this);
  const { lines, out } = ranOf(this);
  const others = (out.match(/\b[0-9a-f]{7,40}\b/g) ?? []).filter((s) => !shaOf(c, c.to!).startsWith(s));
  assert.deepEqual(others, [], `the restart names a commit other than ${c.to}:\n${out}`);
  const after = lines.slice(lines.findIndex((l) => l.includes("done: the factory runs")));
  assert.ok(!after.some((l) => /restart/i.test(l)), `the restart speaks of a restart once it is done:\n${out}`);
});

Then("the restart prints no STOP line", function () {
  const { lines, out } = ranOf(this);
  assert.ok(!lines.some(isStop), `the restart printed a STOP line:\n${out}`);
});

Then("the restart ends on a STOP line that names commit {string}", function (name: string) {
  const { lines, out } = ranOf(this);
  const last = lines.filter(Boolean).at(-1) ?? "";
  assert.ok(isStop(last), `the restart didn't end on a STOP line:\n${out}`);
  assert.ok(last.includes(short(ctx(this), name)), `the STOP line doesn't name ${name}: ${last}`);
});

Then("the restart doesn't print {string}", function (text: string) {
  const { out } = ranOf(this);
  assert.ok(!out.includes(text), `the restart printed "${text}":\n${out}`);
});

Then("the restart exits with code 0", function () {
  const { code, out } = ranOf(this);
  assert.equal(code, 0, `the restart exited with code ${code}:\n${out}`);
});

Then("the restart exits with a code other than 0", function () {
  const { code, out } = ranOf(this);
  assert.ok(code !== null, `the restart was killed or never ran to its own exit:\n${out}`);
  assert.notEqual(code, 0, `the restart exited with code 0:\n${out}`);
});
