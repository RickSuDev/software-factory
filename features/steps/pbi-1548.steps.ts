// Step definitions for features/pbi-1548-on-hold-and-start-now-labels.feature.
//
// Every scenario runs PBI 89's control plane on PBI 4's test database, with a fake board and a fake repo host, set up as
// PBI 265's scenarios set theirs up. Their items, controls, ticks, states and override steps are reused. The scenarios of
// the spec's §8 read the spec's file.
//
// The contract these steps set up, which the code reads:
// - The fake GitHub is the fake board with BacklogAdapter's `addLabel`, `removeLabel` and `labelChanges` on it. It records
//   who made each label change, the factory's own as FACTORY, and each label or event request the factory sends, by item.
//   A refused label write throws, as Octokit does, and changes nothing. `readIssue` answers the issue's labels too, so it
//   counts as a label request.
// - A board read hands back the whole board as `board`, as the GitHub adapter's does, so a poll acts on the labels it read
//   and not on the labels as they are by then.
// - An item is on hold when its latest active `hold` or `unhold` override says so, and otherwise when `item.held` does,
//   since a control pressed in the web app sets `item.held` only on the next tick.
// - An item "put on hold before the labels existed" has `item.held` and its `hold` override, as an earlier factory left
//   them, and nothing else about its label. So the state a new column has by default must mean the label isn't known.
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { fakeBacklog } from "../../src/adapters/fake.ts";
import { OPT_IN_LABEL } from "../../src/adapters/contract.ts";
import type { FactoryItem, LabelChange } from "../../src/adapters/types.ts";
import { setOverride } from "../../src/store/overrides.ts";
import { ctx as p17 } from "./pbi-17.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { text } from "./pbi-175.steps.ts";
import { ctx as p265, inState, itemOf, poll, press, stateOf, tickWithoutSlot, user } from "./pbi-265.steps.ts";
import { long, need, testDb } from "./pbi-8.steps.ts";

const SPEC = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
const ON_HOLD = "on-hold";
const START_NOW = "start-now";
/** The login the factory's App makes its changes under. */
const FACTORY = "factory[bot]";

type Ctx = {
  /** Each issue's label changes, oldest first, by external id. */
  changes: Map<string, LabelChange[]>;
  /** The factory's label and event requests since the count began. */
  requests: { ext: string; call: string }[];
  /** Whether GitHub refuses every label write, and the issues it refuses one on. */
  refusesAll: boolean;
  refusedOn: Set<string>;
  /** The board's cards that aren't the factory's items. */
  others: string[];
  /** The issue the next board read leaves out. */
  leftOut?: string;
  /** Set while the next board read is to stop once it has read the board. */
  pause?: { reached: () => void; go: Promise<void> };
  /** The poll that stopped there, and what lets it go on. */
  parked?: { poll: Promise<void>; go: () => void };
  entry?: string;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1548?: Ctx };
  w.pbi1548 ??= { changes: new Map(), requests: [], refusesAll: false, refusedOn: new Set(), others: [] };
  return w.pbi1548;
}

const pool = () => need().pool;
const re = (s: string) => new RegExp(`^${s}$`);
const LABEL = `"(on-hold|start-now)"`;

/** Changes a label on the issue as `login`. GitHub records a change only when there is one. */
function changeLabel(world: object, ext: string, label: string, on: boolean, login: string): boolean {
  const m = ctx(world);
  if (!p89(world).fake!.setLabel(ext, label, on)) return false;
  m.changes.set(ext, [...(m.changes.get(ext) ?? []), { label, change: on ? "added" : "removed", login, at: new Date().toISOString() }]);
  return true;
}

/** Makes the fake board the fake GitHub this feature needs: its label calls, and a read that hands back the whole board. */
function labelledBoard(world: object, fake: ReturnType<typeof fakeBacklog>): void {
  const m = ctx(world);
  const { listEligible, getItem, readIssue } = fake.adapter;
  const write = (ext: string, label: string, on: boolean) => {
    m.requests.push({ ext, call: `${on ? "addLabel" : "removeLabel"} ${label}` });
    if (m.refusesAll || m.refusedOn.has(ext)) throw Object.assign(new Error("GitHub refused the label write"), { status: 502 });
    changeLabel(world, ext, label, on, FACTORY);
  };
  Object.assign(fake.adapter, {
    async addLabel(ext: string, label: string) {
      write(ext, label, true);
    },
    async removeLabel(ext: string, label: string) {
      write(ext, label, false);
    },
    async labelChanges(ext: string) {
      m.requests.push({ ext, call: "labelChanges" });
      return structuredClone(m.changes.get(ext) ?? []);
    },
    async readIssue(ext: string, repo: string | null) {
      m.requests.push({ ext, call: "readIssue" });
      return readIssue!(ext, repo);
    },
    async listEligible(cursor: string | null) {
      const out = m.leftOut;
      m.leftOut = undefined;
      const kept = (list: FactoryItem[]) => list.filter((i) => i.externalId !== out);
      const board: FactoryItem[] = [];
      for (const ext of [...[...p265(world).items.values()].map((i) => i.ext), ...m.others]) {
        const fi = await getItem(ext);
        if (fi) board.push(fi);
      }
      const read = await listEligible(cursor);
      const pause = m.pause;
      m.pause = undefined;
      if (pause) {
        pause.reached();
        await pause.go;
      }
      return {
        items: kept(read.items), cursor: read.cursor, board: kept(board.sort((a, b) => a.rank - b.rank)),
        since: (c: string | null) => kept(read.since!(c)),
      };
    },
  });
}

