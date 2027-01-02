import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackgroundRuns, MAX_READ_CHARS, outputFiles, watchFiles, type Owner } from "./background-runs.ts";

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
    assert.deepEqual(t[0], { type: "background_output", id: mine, command: "npm test", denied: false });
    assert.equal(t[1].id, theirs);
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

  test("a read of a run that printed 500 KB or more stays under the cap, with the exit code and the last line", () => {
    const runs = new BackgroundRuns();
    const id = runs.start(own, "npm test");
    runs.write(id, "stdout", "scenario passed\n".repeat(36_000));
    runs.write(id, "stdout", "1 failing\n");
    runs.end(id, { code: 1 });
    const r = runs.read(own, id);
    assert.ok(!r.denied && r.output.length > 500_000);
    assert.ok(r.text.length < MAX_READ_CHARS + 2_000, `the answer is ${r.text.length} characters`);
    assert.match(r.text, /^`npm test` has ended: it exited 1\b/);
    assert.ok(r.text.includes("1 failing"));
    assert.ok(r.text.includes(`offset: 0`), "the agent isn't told how to read the start");
  });

  test("an offset gives the part from it on, and a read from the end gives only what was printed since", () => {
    const runs = new BackgroundRuns();
    const id = runs.start(own, "npm test");
    const big = "x".repeat(MAX_READ_CHARS * 2);
    runs.write(id, "stdout", `START${big}`);
    let r = runs.read(own, id, 0);
    assert.ok(!r.denied && r.text.includes("START") && r.text.includes(`offset: ${MAX_READ_CHARS}`));
    assert.ok(r.text.length < MAX_READ_CHARS + 2_000);
    const end = 5 + big.length;
    r = runs.read(own, id, end);
    assert.ok(!r.denied && /still running/.test(r.text) && /nothing from character/.test(r.text));
    runs.write(id, "stdout", "5 passing\n");
    r = runs.read(own, id, end);
    assert.ok(!r.denied && r.text.includes("5 passing") && !r.text.includes("START") && !r.text.includes("xxx"));
  });

  test("a denied read of another cell's run names the id it asked for", () => {
    const r = new BackgroundRuns();
    r.read(own, "bg-2");
    assert.deepEqual(lines(r, own)[0].id, "bg-2");
  });
});

