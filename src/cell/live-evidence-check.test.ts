import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { readStartLines } from "../worker/start-lines.ts";
import { branchGives, checkLiveEvidenceFindable, LIVE_EVIDENCE_FINDABLE_LINE, printing, startLineNote, startLineRule, templateEmits } from "./live-evidence-check.ts";

/** A git checkout holding `files`, committed. */
function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "live-evidence-check-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "files");
  return dir;
}

const body = (section: string) => `## Problem\n\nIt asked.\n\n## Live evidence\n\n${section}`;

describe("checkLiveEvidenceFindable (#1139)", () => {
  test("without a start lines folder, only a log line no code file prints is marked branchOnly, so only a change to the branch can meet it (#1322)", async () => {
    const dir = repo({ "a.ts": 'console.log("orders: worker is ready"); main();', "a.test.ts": 'console.log("orders: saved in batches");' });
    const branchOnly = async (section: string) => (await checkLiveEvidenceFindable({ item: "77", dir, body: body(section) })).branchOnly;
    assert.equal(await branchOnly("`orders: saved in batches`"), true);
    for (const section of ["`orders: worker is ready`", "The line prints as `main()` starts.", "`GET /v1/items/<id>` holds `startNowFrom`.", "None."]) {
      assert.equal(await branchOnly(section), undefined, section);
    }
  });

  test("a section naming nothing in backticks has no evidence and no problem", async () => {
    const r = await checkLiveEvidenceFindable({ item: "77", dir: repo({ "a.ts": "" }), body: body("None. The change touches only docs and tests.") });
    assert.deepEqual(r, { evidence: null, printedBy: [], problem: null });
  });

  test("code under three words read as the log line is a problem, naming what the factory would look for", async () => {
    const dir = repo({ "src/a.ts": "main();\nconsole.log(\"worker: X\");\n" });
    const r = await checkLiveEvidenceFindable({ item: "77", dir, body: body("The worker prints a line once as `main()` starts. Check that the worker log holds `worker: X`.") });
    assert.deepEqual(r.evidence, { kind: "log", line: "main()" });
    assert.match(r.problem ?? "", /would look for the log line `main\(\)`/);
    assert.match(r.problem ?? "", /at least three words/);
  });

  test("a log line a code file on the branch prints as written passes, naming the file", async () => {
    const dir = repo({ "src/a.ts": "console.log(\"live evidence: checked 3 items\");\n" });
    const r = await checkLiveEvidenceFindable({ item: "77", dir, body: body("The worker prints:\n\n`live evidence: checked 3 items`") });
    assert.deepEqual(r.evidence, { kind: "log", line: "live evidence: checked 3 items" });
    assert.deepEqual(r.printedBy, ["src/a.ts"]);
    assert.equal(r.problem, null);
  });

  test("a log line no file prints is a problem; a feature, doc or test file holding it doesn't print it", async () => {
    const dir = repo({
      "features/x.feature": "live evidence: checked 3 items\n",
      "docs/x.md": "live evidence: checked 3 items\n",
      "src/a.test.ts": "\"live evidence: checked 3 items\"\n",
    });
    const r = await checkLiveEvidenceFindable({ item: "77", dir, body: body("`live evidence: checked 3 items`") });
    assert.deepEqual(r.printedBy, []);
    assert.match(r.problem ?? "", /would look for the log line `live evidence: checked 3 items`/);
    assert.match(r.problem ?? "", /no file on the branch prints it/);
  });

  test("a log line a template string builds passes", async () => {
    const dir = repo({ "src/a.ts": "export const say = (minutes: number) => console.log(`gives each command ${minutes} minutes`);\n" });
    const r = await checkLiveEvidenceFindable({ item: "77", dir, body: body("`gives each command 90 minutes`") });
    assert.deepEqual(r.printedBy, ["src/a.ts"]);
    assert.equal(r.problem, null);
  });

  test("a log line whose string escapes a quote passes", async () => {
    const dir = repo({ "a.ts": "console.log(\"worker: the \\\"Live evidence\\\" check ran\");\n" });
    const r = await checkLiveEvidenceFindable({ item: "77", dir, body: body('`worker: the "Live evidence" check ran`') });
    assert.deepEqual(r.printedBy, ["a.ts"]);
    assert.equal(r.problem, null);
  });

  test("the check finds every line the worker prints as it starts in this repo's own checkout, and #1487's own passes for #1487 alone", async () => {
    const root = join(import.meta.dirname, "..", "..");
    const lines = (await readStartLines()).flatMap((l) => ("line" in l ? [l] : []));
    assert.ok(lines.some((l) => l.line === LIVE_EVIDENCE_FINDABLE_LINE));
    for (const { line } of lines) assert.ok((await printing(root, line)).length > 0, line);
    const own = lines.find((l) => l.file === "1487.ts")!.line;
    const problem = async (item: string) => (await checkLiveEvidenceFindable({ dir: root, item, body: body(`\`${own}\``) })).problem;
    assert.equal(await problem("1487"), null);
    assert.match(await problem("1488") ?? "", /must end with `\(#1488\)`/);
  });

  test("a placeholder in what a route's answer holds is a problem naming it", async () => {
    const r = await checkLiveEvidenceFindable({ item: "77", dir: repo({ "a.ts": "" }), body: body("`GET /v1/floor` answers with a body that holds `startNowFrom: [{ id: <A's id> }]`.") });
    assert.equal(r.evidence?.kind, "route");
    assert.match(r.problem ?? "", /placeholder `<A's id>`/);
  });

  test("a placeholder in the route is a problem naming it", async () => {
    const r = await checkLiveEvidenceFindable({ item: "77", dir: repo({ "a.ts": "" }), body: body("`GET /v1/items/<id>` answers with a body that holds `startNowFrom`.") });
    assert.match(r.problem ?? "", /placeholder `<id>`/);
  });

  test("a route without a placeholder has no problem", async () => {
    const r = await checkLiveEvidenceFindable({ item: "77", dir: repo({ "a.ts": "" }), body: body("`GET /v1/floor` answers with a body that holds `startNowFrom`.") });
    assert.deepEqual(r.evidence, { kind: "route", route: "/v1/floor", holds: "startNowFrom" });
    assert.equal(r.problem, null);
  });
});