Before({ tags: "@pbi-1548 or @pbi-1562 or @pbi-1602 or @pbi-1642", ...long }, async function () {
  const d = await testDb();
  if (!d) return;
  await d.pool.query(`truncate item, "user", backlog_source, repo, webhook_delivery, override cascade`);
  await d.pool.query("update wip_policy set mode = 'fixed', current_wip = 1, review_capacity = 3, usage_paused_until = null");
  p89(this).runTick = async (once) => {
    await once();
  };
  (this as { itemIs?: (name: string, state: string) => Promise<void> }).itemIs = (name, state) => inState(this, name, state);
  (this as { onFakeBoard?: (fake: ReturnType<typeof fakeBacklog>) => void }).onFakeBoard = (fake) => labelledBoard(this, fake);
  p17(this).ticked = true;
  await user("olga", "owner");
  await user("vera", "viewer");
});

After({ tags: "@pbi-1548 or @pbi-1562 or @pbi-1602 or @pbi-1642", ...long }, async function () {
  // A scenario that failed before its poll ran to its end lets it end here, so nothing uses the database after it.
  const { parked } = ctx(this);
  parked?.go();
  await parked?.poll.catch(() => {});
  const c = p89(this);
  await c.close?.();
  if (c.server) {
    c.server.closeAllConnections();
    await new Promise<void>((resolve) => c.server!.close(() => resolve()));
  }
});

// ---- labels on GitHub ----

async function carries(world: object, name: string, label: string): Promise<boolean> {
  const fi = await p89(world).fake!.adapter.getItem(itemOf(world, name).ext);
  assert.ok(fi, `the board has no item "${name}"`);
  return fi.labels.includes(label);
}

When(re(`"([^"]+)" adds the ${LABEL} label to item "([^"]+)"'s issue on GitHub`), function (login: string, label: string, name: string) {
  assert.ok(changeLabel(this, itemOf(this, name).ext, label, true, login), `item "${name}"'s issue already carries "${label}"`);
});

When(re(`"([^"]+)" removes the ${LABEL} label from item "([^"]+)"'s issue on GitHub`), function (login: string, label: string, name: string) {
  assert.ok(changeLabel(this, itemOf(this, name).ext, label, false, login), `item "${name}"'s issue doesn't carry "${label}"`);
});

Then(re(`item "([^"]+)"'s issue carries the ${LABEL} label`), async function (name: string, label: string) {
  assert.ok(await carries(this, name, label), `item "${name}"'s issue doesn't carry the "${label}" label`);
});

Then(re(`item "([^"]+)"'s issue doesn't carry the ${LABEL} label`), async function (name: string, label: string) {
  assert.ok(!(await carries(this, name, label)), `item "${name}"'s issue carries the "${label}" label`);
});

Given("GitHub refuses every label write", function () {
  ctx(this).refusesAll = true;
});

Given(re(`GitHub refuses every label write on item "([^"]+)"'s issue`), function (name: string) {
  ctx(this).refusedOn.add(itemOf(this, name).ext);
});

When("GitHub accepts label writes again", function () {
  ctx(this).refusesAll = false;
  ctx(this).refusedOn.clear();
});

When("the factory's GitHub requests are counted from here", function () {
  ctx(this).requests.length = 0;
});

Then(re(`the factory sent GitHub no label or event request for item "([^"]+)"`), function (name: string) {
  const { ext } = itemOf(this, name);
  assert.deepEqual(ctx(this).requests.filter((r) => r.ext === ext).map((r) => r.call), [], `the factory's requests for item "${name}"`);
});

// ---- hold and Start now ----

/**
 * Sets the control in the web app and ticks, so the factory puts its label on and knows that it did. The scenarios that
 * start here are about what comes next, and @ac-3's check the label going on, so one the factory didn't put on is put on
 * as the factory.
 */
async function controlWithLabel(world: object, name: string, kind: "hold" | "start_now", label: string): Promise<void> {
  await press(world, kind, name, "set for the scenario");
  assert.equal(p89(world).status, 201, `the ${kind} was turned down with ${p89(world).status}`);
  await tickWithoutSlot(world);
  if (!(await carries(world, name, label))) changeLabel(world, itemOf(world, name).ext, label, true, FACTORY);
}