describe("the files a background run writes (#522)", () => {
  const env = { HOME: "/home/me", CI: "true" };
  const found = (command: string) => outputFiles(command, "/repo", env);
  const paths = (command: string) => found(command).files.map((f) => f.path);

  test("finds redirects and tee, from the directory the command is in", () => {
    assert.deepEqual(found("npm run bdd > /tmp/bdd-full.txt 2>&1; echo \"exit: $?\" >> /tmp/bdd-full.txt"), { files: [{ path: "/tmp/bdd-full.txt", append: false }], unnamed: [] });
    assert.deepEqual(found("npm test >>out.txt").files, [{ path: "/repo/out.txt", append: true }]);
    assert.deepEqual(paths("npm test &> 'my out.txt' 2>\"err.txt\""), ["/repo/my out.txt", "/repo/err.txt"]);
    assert.deepEqual(found("npm test 2>&1 | tee -a /tmp/t.log | tail -5").files, [{ path: "/tmp/t.log", append: true }]);
    assert.deepEqual(paths("cd web && npm test > out.txt"), ["/repo/web/out.txt"]);
    assert.deepEqual(paths("npm test > ~/t.log"), ["/home/me/t.log"]);
  });

  test("leaves out what's quoted and a copied descriptor, and answers the names only the shell can work out", () => {
    assert.deepEqual(found("npm test -- --name 'a > b' \"c > d\" \\> e 2>&1 >&2 # > f"), { files: [], unnamed: [] });
    assert.deepEqual(found("npm test > $NO_SUCH_VARIABLE_522/x > out-*.txt > $(date).log; npm test > `mktemp`; cd $(mktemp -d) && npm test > out.txt"),
      { files: [], unnamed: ["$NO_SUCH_VARIABLE_522/x", "out-*.txt", "$(date).log", "`mktemp`", "out.txt"] });
  });

  test("follows variables the command sets, subshells, bash -c, and each file tee gets", () => {
    assert.deepEqual(paths('OUT=/tmp/bdd-full.txt; npm run bdd > "$OUT" 2>&1'), ["/tmp/bdd-full.txt"]);
    assert.deepEqual(paths("export D=/tmp/a F='b c' && npm test > $D/\"${F}.txt\""), ["/tmp/a/b c.txt"]);
    assert.deepEqual(paths("npm test > ${TMPDIR:-/tmp}/t.log; npm test > $PWD/u.log"), ["/tmp/t.log", "/repo/u.log"]);
    assert.deepEqual(found("f=$(mktemp); npm test > $f"), { files: [], unnamed: ["$f"] });
    // Set for npm alone, so the shell's own OUT names the file.
    assert.deepEqual(found("OUT=/tmp/x npm test > $OUT"), { files: [], unnamed: ["$OUT"] });
    assert.deepEqual(paths("(cd web && npm test) > out.txt"), ["/repo/out.txt"]);
    assert.deepEqual(paths("(cd web && npm test > in.txt); npm test > out.txt"), ["/repo/web/in.txt", "/repo/out.txt"]);
    assert.deepEqual(paths("O=/tmp/o; cd web; bash -lc \"npm test > $O; cd x\"; npm test > y"), ["/tmp/o", "/repo/web/y"]);
    assert.deepEqual(found("O=/tmp/o; bash -c 'npm test > $O'").unnamed, ["$O"]);
    assert.deepEqual(paths("npm test 2>&1 | tee a.txt b.txt 2>/dev/null"), ["/repo/a.txt", "/repo/b.txt", "/dev/null"]);
    assert.deepEqual(paths("npm test >& all.txt"), ["/repo/all.txt"]);
  });

  test("a long command is read in time in proportion to its length", () => {
    const from = process.cpuUsage().user;
    for (const s of ["a", "a=", "a=b ", "\"", "(", " ", "$", "/", "\\"]) found(`npm test ${s.repeat(20_000)} > `);
    assert.ok(process.cpuUsage().user - from < 20_000_000);
  });

  test("reads what a run wrote, and nothing it left alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "written-"));
    try {
      const at = (n: string) => join(dir, n);
      writeFileSync(at("stale"), "an earlier run\n");
      writeFileSync(at("log"), "an earlier run\n");
      symlinkSync("/proc/self/environ", at("environ"));
      mkdirSync(at("folder"));
      const read = watchFiles({ unnamed: ["$(mktemp)"], files: [{ path: at("stale"), append: false }, { path: at("log"), append: true }, { path: at("new"), append: false }, { path: at("none"), append: false },
        { path: at("environ"), append: false }, { path: at("folder"), append: false }, { path: "/dev/stdout", append: false }] });
      appendFileSync(at("log"), "this run ✔\n");
      writeFileSync(at("new"), "new\n");
      assert.deepEqual(await read(), { written: ["this run ✔\n", "new\n"], unread: [
        "$(mktemp): only the shell can work out its name", `${at("stale")}: the run hadn't changed it`, `${at("none")}: there was no such file when the run ended`,
        `${at("environ")}: it isn't an ordinary file`, `${at("folder")}: it isn't an ordinary file`] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an attempt's kept runs are its own, with what each wrote once, and whether the cell stopped it", () => {
    const runs = new BackgroundRuns();
    const ids = ["a", "b", "c", "d"].map((c) => runs.start(own, c));
    runs.start({ ...own, attempt: 1 }, "another attempt's");
    runs.write(ids[0]!, "stdout", "exit: 0\n");
    runs.end(ids[0]!, { code: 0, written: ["all passed"] });
    runs.write(ids[1]!, "stdout", "last line\n");
    runs.end(ids[1]!, { code: 1, cutOff: false, written: ["first line\nlast line\n"] });
    runs.end(ids[2]!, { code: 1, cutOff: true });
    const rest = { unread: [], report: null };
    assert.deepEqual(runs.kept(own), [
      { command: "a", output: "all passed\nexit: 0\n", cutOff: false, ...rest }, { command: "b", output: "first line\nlast line\n", cutOff: false, ...rest },
      { command: "c", output: "", cutOff: true, ...rest }, { command: "d", output: "", cutOff: true, ...rest },
    ]);
  });

  test("a report is the run's own only when no other run that ran scenarios went on beside it", () => {
    const report = { total: 1, passes: 1, passed: ["Totals add up"], failed: [] };
    const reports = (other: string) => {
      const runs = new BackgroundRuns();
      const [a, b] = [runs.start(own, "a"), runs.start(own, "b")];
      runs.write(b, "stdout", other);
      for (const id of [a, b]) runs.end(id, { code: 0, report: id === a ? report : null });
      const later = runs.start(own, "c");
      runs.write(later, "stdout", "1 scenario (1 passed)\n");
      runs.end(later, { code: 0, report });
      return runs.kept(own).map((r) => r.report);
    };
    assert.deepEqual(reports("41 tests passed\n"), [report, null, report]);
    assert.deepEqual(reports("1 scenario (1 passed)\n"), [null, null, report]);
  });
});
