import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { itemResults } from "./item-report.ts";
import { classify } from "./messages.ts";

const TAG = "@pbi-7";
async function* inChunks(text: string, size: number): AsyncGenerator<Uint8Array> {
  const bytes = Buffer.from(text);
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}
const ndjson = (messages: object[]) => messages.map((m) => JSON.stringify(m)).join("\n");
/** One scenario's messages, from its pickle to each attempt's result. */
const scenario = (id: string, name: string, tag: string, statuses: string[]) => [
  { pickle: { id: `p${id}`, name, tags: [{ name: tag }], steps: [{ id: `s${id}`, type: "Outcome", text: "it works" }] } },
  { testCase: { id: `c${id}`, pickleId: `p${id}`, testSteps: [{ id: `t${id}`, pickleStepId: `s${id}` }] } },
  ...statuses.flatMap((status, n) => [
    { testCaseStarted: { id: `r${id}-${n}`, testCaseId: `c${id}` } },
    { testStepFinished: { testCaseStartedId: `r${id}-${n}`, testStepId: `t${id}`, testStepResult: { status } } },
  ]),
];

test("an item's results are those classify gives, however the report is cut into chunks", async () => {
  // A real run's report, each of its scenarios tagged for one of two items.
  let n = 0;
  const real = readFileSync(new URL("./fixtures/verdicts.ndjson", import.meta.url), "utf8").trim().split("\n").map((l) => {
    const m = JSON.parse(l);
    if (m.pickle) m.pickle.tags = [{ name: n++ % 2 ? "@pbi-70" : TAG }];
    return JSON.stringify(m);
  }).join("\n");
  const report = [
    ndjson([{ meta: {} }, { source: { data: `${TAG} "pickle" é😀`.repeat(50) } }]), real,
    ndjson([...scenario("x", "Retried é😀", TAG, ["FAILED", "PASSED"]), ...scenario("y", "No result", TAG, [])]),
    "", "not json", '{"testStepFinished":{"testCaseSta',
  ].join("\n");
  const want = [...classify(report).values()].filter((r) => r.tags.includes(TAG));
  assert.ok(new Set(want.map((r) => r.verdict)).size === 3 && want.some((r) => r.name === "Retried é😀"));
  for (const size of [1, 7, 64, 1000, report.length * 4]) assert.deepEqual(await itemResults(inChunks(report, size), TAG), want, `chunks of ${size} bytes`);
  assert.deepEqual(await itemResults(inChunks(report.replaceAll("\n", "\r\n"), 7), TAG), want, "CRLF");
});

test("neither a line of no use nor another item's scenarios count towards what may be held", async () => {
  const big = "x".repeat(5000);
  const report = ndjson([
    { source: { data: big } }, { gherkinDocument: { comments: [big] } }, { stepDefinition: { id: big } }, { attachment: { body: big } },
    ...Array.from({ length: 50 }, (_, i) => scenario(`o${i}`, `Other ${i}`, "@pbi-70", ["PASSED"])).flat(),
    ...scenario("m", "Mine", TAG, ["PASSED"]),
  ]);
  const got = await itemResults(inChunks(report, 100), TAG, { reportBytes: report.length, heldBytes: 1000 });
  assert.deepEqual(got.map((r) => [r.name, r.verdict]), [["Mine", "green"]]);
});

test("a read stops at the first chunk past a limit, whether of the whole report, the item's lines or one line", async () => {
  const endless = (text: string) => {
    const read = { chunks: 0, closed: false };
    const chunks = async function* () {
      try {
        for (; read.chunks < 1000; read.chunks++) yield Buffer.from(text);
      } finally {
        read.closed = true;
      }
    };
    return { read, chunks: chunks() };
  };
  const limits = { reportBytes: 10_000, heldBytes: 2000 };
  const mine = `${ndjson(scenario("m", "Mine", TAG, ["PASSED"]))}\n`;
  for (const [what, text, error] of [
    ["the whole report", `${JSON.stringify({ source: { data: "x".repeat(480) } })}\n`, /the report is over 10000 bytes/],
    ["the item's lines", mine, /the item's part of the report is over 2000 bytes/],
    ["one line", `{"pickle":"${"x".repeat(480)}`, /the item's part of the report is over 2000 bytes/],
  ] as const) {
    const { read, chunks } = endless(text);
    await assert.rejects(itemResults(chunks, TAG, limits), error, what);
    assert.ok(read.chunks < 50 && read.closed, `${what}: ${read.chunks} chunks read, closed: ${read.closed}`);
  }
});
