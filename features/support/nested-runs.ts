// How many of the suite's own scenarios may run a nested copy of the suite at once. PBI 283's, PBI 376's and PBI 419's
// steps each start cucumber-js over the whole suite, and every such run loads all the step files again, a few hundred
// MB each. With 4 workers each running one, beside the suite's own process, a cell's 4 GiB ran out, the kernel killed
// a process, and `npm run bdd` either never ended or died without a verdict. So a step takes one of NESTED_SLOTS slots
// for as long as its nested run lasts, and waits for one when they're all taken.
//
// cucumber-js runs its workers as threads of one process, each with its own module state, so the slots are
// directories under a temp directory of the process's own: making one with mkdir takes it, since only one mkdir of a
// path can succeed, and removing it gives it back. A nested run is another process, so its own nested runs, if any,
// count against its own slots, and a step never waits on a slot its own run holds.
//
// The temp directory is named for the process's id and its start time (src/bdd/process-identity.ts), not for its id
// alone (#649). A process killed while it holds a slot, by a step's time limit, a scenario that kills a run, the cell's
// command timeout or the run's watchdog, leaves that slot's directory behind, and process ids come round again. Named
// for the id alone, a later cucumber-js that got that id found the slots taken by a process that was gone, and every
// worker that needed one waited for it for good, printing nothing, until the cell's command timeout killed the run.
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryLimitBytes, nestedSlotsFor } from "../../src/bdd/memory.ts";
import { processIdentity } from "../../src/bdd/process-identity.ts";
import { scenarioName } from "../../src/bdd/nested-runs.ts";
const spike = (kind: string, asked: number, got: number) => process.stderr.write(`\nSPIKE ${kind} pid=${process.pid} wait=${((got - asked) / 1000).toFixed(1)} hold=${((Date.now() - got) / 1000).toFixed(1)} at=${Math.round(asked / 1000)} | ${scenarioName()}\n`);

/**
 * 2 on a machine with more than 6 GiB, as CI's runners have, and 1 on one with 6 GiB or less, as in a factory cell's
 * 6 GiB or a cell limited to 4 GiB, where two nested runs of the suite at once took the full suite past its budget and
 * the kernel killed the test process (#661, nestedSlotsFor).
 */
export const NESTED_SLOTS = nestedSlotsFor(memoryLimitBytes());
const SLOTS = join(tmpdir(), `bdd-nested-slots-${processIdentity()}`);

/** Runs `run` once one of the NESTED_SLOTS slots is free, holding it until `run` settles. */
export async function inNestedSlot<T>(run: () => Promise<T>): Promise<T> {
  mkdirSync(SLOTS, { recursive: true });
  const asked = Date.now();
  for (;;) {
    for (let i = 0; i < NESTED_SLOTS; i++) {
      const slot = join(SLOTS, String(i));
      try {
        mkdirSync(slot);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw e;
      }
      const got = Date.now();
      try {
        return await run();
      } finally {
        spike("one", asked, got);
        rmSync(slot, { recursive: true, force: true });
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/**
 * Runs `run` once it holds every one of the NESTED_SLOTS slots, holding them until `run` settles (#661). A nested run
 * that starts nested runs of its own, as #661's practice runs of the suite's own scenarios do, loads the whole suite
 * two levels deep, and two of them at once took the full suite's peak past its memory budget. The slots are taken in
 * order, so two steps waiting for all of them can't each hold one the other waits for.
 */
export async function inAllNestedSlots<T>(run: () => Promise<T>): Promise<T> {
  mkdirSync(SLOTS, { recursive: true });
  const held: string[] = [];
  const asked = Date.now();
  let got = asked;
  try {
    for (let i = 0; i < NESTED_SLOTS; i++) {
      const slot = join(SLOTS, String(i));
      for (;;) {
        try {
          mkdirSync(slot);
          held.push(slot);
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
    got = Date.now();
    return await run();
  } finally {
    spike("all", asked, got);
    for (const slot of held) rmSync(slot, { recursive: true, force: true });
  }
}
