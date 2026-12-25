// Step definitions for features/pbi-1211-test-waits-60-seconds-through-one-helper.feature: the suite's one shared wait
// helper, and the code check that the covered files wait only through it.
//
// The contract these steps set up, which the code reads:
// - The shared wait helper is waitFor(what, holds, options) in src/testing/wait.ts. The real clock the test controls is
//   a fakeClock from src/clock.ts, passed as `options.clock`, which the steps move on with advance(). A limit asked
//   for is `options.limitMs`, in milliseconds. A limit in a worker's own fake time is `options.fake`, that worker's
//   clock and the limit in milliseconds. The helper checks `holds` again on the timers of each clock it watches.
// - The helper refuses a limit under 60 seconds at once: it throws, or returns a promise that rejects, before the test
//   moves any clock on. Its message says "the limit of <n> seconds is under the least limit of 60 seconds".
// - When the helper gives up, its message holds `what` word for word.
// - The code check is checkWaits(path) in src/testing/wait-check.ts. It reports a "gives-up-early" finding for each
//   way the file gives up on a real wait after less than 60 seconds, an "own-helper" finding for each wait helper the
//   file defines, and a "waits-without-helper" finding for each wait for something real it makes other than through
//   the shared helper. It doesn't read imports: it finds such a wait by its polling loop or its race against a timer.
import { After, DataTable, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeClock, type FakeClock } from "../../src/clock.ts";
import { checkWaits, type WaitFinding } from "../../src/testing/wait-check.ts";
import { waitFor, type WaitOptions } from "../../src/testing/wait.ts";

const repo = resolve(import.meta.dirname, "../..");

type State = "waiting" | "passed" | "failed";
type Ctx = {
  real: FakeClock;
  worker?: FakeClock;
  /** What the wait is for, and when, in ms after the wait starts on the clock it counts by, it comes to hold. */
  what: string;
  holdsAfterMs?: number;
  holdsBy?: "real" | "worker";
  startedAt?: number;
  state?: State;
  error?: unknown;
  files?: string[];
  dir?: string;
  scratch?: string;
  findings?: WaitFinding[];
  checkError?: unknown;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1211?: Ctx };
  w.pbi1211 ??= { real: fakeClock(new Date("2026-12-25T00:00:00Z")), what: "something" };
  return w.pbi1211;
}

