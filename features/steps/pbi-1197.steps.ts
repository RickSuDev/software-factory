// Step definitions for features/pbi-1197-test-images-fetched-before-tests-with-retries.feature.
//
// The fetch is scripts/fetch-test-images.ts (src/bdd/test-images.ts holds its work). The scenarios expect:
// - "the images are fetched before the tests" runs `node scripts/fetch-test-images.ts` on its own in the scratch copy.
//   Its exit code 0 is what lets the tests start, as `npm test` and `npm run bdd` run it first;
// - `npm test` and `npm run bdd` run that fetch before their first test, in the scratch copy as in the repo;
// - the fetch asks Docker through the `docker` command on PATH: `docker image inspect <image>` (or `docker inspect`,
//   or `docker images -q <image>`) to ask whether the machine has an image, and `docker pull <image>` to download it;
// - its waits go through the file src/bdd/test-images.ts's CLOCK_ENV names: each wait appends its length in
//   milliseconds as a line of its own and returns at once.
//
// The scratch copy is the repo as it stands, without .git, reports, docs, any test file, feature file or item's step
// file, with node_modules a link to the repo's. Its tests are two stand-in tests: src/stand-in.test.ts, which
// `npm test` runs, and features/stand-in.feature, which `npm run bdd` runs. Each appends "test started <name>" to the
// events file PBI1197_EVENTS names as it starts.
//
// The stand-in Docker is a `docker` command first on PATH, so it shadows any real one. It keeps its state in
// state.json in the scenario's directory: whether the machine has Docker at all, the images the machine has, and how
// each download of an image is answered, by try, with a default for the rest. It records each request in requests.log,
// with the fake clock's time then: the sum of the waits the fetch wrote to the clock file. A download it answers with
// the image adds the image to the machine and appends "pull <image> ok" to the events file. One it answers with a 502
// or a 503 fails with Docker's words for it, which name the try, so a message can be matched to its try. On a machine
// with no Docker it still records the request, marked absent, and fails as a missing command does. DOCKER_HOST names a
// socket the step listens on, so a reach for Docker's API, as Testcontainers makes, is counted too.
//
// Unless a scenario says otherwise, FACTORY_PG_BIN isn't set in the runs.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { CLOCK_ENV, TEST_IMAGES } from "../../src/bdd/test-images.ts";
import { RUN_PROCESSES } from "../../src/bdd/scenario-processes.ts";
import { WATCH_FILE, WATCH_PARENT } from "../../src/bdd/watch-file.ts";
import { REGISTRY_ENV } from "../../src/store/test-db-registry.ts";
import { inNestedSlot } from "../support/nested-runs.ts";
import { run } from "./pbi-390.steps.ts";

const repo = process.cwd();
const RUN_MS = 5 * 60_000;
const runStep = { timeout: RUN_MS + 60_000 };

/** How a download is answered: with the image, or with Docker Hub's 502 or 503. */
type Answer = "image" | 502 | 503;
type State = { present: boolean; images: string[]; answers: Record<string, { tries: Record<number, Answer>; rest: Answer }> };
type Request = { args: string[]; at: number; absent?: boolean; image?: string; try?: number; ok?: boolean; error?: string };
type Ran = { what: "fetch" | "npm test" | "npm run bdd"; status: number | null; out: string };

type Ctx = {
  dir: string;
  state: State;
  pgBin?: string;
  socket?: net.Server;
  reached: number;
  ran?: Ran;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1197?: Ctx };
  if (!w.pbi1197) {
    const dir = mkdtempSync(join(tmpdir(), "pbi1197-"));
    w.pbi1197 = { dir, state: { present: true, images: [], answers: {} }, reached: 0 };
  }
  return w.pbi1197;
}

After(async function () {
  const c = (this as { pbi1197?: Ctx }).pbi1197;
  if (!c) return;
  const s = c.socket;
  if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  rmSync(c.dir, { recursive: true, force: true });
});

// ---- the stand-in Docker ----

