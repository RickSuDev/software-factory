import assert from "node:assert/strict";
import { test } from "node:test";
import { blobReader } from "./sources.ts";
import { slowBlobStore } from "./testing/slow-blob-store.ts";

test("a blob read still going at its time limit fails (#1674)", async (t) => {
  await assert.rejects(blobReader(await slowBlobStore(t), 50)("reports/run/red-1.ndjson"), { name: "AbortError" });
});
