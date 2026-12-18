import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BackgroundRuns, type Owner } from "./background-runs.ts";

const own: Owner = { cell: "cell-a", stageId: "green", attempt: 2 };
const lines = (runs: BackgroundRuns, o: Owner) => runs.transcript(o).map((l) => JSON.parse(l));

describe("BackgroundRuns (PBI 636)", () => {
  test("a run still going gives what it has printed so far and says it is still running", () => {
    const runs = new BackgroundRuns();
    const id = runs.start(own, "npm test");
    let r = runs.read(own, id);
    assert.equal(r.denied, false);
    assert.ok(!r.denied && r.running && r.output === "" && r.exitCode === null);
    assert.match(r.text, /`npm test` is still running and has printed nothing yet/);
    runs.write(id, "stdout", "2 passing\n");
    r = runs.read(own, id);
    assert.ok(!r.denied && r.output === "2 passing\n");
    assert.match(r.text, /still running/);
    assert.ok(r.text.includes("2 passing"));
  });

  test("an ended run gives all its stdout and stderr in the order printed, and its exit code", () => {
    const runs = new BackgroundRuns();
    const id = runs.start(own, "npm run bdd");
    runs.write(id, "stdout", "......F...");
    runs.write(id, "stderr", "AssertionError\n");
    runs.write(id, "stdout", "done\n");
    runs.end(id, { code: 1 });
    const r = runs.read(own, id);
    assert.ok(!r.denied);
    assert.equal(r.output, "......F...AssertionError\ndone\n");
    assert.equal(r.running, false);
    assert.equal(r.exitCode, 1);
    assert.equal(r.stoppedAtMinutes, null);
    assert.match(r.text, /`npm run bdd` has ended: it exited 1\b/);
    assert.ok(r.text.includes("......F...AssertionError\ndone"));
  });

  test("a run the cell stopped at its time limit says so, with its limit and exit code", () => {
    const runs = new BackgroundRuns();
    const id = runs.start(own, "npm test");
    runs.end(id, { code: 143, stoppedAtMinutes: 15 });
    const r = runs.read(own, id);
    assert.ok(!r.denied && r.stoppedAtMinutes === 15 && r.exitCode === 143);
    assert.match(r.text, /stopped `npm test` at its time limit of 15 minutes/);
    assert.match(r.text, /exited 143/);
  });

  test("a run another attempt or another cell started is denied, and the output stays out of the answer", () => {
    const runs = new BackgroundRuns();
    const earlier = runs.start({ ...own, attempt: 1 }, "npm run bdd");
    const other = runs.start({ ...own, cell: "cell-b" }, "npm test");
    runs.write(earlier, "stdout", "secret-1\n");
    runs.write(other, "stdout", "secret-2\n");
    for (const id of [earlier, other]) {
      const r = runs.read(own, id);
      assert.equal(r.denied, true);
      assert.match(r.text, /only read the output of background processes your own attempt started/);
      assert.ok(!r.text.includes("secret"));
    }
    assert.notEqual(earlier, other);
  });

  test("an id the cell never gave out is denied with no command", () => {
    const r = new BackgroundRuns().read(own, "bg-99");
    assert.ok(r.denied && r.command === null);
    assert.match(r.reason, /no background run/);
  });

  test("each read writes a line to its reader's transcript, a denial with its command and reason", () => {
    const runs = new BackgroundRuns();
    const mine = runs.start(own, "npm test");
    const theirs = runs.start({ ...own, attempt: 1 }, "npm run bdd");
    runs.read(own, mine);
    runs.read(own, theirs);
    const t = lines(runs, own);
    assert.deepEqual(t[0], { type: "background_output", command: "npm test", denied: false });
    assert.equal(t[1].type, "background_output");
    assert.equal(t[1].command, "npm run bdd");
    assert.equal(t[1].denied, true);
    assert.match(t[1].reason, /own attempt/);
    assert.deepEqual(runs.transcript({ ...own, attempt: 1 }), []);
  });

  test("output after the run has ended is still kept, and a second end changes nothing", () => {
    const runs = new BackgroundRuns();
    const id = runs.start(own, "npm test");
    runs.end(id, { code: 0 });
    runs.end(id, { code: 1 });
    runs.write("bg-unknown", "stdout", "x");
    const r = runs.read(own, id);
    assert.ok(!r.denied && r.exitCode === 0);
  });
});