const STAND_IN_DOCKER = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.PBI1197_DOCKER;
const stateFile = path.join(dir, "state.json");
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
const clock = process.env.PBI1197_CLOCK;
const at = fs.existsSync(clock) ? fs.readFileSync(clock, "utf8").split("\\n").filter(Boolean).reduce((a, l) => a + Number(l), 0) : 0;
const args = process.argv.slice(2);
const record = (r) => fs.appendFileSync(path.join(dir, "requests.log"), JSON.stringify({ args, at, ...r }) + "\\n");
const event = (line) => fs.appendFileSync(process.env.PBI1197_EVENTS, line + "\\n");
if (!state.present) {
  record({ absent: true });
  process.stderr.write("docker: command not found\\n");
  process.exit(127);
}
const words = args.filter((a) => !a.startsWith("-"));
const has = (image) => state.images.includes(image);
const reason = { 502: "502 Bad Gateway", 503: "503 Service Unavailable" };
if (words[0] === "pull" && words[1]) {
  const image = words[1];
  const pulls = fs.existsSync(path.join(dir, "requests.log"))
    ? fs.readFileSync(path.join(dir, "requests.log"), "utf8").split("\\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.image === image && r.try)
    : [];
  const n = pulls.length + 1;
  const set = state.answers[image] ?? { tries: {}, rest: "image" };
  const answer = set.tries[n] ?? set.rest;
  if (answer === "image") {
    if (!has(image)) state.images.push(image);
    fs.writeFileSync(stateFile, JSON.stringify(state));
    record({ image, try: n, ok: true });
    event("pull " + image + " ok");
    process.stdout.write(image.split(":")[1] + ": Pulling from library/" + image.split(":")[0] + "\\nStatus: Downloaded newer image for " + image + "\\n");
    process.exit(0);
  }
  const [name, tag] = image.split(":");
  const error = "Error response from daemon: Head \\"https://registry-1.docker.io/v2/library/" + name + "/manifests/" + tag + "\\": received unexpected HTTP status: " + reason[answer] + " (stand-in try " + n + ")";
  record({ image, try: n, ok: false, error });
  event("pull " + image + " failed");
  process.stderr.write(error + "\\n");
  process.exit(1);
}
if ((words[0] === "image" && words[1] === "inspect") || words[0] === "inspect") {
  const image = words[0] === "image" ? words[2] : words[1];
  record({ image });
  if (image && has(image)) {
    process.stdout.write(JSON.stringify([{ RepoTags: [image] }]) + "\\n");
    process.exit(0);
  }
  process.stderr.write("Error response from daemon: No such image: " + image + "\\n");
  process.exit(1);
}
if (words[0] === "images" || (words[0] === "image" && words[1] === "ls")) {
  const image = words[0] === "images" ? words[1] : words[2];
  record({ image });
  if (image && has(image)) process.stdout.write("sha256:0123456789ab\\n");
  process.exit(0);
}
record({});
process.stderr.write("the stand-in Docker doesn't know: docker " + args.join(" ") + "\\n");
process.exit(1);
`;

const stateFile = (c: Ctx) => join(c.dir, "state.json");
const clockFile = (c: Ctx) => join(c.dir, "clock");
const eventsFile = (c: Ctx) => join(c.dir, "events");
const socketPath = (c: Ctx) => join(c.dir, "docker.sock");

function requests(c: Ctx): Request[] {
  const f = join(c.dir, "requests.log");
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Request) : [];
}
const pulls = (c: Ctx, image: string) => requests(c).filter((r) => r.image === image && r.try !== undefined);
const events = (c: Ctx) => (existsSync(eventsFile(c)) ? readFileSync(eventsFile(c), "utf8").split("\n").filter(Boolean) : []);
const machineImages = (c: Ctx): string[] => (existsSync(stateFile(c)) ? (JSON.parse(readFileSync(stateFile(c), "utf8")) as State).images : c.state.images);
/** The fake clock's waits between the downloads of `image`, in order. */
const waits = (c: Ctx, image: string) => {
  const p = pulls(c, image);
  return p.slice(1).map((r, i) => r.at - p[i]!.at);
};

function answers(c: Ctx, image: string) {
  c.state.answers[image] ??= { tries: {}, rest: "image" };
  return c.state.answers[image]!;
}

const answerOf = (code: string | undefined): Answer => {
  if (code === undefined) return "image";
  const n = Number(code);
  assert.ok(n === 502 || n === 503, `the stand-in Docker Hub answers with a 502 or a 503, not a ${code}`);
  return n;
};

// ---- the scratch copy ----

const SKIP = new Set(["node_modules", ".git", "reports", "wt", ".aspire", "docs"]);

const UNIT_TEST = `import { appendFileSync } from "node:fs";
import { test } from "node:test";

test("the stand-in unit test", () => {
  appendFileSync(process.env.PBI1197_EVENTS!, "test started unit\\n");
});
`;
const FEATURE = `Feature: A stand-in feature for #1197

  Scenario: The stand-in scenario
    Given the stand-in scenario starts
`;
const STEPS = `import { Given } from "@cucumber/cucumber";
import { appendFileSync } from "node:fs";

Given("the stand-in scenario starts", function () {
  appendFileSync(process.env.PBI1197_EVENTS!, "test started scenario\\n");
});
`;

function scratchRepo(c: Ctx): string {
  const dir = join(c.dir, "repo");
  cpSync(repo, dir, {
    recursive: true,
    filter: (src) => {
      const rel = relative(repo, src);
      if (rel === "") return true;
      const parts = rel.split(sep);
      if (SKIP.has(parts[0]!) || parts.includes("node_modules")) return false;
      const name = parts[parts.length - 1]!;
      if (/\.test\.tsx?$/.test(name)) return false;
      if (parts[0] === "features") {
        if (parts[1] === "fixtures" || name.endsWith(".feature")) return false;
        if (parts[1] === "steps" && name.startsWith("pbi-")) return false;
      }
      return true;
    },
  });
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  writeFileSync(join(dir, "src", "stand-in.test.ts"), UNIT_TEST);
  mkdirSync(join(dir, "features", "steps"), { recursive: true });
  writeFileSync(join(dir, "features", "stand-in.feature"), FEATURE);
  writeFileSync(join(dir, "features", "steps", "stand-in.steps.ts"), STEPS);
  mkdirSync(join(dir, "reports"), { recursive: true });
  return dir;
}

async function listen(c: Ctx): Promise<void> {
  if (c.socket) return;
  const server = net.createServer((sock) => {
    c.reached++;
    sock.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath(c), () => resolve());
  });
  c.socket = server;
}

function env(c: Ctx): NodeJS.ProcessEnv {
  const bin = join(c.dir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "docker"), STAND_IN_DOCKER);
  chmodSync(join(bin, "docker"), 0o755);
  const e: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ["CUCUMBER_WORKER_ID", "FACTORY_PG_BIN", "FACTORY_DB_TESTS", REGISTRY_ENV, RUN_PROCESSES, WATCH_FILE, WATCH_PARENT, "PBI390_RECORDS", "PBI390_NOTE"]) delete e[k];
  if (c.pgBin) e.FACTORY_PG_BIN = c.pgBin;
  e.BDD_WORKERS = "1";
  e.PATH = `${bin}:${process.env.PATH ?? ""}`;
  e.DOCKER_HOST = `unix://${socketPath(c)}`;
  e[CLOCK_ENV] = clockFile(c);
  e.PBI1197_CLOCK = clockFile(c);
  e.PBI1197_DOCKER = c.dir;
  e.PBI1197_EVENTS = eventsFile(c);
  return e;
}

