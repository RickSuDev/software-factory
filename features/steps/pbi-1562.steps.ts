// Step definitions for features/pbi-1562-hold-set-while-release-applies.feature.
//
// Every scenario runs on #1548's set-up, whose hooks run for these scenarios too: PBI 89's control plane on PBI 4's test
// database, with a fake board that takes labels, and one free WIP slot. PBI 265's items and controls, #1548's labels,
// polls and holds, and PBI 89's "the scheduler ticks once" are reused.
//
// The contract these steps set up, which the code reads:
// - A tick reads the holds and releases in one query on its pool that selects from the override table, before it applies
//   any. "A scheduler tick has read the holds and releases and not yet applied them" is the real tick, stopped once the
//   database has answered that query and before the tick sees the answer. It keeps no connection or lock while it waits.
// - The tick keeps the WIP limit, so once it goes on it claims an item it finds free to claim.
import { After, Given, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type pg from "pg";
import type { RepoHost } from "../../src/adapters/types.ts";
import { fakeLauncher } from "../../src/scheduler/launcher.ts";
import { tick } from "../../src/scheduler/scheduler.ts";
import "./pbi-1548.steps.ts";
import { ctx as p89 } from "./pbi-89.steps.ts";
import { long, need } from "./pbi-8.steps.ts";

type Ctx = {
  /** The tick that stopped after its read, and what lets it go on. */
  parked?: { tick: Promise<unknown>; go: () => void };
};

function ctx(world: object): Ctx {
  const w = world as { pbi1562?: Ctx };
  return (w.pbi1562 ??= {});
}

const READS_OVERRIDES = /^\s*select\b[\s\S]*\bfrom\s+override\b/i;

/** The pool, whose first read of the overrides calls `reached` once it's answered and gives its answer only after `go`. */
function pausingPool(pool: pg.Pool, reached: () => void, go: Promise<void>): pg.Pool {
  let paused = false;
  const query = async (...args: unknown[]) => {
    const answer = await (pool.query as (...a: unknown[]) => Promise<unknown>).apply(pool, args);
    if (!paused && typeof args[0] === "string" && READS_OVERRIDES.test(args[0])) {
      paused = true;
      reached();
      await go;
    }
    return answer;
  };
  return new Proxy(pool, {
    get(target, key) {
      if (key === "query") return query;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

// This runs before #1548's After, which closes the control plane: a scenario that failed before its tick ran to its end
// lets it end here, so nothing uses the database after it.
After({ tags: "@pbi-1562 or @pbi-1602 or @pbi-1642", ...long }, async function () {
  const { parked } = ctx(this);
  parked?.go();
  await parked?.tick.catch(() => {});
});

/**
 * Starts the real tick and answers once it calls `reached`, where `at` stopped it until the scenario lets it go on. It
 * runs on the pool and the repo host `at` gives. `where` says where it stops, for a tick that ends without getting there.
 */
export async function parkTick(
  world: object, where: string, at: (reached: () => void, go: Promise<void>) => { pool: pg.Pool; repoHost: RepoHost },
): Promise<void> {
  const m = ctx(world);
  assert.ok(!m.parked, "a scheduler tick is already under way");
  const reached = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  const running = tick({
    ...at(reached.resolve, go.promise), launcher: fakeLauncher(), now: new Date(), killFlag: false,
    backlogFor: () => p89(world).fake!.adapter, secret: "pbi-1562-secret", controlUrl: "http://control.test", sopVersion: "default@1",
  });
  m.parked = { tick: running, go: go.resolve };
  await Promise.race([reached.promise, running.then(() => assert.fail(`the tick ended without ${where}`))]);
}

/** Stops the tick once the database has answered its read of the overrides, before it sees the answer. */
export async function parkAfterRead(world: object): Promise<void> {
  await parkTick(world, "reading the overrides", (reached, go) => ({ pool: pausingPool(need().pool, reached, go), repoHost: p89(world).host! }));
}

Given("a scheduler tick has read the holds and releases and not yet applied them", long, async function () {
  await parkAfterRead(this);
});

When("that scheduler tick runs to its end", long, async function () {
  const m = ctx(this);
  assert.ok(m.parked, "no scheduler tick is under way");
  m.parked.go();
  await m.parked.tick;
  m.parked = undefined;
});