Given(re(`item "([^"]+)" is on hold with the "on-hold" label on its issue`), long, async function (name: string) {
  await controlWithLabel(this, name, "hold", ON_HOLD);
});

Given(re(`item "([^"]+)" has Start now with the "start-now" label on its issue`), long, async function (name: string) {
  await controlWithLabel(this, name, "start_now", START_NOW);
});

Given(re(`item "([^"]+)" was put on hold before the labels existed`), async function (name: string) {
  const { id } = itemOf(this, name);
  await pool().query("update item set held = true where id = $1", [id]);
  // A tick ends a Failed item's overrides and leaves it held, so only `item.held` is left of its hold.
  if ((await stateOf(this, name)) === "Failed") return;
  await setOverride(pool(), { scope: "item", targetId: id, kind: "hold", reason: "held before the labels", createdBy: p265(this).operator!, expiresAt: null });
});

async function onHold(world: object, name: string): Promise<boolean> {
  return (await pool().query<{ hold: boolean }>(
    `select coalesce((select o.kind::text = 'hold' from override o
        where o.scope = 'item' and o.target_id = i.id and o.kind::text in ('hold', 'unhold')
          and o.cleared_at is null and (o.expires_at is null or o.expires_at > now())
        order by o.created_at desc, o.id desc limit 1), i.held) as hold
     from item i where i.id = $1`,
    [itemOf(world, name).id],
  )).rows[0].hold;
}

Then(re(`the factory has item "([^"]+)" on hold`), async function (name: string) {
  assert.equal(await onHold(this, name), true, `item "${name}" isn't on hold`);
});

Then(re(`the factory doesn't have item "([^"]+)" on hold`), async function (name: string) {
  assert.equal(await onHold(this, name), false, `item "${name}" is on hold`);
});

// ---- polls ----

When("the board is polled", long, async function () {
  await poll(this);
});

Given(re(`the board holds (\\d+) more items, so a read that leaves out one item isn't refused as short`), long, async function (n: string) {
  const m = ctx(this);
  const fake = p89(this).fake!;
  // Cards without the factory's opt-in label, which the factory never takes in, so only the board's count grows.
  for (let i = 1; i <= Number(n); i++) m.others.push(await fake.seed({ externalId: String(1000 + i), title: `Card ${i}`, labels: [], rank: 1000 + i }));
  assert.ok(!(await fake.adapter.getItem(m.others[0]))!.labels.includes(OPT_IN_LABEL));
  // A full read first, so the next one is held to its count.
  await poll(this);
  const count = (await pool().query<{ board_count: number }>("select board_count from backlog_source")).rows[0].board_count;
  assert.equal(count, p265(this).items.size + Number(n), "the full read's count");
});

When(re(`the board is polled with item "([^"]+)" left out of the read`), long, async function (name: string) {
  ctx(this).leftOut = itemOf(this, name).ext;
  await poll(this);
});

Given("a board poll has read the labels and not yet acted on them", long, async function () {
  const m = ctx(this);
  const reached = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  m.pause = { reached: reached.resolve, go: go.promise };
  const running = poll(this);
  m.parked = { poll: running, go: go.resolve };
  await Promise.race([reached.promise, running.then(() => assert.fail("the poll ended without reading the board"))]);
});

When("that board poll runs to its end", long, async function () {
  const { parked } = ctx(this);
  assert.ok(parked, "no board poll is under way");
  parked.go();
  await parked.poll;
  ctx(this).parked = undefined;
});

// ---- the spec's §8 ----

/** The rows of §8's tables that name the control, as plain text. */
function specEntry(control: string): string {
  const html = readFileSync(SPEC, "utf8");
  const start = html.indexOf('<h2><span class="n">08</span>');
  assert.ok(start >= 0, "the spec has no §8");
  const section = html.slice(start, html.indexOf("<h2>", start + 4));
  const rows = [...section.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].map((r) => text(r[0]).replace(/\s+/g, " ").trim());
  return rows.filter((r) => new RegExp(`\\b${control}\\b`).test(r)).join("\n");
}

When(re(`a person reads the entry for "([^"]+)" in the spec's §8`), function (control: string) {
  ctx(this).entry = specEntry(control);
});

Then(re(`that entry names the ${LABEL} label`), function (label: string) {
  assert.ok(ctx(this).entry!.includes(label), `§8's entry doesn't name "${label}": ${ctx(this).entry || "(no entry)"}`);
});

Then(re(`that entry says an operator can set "([^"]+)" by its label on GitHub`), function (control: string) {
  const sentences = ctx(this).entry!.split(/(?<=\.)\s+(?=[A-Z])/);
  // One sentence may say it of both controls together.
  const says = sentences.some((s) => /\boperator\b/.test(s) && /\blabel/.test(s) && /\bGitHub\b/.test(s) && new RegExp(`\\b(?:${control}|either|each|both)\\b`, "i").test(s));
  assert.ok(says, `§8's entry doesn't say an operator can set ${control} by its label on GitHub: ${ctx(this).entry}`);
});
