// Step definitions for features/pbi-1139-open-pr-checks-live-evidence-can-be-found.feature.
//
// Every scenario runs the cell engine through #18's harness (setUp and runTheCell). "A run for item 1139 that has passed
// Green and Self-review" is #1005's step: #18's signed-off run resumed at open-pr, with no PR yet. The Definition of Done
// line requiring the "Live evidence" section is #960's step, which writes it after a `run: true` line, and "every other
// Definition of Done line passes" is #1075's.
//
// - A file "on the branch" is a file committed on the run's branch in the cell's checkout and pushed, before the cell
//   runs: `src/prints-<n>.ts` printing the line with console.log, as written or as a template string, or `src/calls.ts`
//   calling `main()`.
// - Open PR's agent answers every one of its own calls with "## Problem", "## Change" and then a "## Live evidence"
//   section holding the scenario's text. Every brief it gets is kept.
// - The Definition of Done judge passes every line it's asked about, unless a scenario says it fails the "Live
//   evidence" line, with a reason. Each prompt it gets is kept.
// - The "Live evidence" line's verdict is the last one the cell stored for it at open-pr, and its finding is that
//   verdict's reason.
// - "The factory's live evidence check" is `checkLiveEvidenceFindable`, run on the cell's checkout with the PR body
//   Open PR's agent wrote last.
import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkLiveEvidenceFindable } from "../../src/cell/live-evidence-check.ts";
import { commitWork, runTheCell, type Ctx as CellCtx } from "./pbi-18.steps.ts";

const SECTION = "Live evidence";
const JUDGED = /^\{"index":(\d+),"criterion":"(.*)"\}$/gm;

type Mine = {
  section: string | null;
  /** Open PR's agent's own briefs, in order. */
  briefs: string[];
  /** The bodies it wrote, in order. */
  bodies: string[];
  /** The judge's prompts. */
  judged: string[];
  /** What the judge answers for the "Live evidence" line, when a step said it fails. */
  liveFails: string | null;
  files: number;
};

function mine(world: object): Mine {
  const w = world as { pbi1139?: Mine };
  w.pbi1139 ??= { section: null, briefs: [], bodies: [], judged: [], liveFails: null, files: 0 };
  return w.pbi1139;
}

