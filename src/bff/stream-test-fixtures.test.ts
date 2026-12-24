// Unit tests for the fixtures #819's scenarios give the event-stream test in app.test.ts: the stand-in API's delayed
// start, and the settings and record in features/fixtures/pbi-819-stream-test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startApi } from "../../features/fixtures/pbi-289-api.ts";
import { streamTestSettings, writeStreamRecord } from "../../features/fixtures/pbi-819-stream-test.ts";

test("the stand-in API starts a stream's answer startAfterMs after the call, and times its end from the call", async () => {
  const api = await startApi();
  try {
    api.stream("/v1/events", { events: [], startAfterMs: 200, endAfterMs: 300 });
    const sent = Date.now();
    const r = await fetch(`${api.url}/v1/events`);
    assert.ok(Date.now() - sent >= 190, `the answer started ${Date.now() - sent} ms after the call`);
    assert.equal(r.headers.get("content-type"), "text/event-stream");
    await r.text();
    assert.equal(api.streams[0]!.closedBy, "api");
    assert.ok(api.streams[0]!.closedAt! - api.streams[0]!.openedAt >= 290);
  } finally {
    await api.stop();
  }
});

test("a caller that leaves before the stand-in API starts its answer closes the stream, and no answer starts", async () => {
  const api = await startApi();
  try {
    api.stream("/v1/events", { events: [], startAfterMs: 500 });
    await assert.rejects(fetch(`${api.url}/v1/events`, { signal: AbortSignal.timeout(100) }));
    for (let i = 0; i < 20 && api.streams[0]?.closedAt === undefined; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(api.streams[0]!.closedBy, "caller");
  } finally {
    await api.stop();
  }
});

test("the event-stream test's settings come from its environment, and none set means none", () => {
  assert.deepEqual(streamTestSettings({}), {});
  assert.deepEqual(streamTestSettings({
    PBI819_API_START_AFTER_MS: "300", PBI819_API_END_AFTER_MS: "100", PBI819_BFF_CLOSE_AFTER_MS: "50", PBI819_RECORD: "/tmp/r.json",
  }), { apiStartAfterMs: 300, apiEndAfterMs: 100, bffCloseAfterMs: 50, recordFile: "/tmp/r.json" });
  assert.deepEqual(streamTestSettings({ PBI819_API_START_AFTER_MS: "0" }), { apiStartAfterMs: 0 });
  assert.throws(() => streamTestSettings({ PBI819_API_START_AFTER_MS: "soon" }), /PBI819_API_START_AFTER_MS/);
});

test("the event-stream test writes its record to the file its settings name, and nowhere when they name none", () => {
  const dir = mkdtempSync(join(tmpdir(), "pbi-819-unit-"));
  try {
    const file = join(dir, "record.json");
    const record = { streams: [{ url: "/v1/events", openedAt: 1, sent: [], closedAt: 5, closedBy: "caller" as const }], leftAt: 4 };
    writeStreamRecord({ recordFile: file }, record);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), record);
    writeStreamRecord({}, record);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