async function start(c: Ctx, what: Ran["what"]): Promise<void> {
  writeFileSync(stateFile(c), JSON.stringify(c.state));
  await listen(c);
  const dir = scratchRepo(c);
  const [cmd, args]: [string, string[]] =
    what === "fetch" ? [process.execPath, ["scripts/fetch-test-images.ts"]] : what === "npm test" ? ["npm", ["test"]] : ["npm", ["run", "bdd"]];
  const out = await inNestedSlot(() => run(cmd, args, dir, env(c), RUN_MS));
  assert.ok(!out.stopped, `\`${what}\` was still running after ${RUN_MS / 60_000} minutes:\n${out.out.slice(-3000)}`);
  c.ran = { what, status: out.status, out: out.out };
}

function ran(c: Ctx, what?: string): Ran {
  assert.ok(c.ran, "nothing was run");
  if (what !== undefined) assert.equal(c.ran.what, what, `the scenario ran \`${c.ran.what}\`, not \`${what}\``);
  return c.ran;
}

const output = (r: Ran) => `\`${r.what}\` exited ${r.status}, printing:\n${r.out.slice(-3000)}`;

function pgBin(): string {
  if (process.env.FACTORY_PG_BIN) return process.env.FACTORY_PG_BIN;
  const root = "/usr/lib/postgresql";
  const versions = existsSync(root) ? readdirSync(root).filter((v) => existsSync(join(root, v, "bin", "pg_ctl"))) : [];
  versions.sort((a, b) => Number(b) - Number(a));
  assert.ok(versions.length > 0, "this scenario needs Postgres binaries: set FACTORY_PG_BIN, or install a Postgres server under /usr/lib/postgresql");
  return join(root, versions[0]!, "bin");
}