function cell(world: object): CellCtx {
  const c = (world as { pbi18?: CellCtx }).pbi18;
  assert.ok(c, "no run was set up");
  return c;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const failedHow = (c: CellCtx) => (c.error ? ` (the cell failed: ${String(c.error)})` : ` (the cell ended ${c.result})`);

/** The Definition of Done line requiring the "Live evidence" section, as #960's step wrote it. */
function liveLine(world: object): string {
  const l = cell(world).dod.split("\n").map((x) => x.replace(/^- \[ \]\s*/, "")).find((x) => x.includes(`"${SECTION}"`));
  assert.ok(l, `the Definition of Done has no line requiring the "${SECTION}" section`);
  return l;
}

const body = (section: string) =>
  `## Problem\n\nItem 1139's change needed proving in the running factory.\n\n## Change\n\nThe change.\n\n## ${SECTION}\n\n${section}`;

// ---- the branch ----

function onBranch(world: object, name: string, text: string): void {
  const c = cell(world);
  mkdirSync(join(c.dir, "src"), { recursive: true });
  writeFileSync(join(c.dir, "src", name), text);
  commitWork(c.dir, `add ${name}`, `src/${name}`);
  git(c.dir, "push", "-q", "origin", "HEAD");
  // The file is on the branch: committed at its head, as written, and pushed.
  assert.equal(git(c.dir, "show", `HEAD:src/${name}`), text.trim(), `src/${name} isn't committed at the branch's head`);
  assert.equal(git(c.dir, "rev-parse", "HEAD"), git(c.dir, "rev-parse", "@{push}"), "the branch's head isn't pushed");
}

/** Every file in the branch's checkout holding `text`, by git grep. */
export function holding(c: CellCtx, text: string): string[] {
  try {
    return git(c.dir, "grep", "-l", "-F", "--", text).split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

Given("a file on the branch calls `main\\(\\)`, so the text {string} is in the branch's files", function (text: string) {
  assert.equal(text, "main()");
  onBranch(this, "calls.ts", "export function main(): void {}\n\nmain();\n");
  assert.ok(holding(cell(this), text).length > 0);
});

Given("a file on the branch prints the line {string}", function (line: string) {
  const n = ++mine(this).files;
  onBranch(this, `prints-${n}.ts`, `console.log(${JSON.stringify(line)});\n`);
  assert.ok(holding(cell(this), line).includes(`src/prints-${n}.ts`), `no file on the branch prints "${line}"`);
});

Given("a file on the branch prints the template string {string}", function (template: string) {
  const n = ++mine(this).files;
  const name = /\$\{(\w+)\}/.exec(template)?.[1] ?? "value";
  onBranch(this, `prints-${n}.ts`, `export function say(${name}: number): void {\n  console.log(\`${template}\`);\n}\n`);
  assert.ok(holding(cell(this), `\`${template}\``).includes(`src/prints-${n}.ts`), `no file on the branch prints the template string "${template}"`);
});

Given("no file on the branch prints the line {string}", function (line: string) {
  assert.deepEqual(holding(cell(this), line), [], `a file on the branch holds "${line}"`);
});

Given("no file on the branch prints the line {string} as written", function (line: string) {
  assert.deepEqual(holding(cell(this), line), [], `a file on the branch holds "${line}" as written`);
});

// ---- Open PR's agent and the judge ----

Given("Open PR's agent writes a PR body whose {string} section is:", function (section: string, text: string) {
  assert.equal(section, SECTION);
  mine(this).section = text;
});

Given("the judge answers {string} for the {string} line, with the reason {string}", function (status: string, section: string, reason: string) {
  assert.equal(status, "failed");
  assert.equal(section, SECTION);
  mine(this).liveFails = reason;
});

When("Open PR checks the Definition of Done", { timeout: 120_000 }, async function () {
  const c = cell(this);
  const m = mine(this);
  assert.ok(m.section !== null, "no PR body was given");
  const live = liveLine(this);
  c.agent = async (a: { prompt: string; mode: string; agent?: string }, base) => {
    const r = await base(a);
    const prompt = String(a.prompt);
    const judged = [...prompt.matchAll(JUDGED)];
    if (prompt.startsWith("# Definition of Done")) {
      m.judged.push(prompt);
      const text = judged.map((g) => {
        const line = JSON.parse(`"${g[2]}"`) as string;
        const failed = line === live && m.liveFails !== null;
        return JSON.stringify({ index: Number(g[1]), status: failed ? "failed" : "passed", reason: failed ? m.liveFails : "judged" });
      }).join("\n");
      return { ...r, text };
    }
    if (c.stage !== "open-pr" || a.mode === "judge" || a.agent) return r;
    m.briefs.push(prompt);
    const b = body(m.section!);
    m.bodies.push(b);
    return { ...r, text: b };
  };
  await runTheCell(this);
});

// ---- the verdict ----

type V = { index: number; criterion: string; status: string; reason: string };

export function verdict(world: object): V {
  const c = cell(world);
  const live = liveLine(world);
  const all = [...(c.earlierCalls ?? []), ...c.calls]
    .filter((x) => x.route === "/policy-results" && x.body.file === "dod" && x.body.stageId === "open-pr")
    .flatMap((x) => (x.body.verdicts as V[]).filter((v) => v.criterion === live));
  assert.ok(all.length, `Open PR stored no verdict for the "${SECTION}" line${failedHow(c)}`);
  return all.at(-1)!;
}

Then("the {string} line fails", function (section: string) {
  assert.equal(section, SECTION);
  const v = verdict(this);
  assert.equal(v.status, "failed", `the "${SECTION}" line ${v.status}: ${v.reason}`);
});

Then("the {string} line passes", function (section: string) {
  assert.equal(section, SECTION);
  const v = verdict(this);
  assert.equal(v.status, "passed", `the "${SECTION}" line ${v.status}: ${v.reason}`);
});

const looksFor = (text: string, line: string) =>
  text.split("\n").some((l) => l.includes(line) && /\blook(?:s|ed)? for\b/i.test(l) && /\blog line\b/i.test(l));

Then("its finding says the factory would look for the log line {string}", function (line: string) {
  const v = verdict(this);
  assert.ok(looksFor(v.reason, line), `the finding doesn't say the factory would look for the log line "${line}": ${v.reason}`);
});

Then("its finding says a log line needs at least three words", function () {
  const v = verdict(this);
  assert.match(v.reason, /\b(?:three|3) words\b/i, `the finding doesn't say a log line needs at least three words: ${v.reason}`);
  assert.match(v.reason, /\blog line\b/i, `the finding doesn't speak of a log line: ${v.reason}`);
});

Then("its finding names the placeholder {string}", function (placeholder: string) {
  const v = verdict(this);
  assert.ok(v.reason.includes(placeholder) && /placeholder/i.test(v.reason), `the finding doesn't name the placeholder "${placeholder}": ${v.reason}`);
});

Then("its finding holds the reason {string}", function (reason: string) {
  const v = verdict(this);
  assert.ok(v.reason.includes(reason), `the finding doesn't hold "${reason}": ${v.reason}`);
});

// ---- Open PR's briefs ----

Then("Open PR's agent is asked to write the PR body again", function () {
  const c = cell(this);
  const n = mine(this).briefs.length;
  assert.ok(n >= 2, `Open PR's agent was asked to write the PR body ${n} time(s)${failedHow(c)}`);
});

Then("that brief says the factory would look for the log line {string}", function (line: string) {
  const b = mine(this).briefs[1];
  assert.ok(b, "Open PR's agent wasn't asked to write the PR body again");
  assert.ok(looksFor(b, line), `Open PR's second brief doesn't say the factory would look for the log line "${line}":\n${b}`);
});

// ---- the factory's own check ----

Then("the factory's live evidence check finds the log line {string} on the branch", async function (line: string) {
  const c = cell(this);
  const b = mine(this).bodies.at(-1);
  assert.ok(b, `Open PR's agent wrote no PR body${failedHow(c)}`);
  const r = await checkLiveEvidenceFindable({ dir: c.dir, item: String(c.context?.externalId), body: b });
  assert.deepEqual(r.evidence, { kind: "log", line }, `the check reads ${JSON.stringify(r.evidence)} from the section`);
  assert.ok(r.printedBy.length > 0, `the check finds no file on the branch that prints "${line}"`);
  assert.equal(r.problem, null, `the check found a problem: ${r.problem}`);
});

// ---- the judge ----

export function liveJudged(world: object): string[] {
  const live = liveLine(world);
  return mine(world).judged.filter((p) => [...p.matchAll(JUDGED)].some((g) => JSON.parse(`"${g[2]}"`) === live));
}

Then("the judge is asked about the {string} line", function (section: string) {
  assert.equal(section, SECTION);
  const c = cell(this);
  assert.ok(liveJudged(this).length > 0, `the judge was never asked about the "${SECTION}" line${failedHow(c)}`);
});

Then("the judge's prompt holds {string}", function (text: string) {
  const prompts = liveJudged(this);
  assert.ok(prompts.some((p) => p.includes(text)), `no judge prompt about the "${SECTION}" line holds "${text}":\n${prompts.at(-1) ?? ""}`);
});
