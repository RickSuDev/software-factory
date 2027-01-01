import assert from "node:assert/strict";
import { test } from "node:test";
import { blobOpener } from "./sources.ts";
import { slowBlobStore } from "./testing/slow-blob-store.ts";

test("a blob whose store hasn't answered at the read's time limit fails to open (#1674)", async (t) => {
  await assert.rejects(blobOpener(await slowBlobStore(t), 50)("reports/run/red-1.ndjson"), { name: "AbortError" });
});

test("a blob that stops arriving partway fails at the read's time limit (#1674)", async (t) => {
  const blob = await blobOpener(await slowBlobStore(t, "the start"), 500)("reports/run/red-1.ndjson");
  let got = "";
  await assert.rejects(async () => { for await (const chunk of blob!) got += chunk; }, { name: "AbortError" });
  assert.equal(got, "the start");
});
