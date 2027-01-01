// Step definitions for features/pbi-743-drain-done-tab-title-and-notification.feature.
//
// Floor in the SPA runs on PBI 279's harness (features/steps/pbi-279.steps.ts): the real shell against a stubbed fetch
// that answers from the scenario's floor, and Floor rendered with react-dom/server. This file adds to it:
//   - The SPA's clock, src/clock.ts's fakeClock, on which web/src/live.ts's startLiveFloor sets its timers. The stub
//     answers Floor's event stream with one that stays open and says nothing, so Floor reads the floor only as its poll
//     falls due. "Floor refreshes" moves the clock on by one poll, then waits until Floor has drawn what it read.
//   - The tab: stand-ins for document.title, window.focus and the Notification class, which record what Floor does with
//     them. Until a Given says otherwise the owner has neither allowed nor refused notifications. As in a browser, one
//     made without permission isn't shown.
//   - web/src/drain-done.ts's startDrainWatch, started on that tab as Floor opens and told of each floor Floor draws,
//     as Floor's page does.
// An error Floor throws is recorded rather than failing the When, so a Then reports it.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import type { FloorData } from "../../web/src/api.ts";
import { startDrainWatch, type DrainTab, type DrainWatch, type Notifications } from "../../web/src/drain-done.ts";
import { EVENTS_PATH, POLL_MS, startLiveFloor, type LiveFloor } from "../../web/src/live.ts";
import { fakeClock, type FakeClock } from "../../src/clock.ts";
import { waitFor } from "../../src/testing/wait.ts";
import { banners, ctx as pbi279, floorRoot, open, override, render, role, submit, text, type El } from "./pbi-279.steps.ts";
import { long } from "./pbi-8.steps.ts";

const REASON = "upgrading Docker";
/** How long, in real time, a step waits for Floor to draw a read it asked for before it gives up. */
const WAIT_MS = 90_000;

type Shown = { title: string; body: string; click(): void };

type Ctx = {
  clock: FakeClock;
  permission: Notifications["permission"];
  hasNotifications: boolean;
  tab: { title: string; inFront: boolean };
  shown: Shown[];
  /** Whether the tab was in front just before the notification was clicked. */
  inFrontBeforeClick?: boolean;
  watch?: DrainWatch;
  live?: LiveFloor;
  /** The last floor the watch was told of. */
  told?: unknown;
  /** How many live reads Floor has drawn. */
  drawn: number;
  drawing: Promise<void>;
  errors: string[];
};

function ctx(world: object): Ctx {
  const c = (world as { pbi743?: Ctx }).pbi743;
  assert.ok(c, "PBI 743's context isn't set up: the scenario isn't tagged @pbi-743");
  return c;
}

const stack = (e: unknown) => (e instanceof Error ? e.stack ?? e.message : String(e));

/** Runs what Floor does, recording what it throws. */
function attempt(c: Ctx, what: string, fn: () => void): void {
  try {
    fn();
  } catch (e) {
    c.errors.push(`${what}: ${stack(e)}`);
  }
}

/** The title web/index.html gives the tab, which it has when the factory isn't draining. */
function usualTitle(): string {
  const t = /<title>([^<]+)<\/title>/.exec(readFileSync(join(import.meta.dirname, "..", "..", "web", "index.html"), "utf8"));
  assert.ok(t, "web/index.html has no title");
  return t[1];
}

// ---- the browser's stand-ins ----

function notifications(c: Ctx): Notifications {
  return class StandIn extends EventTarget {
    static get permission() {
      return c.permission;
    }
    /** Asked, the owner gives no other answer than the one the scenario set. */
    static async requestPermission() {
      return c.permission;
    }
    onclick: ((e: unknown) => unknown) | null = null;
    constructor(title: string, options: { body?: string } = {}) {
      super();
      if (c.permission !== "granted") return;
      c.shown.push({
        title,
        body: options.body ?? "",
        click: () => {
          const e = new Event("click", { cancelable: true });
          this.onclick?.(e);
          this.dispatchEvent(e);
        },
      });
    }
    close() {}
  };
}

function browserTab(c: Ctx): DrainTab {
  return {
    document: {
      get title() {
        return c.tab.title;
      },
      set title(t: string) {
        c.tab.title = t;
      },
    },
    window: {
      focus() {
        c.tab.inFront = true;
      },
    },
    ...(c.hasNotifications ? { Notification: notifications(c) } : {}),
  };
}