// ---- Given ----

Given("the machine has none of the test suite's Docker images", function () {
  const c = ctx(this);
  c.state.present = true;
  c.state.images = [];
});

Given("the machine has every one of the test suite's Docker images", function () {
  const c = ctx(this);
  c.state.present = true;
  c.state.images = [...TEST_IMAGES];
});

Given("the machine has no Docker", function () {
  ctx(this).state.present = false;
});

Given("FACTORY_PG_BIN is set to the Postgres binaries on the machine", function () {
  ctx(this).pgBin = pgBin();
});

const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4 };
const COUNT: Record<string, number> = { two: 2, three: 3 };

Given(/^Docker Hub answers the first (two|three) downloads of "([^"]+)" with a (\d+)$/, function (count: string, image: string, code: string) {
  const a = answers(ctx(this), image);
  for (let n = 1; n <= COUNT[count]!; n++) a.tries[n] = answerOf(code);
});

Given(/^Docker Hub answers the (first|second|third|fourth) download of "([^"]+)" with (?:a (\d+)|the image)$/, function (nth: string, image: string, code: string | undefined) {
  answers(ctx(this), image).tries[ORDINAL[nth]!] = answerOf(code ?? undefined);
});

Given(/^Docker Hub answers (?:every|each) download of "([^"]+)" with (?:a (\d+)|the image)$/, function (image: string, code: string | undefined) {
  answers(ctx(this), image).rest = answerOf(code ?? undefined);
});

// ---- When ----

When("the images are fetched before the tests", runStep, async function () {
  await start(ctx(this), "fetch");
});

When(/^"(npm test|npm run bdd)" starts$/, runStep, async function (command: "npm test" | "npm run bdd") {
  await start(ctx(this), command);
});

// ---- Then ----

Then("{string} was downloaded in {int} tries", function (image: string, tries: number) {
  const c = ctx(this);
  const p = pulls(c, image);
  assert.equal(p.length, tries, `${image} was tried ${p.length} times: ${JSON.stringify(p)}\n${output(ran(c))}`);
  assert.ok(p[p.length - 1]!.ok, `the last try of ${image} failed: ${p[p.length - 1]!.error}`);
  assert.ok(p.slice(0, -1).every((r) => !r.ok), `${image} was downloaded before its last try: ${JSON.stringify(p)}`);
});

Then("{string} was tried {int} times and no more", function (image: string, tries: number) {
  const c = ctx(this);
  const p = pulls(c, image);
  assert.equal(p.length, tries, `${image} was tried ${p.length} times: ${JSON.stringify(p)}\n${output(ran(c))}`);
});

Then("the wait before the third try was longer than the wait before the second", function () {
  const c = ctx(this);
  const w = waits(c, "postgres:17");
  assert.ok(w.length >= 2, `there were ${w.length + 1} tries, so no wait before a third: ${JSON.stringify(pulls(c, "postgres:17"))}`);
  assert.ok(w[0]! > 0, `the fetch tried again with no wait before the second try: ${JSON.stringify(w)}`);
  assert.ok(w[1]! > w[0]!, `the wait before the third try, ${w[1]} ms, wasn't longer than the wait before the second, ${w[0]} ms`);
});

Then("each wait between those tries was longer than the one before", function () {
  const c = ctx(this);
  const w = waits(c, "postgres:17");
  assert.ok(w.length >= 2, `there were ${w.length + 1} tries: ${JSON.stringify(pulls(c, "postgres:17"))}`);
  assert.ok(w[0]! > 0, `the fetch tried again with no wait: ${JSON.stringify(w)}`);
  for (let i = 1; i < w.length; i++) assert.ok(w[i]! > w[i - 1]!, `wait ${i + 1}, ${w[i]} ms, wasn't longer than wait ${i}, ${w[i - 1]} ms: ${JSON.stringify(w)}`);
});

Then("the fetch waited once before trying again", function () {
  const c = ctx(this);
  const lines = existsSync(clockFile(c)) ? readFileSync(clockFile(c), "utf8").split("\n").filter(Boolean).map(Number) : [];
  assert.equal(lines.length, 1, `the fetch waited ${lines.length} times: ${JSON.stringify(lines)}`);
  const w = waits(c, "postgres:17");
  assert.equal(w.length, 1, `there were ${w.length + 1} tries`);
  assert.ok(w[0]! > 0, `the fetch tried again with no wait between the tries`);
});

