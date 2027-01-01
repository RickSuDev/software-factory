// #524: what the factory works out before it starts Red's agent, so the agent needn't read the repo or run the suite to
// find it: the red brief. It lists the item's scenarios, the steps of theirs a dry run of bdd.run finds no definition
// for, and the path of each step-definition file, and gives the one command that runs only the item's scenarios. It
// leaves the step patterns out, since the agent is sent its prompt again on every turn and a repo may hold thousands.
// A dry run that fails keeps no agent from starting: the brief then says why the steps are unknown.
//
// Once the attempt ends, testRunsIn counts the test runs its agent made, for the attempt's stage record.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import { executesTests, shellBackgroundedTestRun, type OwnTestCommands } from "../agent/run.ts";
import { undefinedSteps, type StepEnvelope } from "../bdd/ambiguous-steps.ts";
import { codeSpan, fenced } from "../core/fence.ts";
import { featurePickles } from "./already-passing.ts";

const run = promisify(execFile);

/** A scenario as the brief lists it: its feature file and the name the runner gives it. */
export type Listed = { path: string; name: string };

/** What a dry run found: the undefined steps' texts, the item's scenarios it read, and the files that define a step. */
export type DryRunFacts = { undefinedSteps: string[]; read: Listed[]; stepFiles: string[] };

const keyOf = (s: Listed) => `${s.path}\0${s.name}`;
const once = (all: Listed[]) => [...new Map(all.map((s) => [keyOf(s), s])).values()];

/** Every scenario carrying `tag` in `features`, feature texts by path. Rows of an outline that share a name are listed once. */
export function scenariosTagged(features: ReadonlyMap<string, string>, tag: string): Listed[] {
  const out: Listed[] = [];
  for (const [path, text] of [...features].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!text.includes(tag)) continue;
    try {
      out.push(...featurePickles(path, text).filter((p) => p.tags.some((t) => t.name === tag)).map((p) => ({ path, name: p.name })));
    } catch (e) {
      // The dry run fails on this file too, and the brief gives its error.
      console.error(`the red brief leaves out ${path}, which doesn't parse:`, e);
    }
  }
  return once(out);
}

type Envelope = StepEnvelope & { pickle?: { tags?: { name: string }[] }; testRunFinished?: unknown };

/**
 * What a dry run's Cucumber Messages report says of the scenarios carrying `tag`, or null when the report has no end of
 * run: cucumber-js writes none when it can't load a step file or parse a feature.
 */
export function dryRunFacts(ndjson: string, tag: string, dir: string): DryRunFacts | null {
  const envelopes: Envelope[] = [];
  for (const line of ndjson.split("\n")) {
    if (!line.trim()) continue;
    try {
      envelopes.push(JSON.parse(line) as Envelope);
    } catch {
      return null; // cut short
    }
  }
  if (!envelopes.some((e) => e.testRunFinished)) return null;
  const mine = new Map(envelopes.flatMap(({ pickle: p }) => (p?.tags?.some((t) => t.name === tag) ? [[p.id, p] as const] : [])));
  const cases = envelopes.filter((e) => e.testCase && mine.has(e.testCase.pickleId));
  const uris = envelopes.flatMap(({ stepDefinition: d }) => {
    const uri = d?.sourceReference.uri;
    return uri ? [(isAbsolute(uri) ? relative(dir, uri) : uri).replaceAll("\\", "/")] : [];
  });
  return {
    undefinedSteps: undefinedSteps([...envelopes.filter((e) => e.pickle), ...cases]).map((s) => s.text),
    read: once(cases.map((e) => mine.get(e.testCase!.pickleId)!).map((p) => ({ path: p.uri.replaceAll("\\", "/"), name: p.name ?? "" }))),
    // A package's own step definitions aren't a file of the repo's.
    stepFiles: [...new Set(uris)].filter((p) => !p.startsWith("../") && !/(^|\/)node_modules\//.test(p)).sort(),
  };
}

/** The checkout's step-definition files by their text, for when no dry run can name them. Files git ignores are left out. */
export async function stepFilesByText(dir: string): Promise<string[]> {
  const globs = ["ts", "mts", "cts", "tsx", "js", "mjs", "cjs", "jsx"].map((x) => `*.${x}`);
  const { stdout } = await run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...globs], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
  const out: string[] = [];
  for (const path of new Set(stdout.split("\0").filter(Boolean))) {
    const text = await readFile(join(dir, path), "utf8").catch(() => "");
    if (text.includes("@cucumber/cucumber") && /\b(?:Given|When|Then|defineStep)\s*\(/.test(text)) out.push(path);
  }
  return out.sort();
}

const named = (s: Listed) => `${codeSpan(s.path)}: ${s.name}`;
const list = (items: string[]) => items.map((x) => `- ${x}`).join("\n");

/** The red brief, a section of Red's prompt. `dry` is what the dry run found, or why it found nothing. */
export function redBrief(b: { scenarios: Listed[]; dry: DryRunFacts | { error: string; stepFiles: string[] }; command: string }): string {
  const { dry } = b;
  let steps: string[];
  if ("error" in dry) {
    steps = ["The undefined steps couldn't be listed, because the dry run of `bdd.run` failed:", fenced(dry.error)];
  } else {
    const read = new Set(dry.read.map(keyOf));
    const out = b.scenarios.filter((s) => !read.has(keyOf(s)));
    steps = [
      dry.undefinedSteps.length ? `A dry run of \`bdd.run\` finds no definition for these:\n\n${list(dry.undefinedSteps.map(codeSpan))}`
        : dry.read.length ? "Every step the dry run read already has a definition." : "",
      out.length ? `\`bdd.run\` leaves out ${out.map(named).join("; ")}. The dry run didn't read the steps of ${out.length === 1 ? "that scenario" : "those scenarios"}, so this part says nothing of them.` : "",
    ];
  }
  return [
    "## The red brief",
    "The factory worked this out just before this attempt, so you needn't search the repo or run the suite for it.",
    "### The item's scenarios",
    b.scenarios.length ? list(b.scenarios.map(named)) : "No feature file holds a scenario with the item's tag.",
    "### Steps with no definition",
    ...steps,
    "### Step-definition files",
    dry.stepFiles.length ? `Search these for a step or helper to reuse, rather than reading them whole:\n\n${list(dry.stepFiles.map(codeSpan))}` : "The repo has no step definitions yet.",
    "### The test command",
    "This runs the item's scenarios and no other:",
    fenced(b.command, "sh"),
  ].filter(Boolean).join("\n\n");
}

/**
 * How many test runs the agent made in an attempt's transcript: its Bash calls that execute scenarios or unit tests. A dry
 * run executes none. A call the cell refused, since it sent the run to the background itself, ran nowhere. `own` is the
 * repo's own test commands, which count whatever program they run.
 */
export function testRunsIn(transcript: string, own: OwnTestCommands = {}): number {
  const ran = new Set<string>();
  for (const line of transcript.split("\n")) {
    if (!line.includes('"tool_use"')) continue;
    let m: { type?: unknown; message?: { content?: unknown } } | null;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m?.type !== "assistant" || !Array.isArray(m.message?.content)) continue;
    for (const block of m.message.content as ({ type?: unknown; id?: unknown; name?: unknown; input?: { command?: unknown } } | null)[]) {
      if (block?.type !== "tool_use" || block.name !== "Bash" || typeof block.input?.command !== "string") continue;
      if (shellBackgroundedTestRun(block.input) === null && executesTests(block.input.command, own)) ran.add(String(block.id));
    }
  }
  return ran.size;
}