After(function () {
  const dir = (this as { pbi1211?: Ctx }).pbi1211?.dir;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** Lets the work the clocks' timers started, and the wait's settling, run to its end. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
}

function holds(c: Ctx): () => boolean {
  return () => {
    if (c.holdsAfterMs === undefined || c.startedAt === undefined) return false;
    const clock = c.holdsBy === "worker" ? c.worker! : c.real;
    return clock.now().getTime() - c.startedAt >= c.holdsAfterMs;
  };
}

/** Starts the wait, and follows how it settles. */
function startWait(c: Ctx, options: WaitOptions): void {
  c.startedAt = (c.holdsBy === "worker" ? c.worker! : c.real).now().getTime();
  c.state = "waiting";
  let wait: Promise<void>;
  try {
    wait = waitFor(c.what, holds(c), { clock: c.real, ...options });
  } catch (e) {
    c.state = "failed";
    c.error = e;
    return;
  }
  wait.then(
    () => {
      if (c.state === "waiting") c.state = "passed";
    },
    (e: unknown) => {
      if (c.state === "waiting") {
        c.state = "failed";
        c.error = e;
      }
    },
  );
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

Given("something that comes to hold {int} seconds after the wait starts, by a real clock the test controls", function (s: number) {
  const c = ctx(this);
  c.holdsAfterMs = s * 1000;
  c.holdsBy = "real";
  c.what = `something that holds ${s} seconds in`;
});

Given("something that never comes to hold, described as {string}", function (what: string) {
  const c = ctx(this);
  c.what = what;
  c.holdsAfterMs = undefined;
});

When("the shared wait helper waits for it, with no limit of its own", async function () {
  startWait(ctx(this), {});
  await settle();
});

When("the shared wait helper waits for it, with a limit of {int} seconds", async function (s: number) {
  startWait(ctx(this), { limitMs: s * 1000 });
  await settle();
});

When("the shared wait helper is asked to wait for it, with a limit of {int} seconds", async function (s: number) {
  startWait(ctx(this), { limitMs: s * 1000 });
  await settle();
});

When(/^the test moves the real clock on by (\d+) (?:more )?seconds?$/, async function (s: string) {
  const c = ctx(this);
  await c.real.advance(Number(s) * 1000);
  await settle();
});

Then("the wait passes", function () {
  const c = ctx(this);
  assert.equal(c.state, "passed", `the wait is ${c.state}${c.error ? `: ${message(c.error)}` : ""}`);
});

Then("the wait fails", function () {
  const c = ctx(this);
  assert.equal(c.state, "failed", `the wait is ${c.state}`);
});

Then("the wait is still waiting", function () {
  const c = ctx(this);
  assert.equal(c.state, "waiting", `the wait has ${c.state}${c.error ? `: ${message(c.error)}` : ""}`);
});

Then("its message names {string}", function (what: string) {
  const c = ctx(this);
  assert.equal(c.state, "failed", `the wait is ${c.state}`);
  assert.ok(message(c.error).includes(what), `the wait's message doesn't name "${what}": ${message(c.error)}`);
});

Then("the call fails before the test moves the real clock on at all", function () {
  const c = ctx(this);
  assert.equal(c.real.now().getTime() - c.startedAt!, 0, "the real clock has moved on");
  assert.equal(c.state, "failed", `the call is ${c.state}`);
});

Then("its message says the limit of {int} seconds is under the least limit of {int} seconds", function (s: number, least: number) {
  const c = ctx(this);
  assert.equal(c.state, "failed", `the call is ${c.state}`);
  const said = message(c.error);
  assert.match(said, new RegExp(`\\blimit of ${s} seconds\\b`), `the message doesn't name the limit of ${s} seconds: ${said}`);
  assert.match(said, new RegExp(`\\bleast limit of ${least} seconds\\b`), `the message doesn't name the least limit of ${least} seconds: ${said}`);
});

// A worker's own fake time (@ac-5).

Given("a worker on a fake clock", function () {
  ctx(this).worker = fakeClock(new Date("2026-12-25T00:00:00Z"));
});

Given("something that comes to hold once the worker's fake clock has moved on by {int} seconds", function (s: number) {
  const c = ctx(this);
  c.holdsAfterMs = s * 1000;
  c.holdsBy = "worker";
  c.what = `something that holds ${s} seconds into the worker's fake time`;
});

When("the shared wait helper waits for it, with a limit of {int} seconds in the worker's fake time", async function (s: number) {
  const c = ctx(this);
  startWait(c, { fake: { clock: c.worker!, limitMs: s * 1000 } });
  await settle();
  // The worker's fake clock moves on a second at a time, well past when the thing comes to hold, while the real clock
  // the test controls stays where it is.
  for (let i = 0; i < 20 && c.state === "waiting"; i++) {
    await c.worker!.advance(1000);
    await settle();
  }
});

Then("the wait fails before {int} real seconds have passed", function (s: number) {
  const c = ctx(this);
  assert.ok(c.real.now().getTime() - c.startedAt! < s * 1000);
  assert.equal(c.state, "failed", `the wait is ${c.state}`);
});

Then("its message names what it was waiting for", function () {
  const c = ctx(this);
  assert.equal(c.state, "failed", `the wait is ${c.state}`);
  assert.ok(message(c.error).includes(c.what), `the wait's message doesn't name "${c.what}": ${message(c.error)}`);
});

// The code check (@ac-4).

Given("the files this item covers:", function (table: DataTable) {
  ctx(this).files = table.hashes().map((r) => r.file);
});

When("their code is read", function () {
  const c = ctx(this);
  try {
    c.findings = c.files!.flatMap((file) => checkWaits(join(repo, file)).map((f) => ({ ...f, text: `${file}:${f.line}: ${f.text}` })));
  } catch (e) {
    c.checkError = e;
  }
});

function findingsOf(c: Ctx, kind: WaitFinding["kind"]): string[] {
  assert.ifError(c.checkError);
  return c.findings!.filter((f) => f.kind === kind).map((f) => f.text);
}

const WAYS = [
  "calling a wait helper with a limit under 60 seconds",
  "looping until a deadline under 60 seconds away, such as Date.now() + 10_000",
  "racing the wait against a sleep or timer of under 60 seconds",
];

Then("none of them gives up on a wait after less than 60 real seconds, counting each of these ways of giving up:", function (table: DataTable) {
  assert.deepEqual(table.hashes().map((r) => r["way of giving up"]), WAYS);
  const c = ctx(this);
  assert.deepEqual(findingsOf(c, "gives-up-early"), []);
});

/** Writes a scratch file holding `body`, and returns its path. */
function scratch(c: Ctx, body: string): string {
  c.dir ??= mkdtempSync(join(tmpdir(), "pbi-1211-"));
  const path = join(c.dir, `scratch-${Math.random().toString(36).slice(2)}.steps.ts`);
  writeFileSync(path, body);
  return path;
}

const HEAD = `import { fakeClock } from "../../src/clock.ts";
import { waitFor } from "../../src/testing/wait.ts";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let done = false;
const exited = new Promise<void>((resolve) => setTimeout(resolve, 1));
`;

const SCRATCH: Record<string, string> = {
  "calls a wait helper with a limit of 10 seconds": `${HEAD}
export async function step(): Promise<void> {
  await waitFor("the worker exited", () => done, { limitMs: 10_000 });
}
`,
  "loops until Date.now() + 10_000": `${HEAD}
export async function step(): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (done) return;
    await sleep(100);
  }
  throw new Error("the worker never exited");
}
`,
  "races the thing it waits for against a 5-second sleep": `${HEAD}
export async function step(): Promise<void> {
  await Promise.race([exited, sleep(5_000)]);
}
`,
  "races the thing it waits for against a 30-second timer": `${HEAD}
export async function step(): Promise<void> {
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error("the worker never exited")), 30_000))]);
}
`,
  "goes through the shared wait helper with no limit of its own": `${HEAD}
export async function step(): Promise<void> {
  await waitFor("the worker exited", () => done);
}
`,
  "goes through the shared wait helper with a limit of 90 seconds": `${HEAD}
export async function step(): Promise<void> {
  await waitFor("the worker exited", () => done, { limitMs: 90_000 });
}
`,
  "loops until Date.now() + 60_000": `${HEAD}
export async function step(): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (done) return;
    await sleep(100);
  }
  throw new Error("the worker never exited");
}
`,
  "checks a limit of 10 seconds in a worker's own fake time": `${HEAD}
export async function step(): Promise<void> {
  const clock = fakeClock(new Date());
  await waitFor("the worker exited", () => done, { fake: { clock, limitMs: 10_000 } });
}
`,
};

Then("a limit counted in a worker's own fake time is not counted as giving up", function () {
  const c = ctx(this);
  let found: WaitFinding[] = [];
  let error: unknown;
  try {
    found = checkWaits(scratch(c, SCRATCH["checks a limit of 10 seconds in a worker's own fake time"]));
  } catch (e) {
    error = e;
  }
  assert.ifError(error);
  assert.deepEqual(found.filter((f) => f.kind === "gives-up-early"), []);
});

Then("none of them defines its own wait helper", function () {
  assert.deepEqual(findingsOf(ctx(this), "own-helper"), []);
});

Then("each of them that waits for something real does so through the shared wait helper", function () {
  assert.deepEqual(findingsOf(ctx(this), "waits-without-helper"), []);
});

Given(/^a scratch file whose only wait (.+)$/, function (wait: string) {
  const c = ctx(this);
  const body = SCRATCH[wait];
  assert.ok(body, `no scratch file for a wait that ${wait}`);
  c.scratch = scratch(c, body);
});

When("the code check for this item reads the scratch file", function () {
  const c = ctx(this);
  try {
    c.findings = checkWaits(c.scratch!);
  } catch (e) {
    c.checkError = e;
  }
});

Then("it reports that the scratch file gives up on a wait after less than 60 real seconds", function () {
  const found = findingsOf(ctx(this), "gives-up-early");
  assert.ok(found.length > 0, "the check reports no wait in the scratch file that gives up early");
});

Then("it reports nothing for the scratch file", function () {
  const c = ctx(this);
  assert.ifError(c.checkError);
  assert.deepEqual(c.findings, []);
});