Then("the machine has {string}", function (image: string) {
  const c = ctx(this);
  assert.ok(machineImages(c).includes(image), `the machine has only ${JSON.stringify(machineImages(c))}`);
});

Then("the tests start", function () {
  const c = ctx(this);
  const r = ran(c);
  if (r.what === "fetch") {
    assert.equal(r.status, 0, `the fetch didn't let the tests start: ${output(r)}`);
    return;
  }
  assert.ok(events(c).some((e) => e.startsWith("test started")), `no test started: ${JSON.stringify(events(c))}\n${output(r)}`);
});

Then(/^"(npm test|npm run bdd)" exits with an error$/, function (command: string) {
  const r = ran(ctx(this), command);
  assert.ok(r.status !== 0, `\`${command}\` exited without an error: ${output(r)}`);
});

Then(/^"(npm test|npm run bdd)" exits without an error$/, function (command: string) {
  const r = ran(ctx(this), command);
  assert.equal(r.status, 0, output(r));
});

Then("no scenario ran", function () {
  const c = ctx(this);
  const started = events(c).filter((e) => e.startsWith("test started"));
  assert.deepEqual(started, [], `a test ran: ${output(ran(c))}`);
});

Then("the error message names {string}", function (image: string) {
  const r = ran(ctx(this));
  assert.ok(r.out.includes(image), `the message doesn't name ${image}: ${output(r)}`);
});

Then(/^the error message holds Docker's error from the (\d+)(?:st|nd|rd|th) try$/, function (nth: string) {
  const c = ctx(this);
  const p = pulls(c, "postgres:17").find((r) => r.try === Number(nth));
  assert.ok(p, `there was no try ${nth}: ${JSON.stringify(pulls(c, "postgres:17"))}`);
  assert.ok(p.error, `try ${nth} didn't fail`);
  assert.ok(ran(c).out.includes(p.error), `the message doesn't hold Docker's error from try ${nth}, ${JSON.stringify(p.error)}: ${output(ran(c))}`);
});

Then("the error message holds Docker's {int} error", function (code: number) {
  const c = ctx(this);
  const failed = pulls(c, "postgres:17").filter((r) => r.error?.includes(`status: ${code} `));
  assert.ok(failed.length > 0, `no try was answered with a ${code}: ${JSON.stringify(pulls(c, "postgres:17"))}`);
  const last = failed[failed.length - 1]!;
  assert.ok(ran(c).out.includes(last.error!), `the message doesn't hold Docker's ${code} error, ${JSON.stringify(last.error)}: ${output(ran(c))}`);
});

Then("Docker was asked whether the machine has {string}", function (image: string) {
  const c = ctx(this);
  const asked = requests(c).filter((r) => r.image === image && r.try === undefined);
  assert.ok(asked.length > 0, `Docker wasn't asked about ${image}: ${JSON.stringify(requests(c))}\n${output(ran(c))}`);
});

Then("Docker was sent no download", function () {
  const c = ctx(this);
  const sent = requests(c).filter((r) => r.try !== undefined);
  assert.deepEqual(sent, [], "Docker was sent a download");
});

Then("{string} was downloaded", function (image: string) {
  const c = ctx(this);
  assert.ok(pulls(c, image).some((r) => r.ok), `${image} wasn't downloaded: ${JSON.stringify(requests(c))}\n${output(ran(c))}`);
});

Then("{string} was downloaded before the first test started", function (image: string) {
  const c = ctx(this);
  const e = events(c);
  const pulled = e.indexOf(`pull ${image} ok`);
  const first = e.findIndex((l) => l.startsWith("test started"));
  assert.ok(pulled >= 0, `${image} wasn't downloaded: ${JSON.stringify(e)}`);
  assert.ok(first >= 0, `no test started: ${JSON.stringify(e)}`);
  assert.ok(pulled < first, `a test started before ${image} was downloaded: ${JSON.stringify(e)}`);
});

Then("nothing tried to reach Docker", function () {
  const c = ctx(this);
  assert.deepEqual(requests(c), [], "the docker command was run");
  assert.equal(c.reached, 0, "Docker's API was reached on DOCKER_HOST");
});

