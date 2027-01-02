// #524: what the factory works out before it starts Red's agent, so the agent needn't read the repo or run the suite to
// find it: the red brief. It lists the item's scenarios, the steps of theirs a dry run of bdd.run finds no definition
// for, and the path of each step-definition file, and gives the one command that runs only the item's scenarios. It
// leaves the step patterns out, since the agent is sent its prompt again on every turn and a repo may hold thousands.
// A dry run that fails keeps no agent from starting: the brief then says why the steps are unknown.
//
// Once the attempt ends, testRunsIn counts the test runs its agent made, for the attempt's stage record.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, posix, relative } from "node:path";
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

type Envelope = StepEnvelope & { source?: { uri: string; data: string }; pickle?: { tags?: { name: string }[] }; testRunFinished?: unknown };

/** The checkout a dry run ran in: its root, its feature texts by path, the paths of all its files, and `bdd.report`. */
export type Checkout = { dir: string; features: ReadonlyMap<string, string>; files: string[]; report: string };

/**
 * The folder of the checkout a dry run's report counts its paths from, "" for the root. cucumber-js writes each path
 * relative to the folder it runs in, which `cd web && ...` or `npm --prefix web ...` moves, and no message names that
 * folder. So it is the one from which the report's paths lead to the checkout's files: first to the most feature files
 * whose text the report holds, then to the most files. Of two that do so equally, the one that holds the report wins.
 */
function folderRunIn(envelopes: Envelope[], { features, files, report }: Checkout): string {
  const slashed = (uri: string) => uri.replaceAll("\\", "/");
  const sources = new Map(envelopes.flatMap(({ source: s }) => (s ? [[slashed(s.uri), s.data] as const] : [])));
  const uris = [...new Set([...sources.keys(), ...envelopes.flatMap((e) => [e.pickle?.uri, e.stepDefinition?.sourceReference.uri])
    .filter((u) => u !== undefined).map(slashed)])].filter((u) => !isAbsolute(u));
  const folders = new Set([""]);
  for (const file of files) {
    for (let d = posix.dirname(file); d !== "." && !folders.has(d); d = posix.dirname(d)) folders.add(d);
  }
  const most = (among: string[], score: (folder: string) => number) => {
    const scores = among.map(score);
    const top = scores.reduce((a, b) => Math.max(a, b), 0);
    return { top, folders: among.filter((_, i) => scores[i] === top) };
  };
  const byText = most([...folders], (f) => [...sources].filter(([uri, text]) => features.get(posix.join(f, uri)) === text).length);
  const known = new Set(files);
  const byPath = most(byText.folders, (f) => uris.filter((uri) => known.has(posix.join(f, uri))).length);
  if (!byText.top && !byPath.top) return "";
  const holdsReport = (f: string) => f !== "" && posix.normalize(slashed(report)).startsWith(`${f}/`);
  return byPath.folders.filter(holdsReport).sort((a, b) => b.length - a.length)[0] ?? byPath.folders.sort((a, b) => a.length - b.length)[0]!;
}

/**
 * What a dry run's Cucumber Messages report says of the scenarios carrying `tag`, or null when the report has no end of
 * run: cucumber-js writes none when it can't load a step file or parse a feature. Its paths start at the checkout's root,
 * whatever folder bdd.run runs cucumber in.
 */
export function dryRunFacts(ndjson: string, tag: string, checkout: Checkout): DryRunFacts | null {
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
  const folder = folderRunIn(envelopes, checkout);
  const fromRoot = (uri: string) => (isAbsolute(uri) ? relative(checkout.dir, uri).replaceAll("\\", "/") : posix.join(folder, uri.replaceAll("\\", "/")));
  const uris = envelopes.flatMap(({ stepDefinition: d }) => {
    const uri = d?.sourceReference.uri;
    return uri ? [fromRoot(uri)] : [];
  });
  return {
    undefinedSteps: undefinedSteps([...envelopes.filter((e) => e.pickle), ...cases]).map((s) => s.text),
    read: once(cases.map((e) => mine.get(e.testCase!.pickleId)!).map((p) => ({ path: fromRoot(p.uri), name: p.name ?? "" }))),
    // A package's own step definitions aren't a file of the repo's.
    stepFiles: [...new Set(uris)].filter((p) => !p.startsWith("../") && !/(^|\/)node_modules\//.test(p)).sort(),
  };
}

/** The checkout's files that match `globs`, all of them for none, tracked or new. Files git ignores are left out. */
export async function checkoutFiles(dir: string, globs: string[] = []): Promise<string[]> {
  const { stdout } = await run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...globs], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(stdout.split("\0").filter(Boolean))];
}

/** The checkout's step-definition files by their text, for when no dry run can name them. Files git ignores are left out. */
export async function stepFilesByText(dir: string): Promise<string[]> {
  const globs = ["ts", "mts", "cts", "tsx", "js", "mjs", "cjs", "jsx"].map((x) => `*.${x}`);
  const out: string[] = [];
  for (const path of await checkoutFiles(dir, globs)) {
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