describe("the item's own start line (#1487)", () => {
  const FILE = "src/worker/start-lines/77.ts";
  const OTHER = { "src/worker/start-lines/41.ts": 'export const line = "worker: stock is counted (#41)";\n' };
  const LINE = "orders: batches are saved together (#77)";
  const check = (files: Record<string, string>, named = LINE) =>
    checkLiveEvidenceFindable({ dir: repo({ ...OTHER, ...files }), item: "77", body: body(`\`${named}\``) });

  test("the rule names the item's file and ending, and there is none without the folder", async () => {
    assert.deepEqual(await startLineRule(repo(OTHER), "77"), { file: FILE, ending: "(#77)" });
    assert.equal(await startLineRule(repo({ "src/worker/main.ts": "" }), "77"), null);
  });

  test("a line the item's own file holds passes, in any quotes, with its escapes undone", async () => {
    for (const text of [`export const line = "${LINE}";`, `export const line = () => '${LINE}';`, `export const line = \`${LINE}\`;`]) {
      const r = await check({ [FILE]: text });
      assert.deepEqual([r.printedBy, r.problem, r.branchOnly], [[FILE], null, undefined], text);
    }
    assert.equal((await check({ [FILE]: 'export const line = "orders: the \\"new\\" batch is saved (#77)";' }, 'orders: the "new" batch is saved (#77)')).problem, null);
  });

  test("a template string passes with its values filled in, and fails when its fixed text differs", async () => {
    const files = { [FILE]: "export const line = () => `orders: each batch holds ${size} orders (#77)`;" };
    assert.equal((await check(files, "orders: each batch holds 50 orders (#77)")).problem, null);
    const other = await check(files, "orders: no batch was ever saved (#77)");
    assert.match(other.problem ?? "", /must hold the line's text itself/);
    assert.equal(other.branchOnly, undefined);
  });

  test("the note for agents says an ordinary log message carries no issue number", () => {
    assert.match(startLineNote({ file: FILE, ending: "(#77)" }), /An ordinary log message carries no issue number and doesn't count\./);
  });

  test("a template string inside a value is part of the value: the printed line passes, and the code after it fails", async () => {
    const source = 'orders: a batch holds ${n ? `up to ${n}` : "no"} orders today (#77)';
    const files = { [FILE]: `const n = 5;\nexport const line = \`${source}\`;\n` };
    for (const printed of ["orders: a batch holds up to 5 orders today (#77)", "orders: a batch holds no orders today (#77)"]) {
      assert.equal((await check(files, printed)).problem, null, printed);
    }
    const leftover = await check(files, ': "no"} orders today (#77)');
    assert.ok(leftover.problem?.includes(`The file holds \`${source}\`: name that line`), leftover.problem ?? "passed");
  });

  test("a quote or a brace in a template string inside a value doesn't end the value", async () => {
    const files = { [FILE]: "export const line = `orders: ${n ? `it's } up to ${`${n}`}` : 0} orders are saved (#77)`;" };
    assert.equal((await check(files, "orders: it's } up to 5 orders are saved (#77)")).problem, null);
  });

  test("a line only a comment in the item's file holds fails, as its text comes from another module", async () => {
    for (const comment of [`// ${LINE}`, `/* "${LINE}" */`, `// it's "${LINE}"`]) {
      const r = await check({ "src/orders.ts": `export const L = "${LINE}";`, [FILE]: `${comment}\nimport { L } from "../../orders.ts";\nexport const line = L;\n` });
      assert.match(r.problem ?? "", /`src\/worker\/start-lines\/77\.ts` must hold the line's text itself, and it doesn't/, comment);
      assert.equal(r.branchOnly, true);
    }
  });

  test("a line held with more text after the number fails", async () => {
    assert.notEqual((await check({ [FILE]: `export const line = "${LINE} and more";` })).problem, null);
  });

  test("a line with the wrong ending fails, and names the own start line the file holds instead", async () => {
    const r = await check({ [FILE]: `export const line = "${LINE}";`, "src/a.ts": 'console.log("orders: saved in batches");' }, "orders: saved in batches");
    assert.match(r.problem ?? "", /the line must end with `\(#77\)`/);
    assert.ok(r.problem!.includes(`The file holds \`${LINE}\``), r.problem!);
    assert.equal(r.branchOnly, undefined);
  });

  test("code under three words in the section's prose is never branchOnly, and the finding says how to write the body again", async () => {
    const own = { [FILE]: `export const line = "${LINE}";` };
    for (const [files, named] of [[{}, "main()"], [{}, "docs/x.md"], [own, "main()"]] as const) {
      const r = await check(files, named);
      assert.match(r.problem ?? "", /at least three words/);
      assert.match(r.problem ?? "", /Put the log line on a line of its own/);
      assert.match(r.problem ?? "", /name nothing in backticks/);
      assert.equal(r.branchOnly, undefined, named);
    }
  });

  test("a start line of the item's own with under three words is branchOnly, as no body can name it", async () => {
    const r = await check({ [FILE]: 'export const line = "orders (#77)";' }, "orders (#77)");
    assert.match(r.problem ?? "", /at least three words/);
    assert.equal(r.branchOnly, true);
  });

  test("branchGives takes the item's own start line alone, or any printed line without the folder", async () => {
    const files = { "src/a.ts": 'console.log("orders: saved in batches");' };
    assert.equal(await branchGives(repo(files), "77", "orders: saved in batches"), true);
    assert.equal(await branchGives(repo({ ...OTHER, ...files }), "77", "orders: saved in batches"), false);
    assert.equal(await branchGives(repo({ ...OTHER, [FILE]: `export const line = "${LINE}";` }), "77", LINE), true);
  });
});

describe("templateEmits (#1139)", () => {
  test("a line that fills in the template's values", () => {
    assert.equal(templateEmits("gives each command ${minutes} minutes", "gives each command 90 minutes"), true);
  });

  test("a line that is part of what the template prints", () => {
    assert.equal(templateEmits("worker: gives each command ${minutes} minutes (#1031)", "gives each command 90 minutes"), true);
  });

  test("a line whose fixed words differ", () => {
    assert.equal(templateEmits("gives each command ${minutes} minutes", "gives each run 90 minutes"), false);
  });

  test("a template of values alone prints no line the check can tell", () => {
    assert.equal(templateEmits("${a} ${b} ${c}", "one two three"), false);
  });

  test("a value of more than one word", () => {
    assert.equal(templateEmits(
      "setup cache: the worker keeps a package cache for ${named}, and refills it when a lockfile changes on main",
      "setup cache: the worker keeps a package cache for RickSuDev/software-factory (~/.npm), and refills it when a lockfile changes on main",
    ), true);
  });

  test("a value whose code holds braces", () => {
    assert.equal(templateEmits("worker: ran ${xs.map((x) => { return x; }).length} checks as it started", "worker: ran 3 checks as it started"), true);
  });

  test("a long template with many values answers quickly", () => {
    const template = Array.from({ length: 300 }, (_, i) => `part ${i} of the prompt says \${v${i}} and more`).join(" ");
    const t0 = performance.now();
    assert.equal(templateEmits(template, "nothing here matches it at all"), false);
    assert.equal(templateEmits(template, "part 7 of the prompt says 42 and more part 8"), true);
    assert.ok(performance.now() - t0 < 1000);
  });
});