// ---- Floor, open in the tab ----

Before({ tags: "@pbi-743" }, function () {
  const c: Ctx = {
    clock: fakeClock(new Date()),
    permission: "default",
    hasNotifications: true,
    tab: { title: usualTitle(), inFront: true },
    shown: [],
    drawn: 0,
    drawing: Promise.resolve(),
    errors: [],
  };
  (this as { pbi743?: Ctx }).pbi743 = c;
  const p = pbi279(this);
  p.clock = () => c.clock.now();
  p.fetchHook = (method, path, init) => {
    if (method !== "GET" || path !== EVENTS_PATH) return undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted.", "AbortError")));
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  // Floor's page tells the watch each floor it draws, however it got it.
  p.rendered = () => {
    if (p.error) c.errors.push(p.error);
    if (p.page !== "floor" || p.data === undefined || p.data === c.told) return;
    c.told = p.data;
    attempt(c, "telling the drain's watch of a floor failed", () => c.watch?.drew(p.data as FloorData));
  };
});

After({ tags: "@pbi-743" }, function () {
  const c = (this as { pbi743?: Ctx }).pbi743;
  c?.live?.stop();
  c?.watch?.stop();
});

async function openFloor(world: object, inFront: boolean): Promise<void> {
  const c = ctx(world);
  const p = pbi279(world);
  role(world, { operator: true });
  c.tab.inFront = inFront;
  attempt(c, "starting the drain's watch failed", () => {
    c.watch = startDrainWatch(browserTab(c));
  });
  await open(world, "floor");
  if (!p.call || p.data === undefined) return;
  c.live = startLiveFloor({
    call: p.call,
    clock: c.clock,
    onFloor: (data) => {
      c.drawing = c.drawing.then(async () => {
        p.data = data;
        await render(world);
        c.drawn++;
      });
    },
  });
}

/** Moves the clock on by one poll, and waits until Floor has drawn the floor it read. */
async function refresh(world: object): Promise<void> {
  const c = ctx(world);
  const before = c.drawn;
  await c.clock.advance(POLL_MS);
  await waitFor("Floor has drawn the floor it read again", () => c.drawn !== before, {
    limitMs: WAIT_MS,
    between: async () => {
      await tick();
      await c.drawing;
    },
  });
}

// ---- the factory's floor ----

function drain(world: object, running: number): void {
  const p = pbi279(world);
  p.floor.factory = [];
  p.floor.running = running;
  override(p, p.floor, "drain", REASON);
}

function lift(f: FloorData): FloorData {
  f.factory = f.factory.filter((o) => o.kind !== "drain");
  delete f.running;
  return f;
}

function cellEnds(world: object, last: boolean): void {
  const f = pbi279(world).floor;
  assert.ok(f.running !== undefined && (last ? f.running === 1 : f.running > 1), `${f.running} cells are running`);
  f.running--;
}

// ---- Given ----

Given("the browser allows notifications", function () {
  ctx(this).permission = "granted";
});

Given("the owner refused notifications", function () {
  ctx(this).permission = "denied";
});

Given("the owner hasn't allowed or refused notifications", function () {
  ctx(this).permission = "default";
});

Given("the browser has no notifications at all", function () {
  ctx(this).hasNotifications = false;
});

Given(/^the factory drains with (\d+) cells? still running$/, function (n: string) {
  drain(this, Number(n));
});

Given("the factory drains with no cell running", function () {
  drain(this, 0);
});

Given("Floor is open in a browser tab", long, async function () {
  await openFloor(this, true);
});

Given("Floor is open in a browser tab behind another one", long, async function () {
  await openFloor(this, false);
});

// ---- When ----

When("I open Floor in a browser tab", long, async function () {
  await openFloor(this, true);
});

When("the last running cell ends and Floor refreshes", long, async function () {
  cellEnds(this, true);
  await refresh(this);
});

When("one running cell ends and Floor refreshes", long, async function () {
  cellEnds(this, false);
  await refresh(this);
});

When("the drain is lifted and Floor refreshes", long, async function () {
  lift(pbi279(this).floor);
  await refresh(this);
});

When("the factory drains again with {int} cell still running and Floor refreshes", long, async function (n: number) {
  drain(this, n);
  await refresh(this);
});

When("Floor refreshes {int} more times with the drain still done", long, async function (n: number) {
  for (let i = 0; i < n; i++) await refresh(this);
});

When("I lift the drain with Resume under Controls", long, async function () {
  pbi279(this).floorAfter = (p) => lift(structuredClone(p.floor));
  await submit(this, "Controls", "Resume", "Docker is upgraded");
});

When("I click the notification", function () {
  const c = ctx(this);
  c.inFrontBeforeClick = c.tab.inFront;
  attempt(c, "clicking the notification failed", () => c.shown.at(-1)?.click());
});

// ---- Then: the tab ----

const errorNote = (c: Ctx) => (c.errors.length ? `. Floor failed with: ${c.errors.join("\n")}` : "");

Then("Floor's tab title starts with {string}", function (lead: string) {
  const c = ctx(this);
  floorRoot(this);
  assert.ok(c.tab.title.startsWith(lead), `Floor's tab title is ${JSON.stringify(c.tab.title)}${errorNote(c)}`);
});

Then("Floor's tab title is the usual one", function () {
  const c = ctx(this);
  const sent = pbi279(this).submitted;
  if (sent) assert.equal(sent.result?.outcome, "accepted", `Resume wasn't accepted: ${JSON.stringify(sent)}`);
  floorRoot(this);
  assert.equal(c.tab.title, usualTitle(), `Floor's tab title isn't the usual one${errorNote(c)}`);
});

Then("Floor's tab comes forward", function () {
  const c = ctx(this);
  assert.equal(c.inFrontBeforeClick, false, "Floor's tab was in front before the notification was clicked");
  assert.ok(c.tab.inFront, `Floor's tab is still behind another one${errorNote(c)}`);
});

// ---- Then: the notifications ----

Then(/^the browser has (?:still )?shown (?:only )?(no|\d+) notifications?$/, function (n: string) {
  const c = ctx(this);
  const got = c.shown.map(({ title, body }) => ({ title, body }));
  assert.equal(got.length, n === "no" ? 0 : Number(n), `the browser has shown ${JSON.stringify(got)}${errorNote(c)}`);
});

Then("the notification says the drain is done and no cell is running", function () {
  const n = ctx(this).shown.at(-1);
  assert.ok(n, "the browser has shown no notification");
  const says = `${n.title}\n${n.body}`;
  assert.match(says, /\bdrain(?: is|'s)? done\b/i);
  assert.match(says, /\bno cell is running\b/i);
});

Then("nothing on Floor has failed with an error", function () {
  assert.deepEqual(ctx(this).errors, []);
});

// ---- Then: the banner ----

const MARK = "✅";

function drainBanner(world: object): El {
  const all = banners(floorRoot(world));
  const own = all.filter((b) => /^(?:✅\s*)?Drain(?:ing| done)\b/.test(text(b)));
  assert.equal(own.length, 1, `Floor has ${own.length} banners for the drain: ${JSON.stringify(all.map(text))}`);
  return own[0];
}
const styledDone = (b: El) => (b.attrs.class ?? "").split(/\s+/).includes("done");

Then("the drain's banner starts with {string}", function (lead: string) {
  const got = text(drainBanner(this));
  assert.ok(got.startsWith(lead), `the drain's banner reads ${JSON.stringify(got)}`);
});

Then("the drain's banner says {string}", function (what: string) {
  const got = text(drainBanner(this));
  assert.ok(got.includes(what), `the drain's banner reads ${JSON.stringify(got)}`);
});

Then("the drain's banner isn't styled as done and has no {string}", function (mark: string) {
  const b = drainBanner(this);
  assert.ok(!styledDone(b), `the drain's banner has the done class: ${b.attrs.class}`);
  assert.ok(!text(b).includes(mark), `the drain's banner reads ${JSON.stringify(text(b))}`);
});

Then("the drain's banner is styled as done and starts with {string}", function (mark: string) {
  assert.equal(mark, MARK);
  const b = drainBanner(this);
  assert.ok(text(b).startsWith(mark), `the drain's banner reads ${JSON.stringify(text(b))}`);
  assert.ok(styledDone(b), `the drain's banner has no done class: ${b.attrs.class}`);
});
