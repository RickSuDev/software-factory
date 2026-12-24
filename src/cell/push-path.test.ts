// #713: the push-path guard. It fails when any stage or cell code pushes outside the shared push step. It reads the
// factory's own source, or the tree PUSH_GUARD_ROOT names, as the BDD steps use to show it failing.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pushSites, SHARED_PUSH_STEP } from "./push-path.ts";

const root = process.env.PUSH_GUARD_ROOT ?? join(import.meta.dirname, "..", "..");

test("no stage or cell code pushes outside the shared push step", async (t) => {
  const sites = await pushSites(root);
  for (const s of sites) t.diagnostic(`push site: ${s.file}:${s.line} (${s.how})`);
  const outside = sites.filter((s) => s.file !== SHARED_PUSH_STEP);
  assert.deepEqual(outside.map((s) => `${s.file}:${s.line} pushes by ${s.how}`), [],
    `stage or cell code pushes outside the shared push step, ${SHARED_PUSH_STEP}`);
});
