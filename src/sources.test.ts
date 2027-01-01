import assert from "node:assert/strict";
import { test } from "node:test";
import { blobOpener } from "./sources.ts";
import { slowBlobStore } from "./testing/slow-blob-store.ts";

test("a blob whose store hasn't answered at the read's time limit fails to open (#1674)", async (t) => {
  await assert.rejects(blobOpener(await slowBlobStore(t), 50)("reports/run/red-1.ndjson"), { name: "AbortError" });
});

test("a blob that stops arriving partway fails at the read's time limit (#1674)", async (t) => {
  // The test fires the limit itself, once the first chunk is read, so a busy machine can't fire it sooner.
  const limit = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", () => limit.signal);
  const blob = await blobOpener(await slowBlobStore(t, "the start"), 20_000)("reports/run/red-1.ndjson");
  assert.deepEqual(timeout.mock.calls.map((c) => c.arguments), [[20_000]]);
  let got = "";
  await assert.rejects(async () => {
    for await (const chunk of blob!) {
      got += chunk;
      if (got !== "the start") continue;
      limit.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
      // The store's own break, later on, reads as an AbortError too, so the limit must have ended the read by here.
      assert.ok(blob!.destroyed, "the limit didn't end the read");
    }
  }, { name: "AbortError" });
  assert.equal(got, "the start");
});
