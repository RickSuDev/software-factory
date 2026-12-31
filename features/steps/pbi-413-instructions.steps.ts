// Step definitions for features/pbi-413-reviewers-follow-the-owners-review-instructions.feature.
//
// They load each text the way a cell does: an agent's instructions and tools from the options agentOptions gives a cell
// run that names it, the rubric through loadPolicy for a repo with no .factory/pr-review.md, and the PR review's prompt
// from the file the default SOP names. A cell's own FACTORY_POLICY_DIR names its image's policy files, so it's unset
// while the rubric loads, and this checkout's are read.
//
// The Thens look for words, not whole sentences, so the wording is free:
// - An instruction holds when, for each of its needs in INSTRUCTIONS, one sentence matches every pattern of the need.
// - A kind of problem has its line when one of the rubric's criteria matches every pattern in LINES. "Separate" means
//   the kinds can each be given a criterion of their own.
// - A finding's parts come in order when the prompt names each after the one before. What a part holds is read
//   from the text up to the next part.
// - The severities and kinds "to choose from" are the list after "severity" or "kind" and "one of" or a colon: names
//   parted by commas, "or" or "and" up to the sentence's end, or the bullets that follow, each named up to a colon.
import { Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { agentOptions, type AgentArgs } from "../../src/agent/run.ts";
import { loadSop } from "../../src/config/sop.ts";
import { loadPolicy, type Policy } from "../../src/policy/policy.ts";
import { ctx as repoOf } from "./pbi-13.steps.ts";

const repo = process.cwd();

type Mine = { rubric?: Policy; agent?: { name: string; prompt: string; tools: string[] }; prompt?: string };

function mine(world: object): Mine {
  const w = world as { pbi413Texts?: Mine };
  w.pbi413Texts ??= {};
  return w.pbi413Texts;
}

/** The text's paragraphs and list items, each on one line. */
function blocks(text: string): string[] {
  return text.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/).map((b) => b.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
}

const sentences = (text: string) => blocks(text).flatMap((b) => b.split(/(?<=[.!?])\s+/));

// ---- the rubric ----

When("a cell loads that repo's review rubric", async function () {
  // The repo's files, as #13's "a repo with no <path>" set them up.
  const { files } = repoOf(this);
  const own = process.env.FACTORY_POLICY_DIR;
  delete process.env.FACTORY_POLICY_DIR;
  try {
    mine(this).rubric = (await loadPolicy(async (path) => files.get(path) ?? null, "pr-review"))!;
  } finally {
    if (own !== undefined) process.env.FACTORY_POLICY_DIR = own;
  }
});

const LINES: Record<string, RegExp[]> = {
  "the change is correct and breaks nothing that worked": [/\bcorrect\b/i, /\bbreaks?\b/i],
  "security weaknesses": [/\bsecurity\b/i],
  "what the linked item asks for": [/\blinked item\b/i, /\basks? for\b|\bacceptance criteri(?:on|a)\b/i],
  "the rules the repo states for itself": [/\brepo's own\b|\brules the repo states for itself\b/i, /\bAGENTS\.md\b|\bCLAUDE\.md\b|\brules\b/],
  "where personal data may go": [/\bpersonal data\b/i],
  "writes that land whole and once": [/\bwrit(?:e|es|ten)\b/i, /\bwhole\b|\batomic|\ball or nothing\b/i, /\bonce\b|\btwice\b|\bidempoten/i],
  "errors, timeouts and bounds on retries and loops": [/\berrors?\b/i, /\btime-?outs?\b/i, /\bbound(?:s|ed)?\b|\blimits?\b/i, /\bretr(?:y|ies)\b/i, /\bloops?\b/i],
  "callers of what the change touches": [/\bcallers?\b/i],
  "queries and hot paths": [/\bquer(?:y|ies)\b/i, /\bhot paths?\b/i],
  "a test of each behaviour the change adds or alters": [/\btests?\b/i, /\b(?:each|every)\b/i, /\bbehaviours?\b/i],
};

Then("the rubric has a separate line for each of these:", function (table: DataTable) {
  const { rubric } = mine(this);
  assert.ok(rubric, "no rubric was loaded");
  assert.equal(rubric.source, "default", "the rubric isn't the factory's default");
  const wanted = table.hashes().map((r) => r["what the line covers"]!);
  const options = wanted.map((what) => {
    const patterns = LINES[what];
    assert.ok(patterns, `no patterns for a line on ${what}`);
    return rubric.criteria.filter((c) => patterns.every((p) => p.test(c.text))).map((c) => c.index);
  });
  const missing = wanted.filter((_, i) => !options[i]!.length);
  assert.deepEqual(missing, [], "the rubric has no line for these");
  const separate = (i: number, used: number[]): boolean =>
    i === options.length || options[i]!.some((n) => !used.includes(n) && separate(i + 1, [...used, n]));
  assert.ok(separate(0, []), `the kinds share lines: ${JSON.stringify(wanted.map((w, i) => [w, options[i]]))}`);
});

// ---- the agents' instructions ----

When("a cell loads the instructions of {string}", function (name: string) {
  const args: AgentArgs = { prompt: "# A brief", model: "claude-sonnet-4-5", effort: "medium", cwd: repo, agent: name, mode: "cell",
    webTools: [], signal: new AbortController().signal };
  const def = agentOptions(args).agents?.[name];
  assert.ok(def, `the factory ships no ${name} agent`);
  mine(this).agent = { name, prompt: def.prompt, tools: def.tools ?? [] };
});

function agent(world: object) {
  const { agent } = mine(world);
  assert.ok(agent, "no agent's instructions were loaded");
  return agent;
}

/** A need is met by one sentence that matches each of its patterns. */
type Need = RegExp[];
const NOT = /\b(?:never|not|don't|do not)\b/i;

const INSTRUCTIONS: Record<string, Need[]> = {
  "review the head once per call, give its whole answer and then stop": [
    [/\breview\b/i, /\bonce\b/i, /\bcall(?:ed)?\b/i],
    [/\b(?:whole|full|complete)\b.*\b(?:answer|review|report)\b/i],
    [/\bstop\b/i],
  ],
  "read every changed file against every line of the rubric": [
    [/\bread\b/i, /\b(?:every|each) changed file\b/i, /\b(?:every|each) (?:line|criterion)\b/i, /\brubric\b/i],
  ],
  "check each claim and each acceptance criterion": [
    [/\b(?:check|verify)\b/i, /\b(?:each|every)\b.*\bclaim\b/i],
    [/\b(?:check|verify)\b/i, /\b(?:each|every)\b.*\bacceptance criterion\b/i],
  ],
  "report only problems within the item and its change": [
    [/\b(?:only|within|outside|beyond)\b/i, /\bitem\b/i, /\b(?:change|diff)\b/i, /\b(?:report|problems?|findings?)\b/i],
  ],
  "trace each problem through the code before reporting it, and drop one that doesn't hold": [
    [/\btrace\b/i, /\b(?:each|every)\b/i, /\bcode\b/i, /\bbefore (?:you )?report/i],
    [/\bdrop\b/i, /\b(?:doesn't|does not) hold\b/i],
  ],
  "treat an author's reply as a claim to check, never as evidence": [
    [/\brepl(?:y|ies)\b/i, /\bclaims?\b/i, /\bcheck\b/i],
    [/\bevidence\b/i, NOT],
  ],
  "call something a repro only when it ran it": [
    [/\brepro\b/i, /\bonly\b|\bnever\b|\bunless\b/i, /\bran\b|\bhave run\b/i],
  ],
};

function assertTold(world: object, what: string, needs: Need[]) {
  const { name, prompt } = agent(world);
  for (const need of needs) {
    assert.ok(sentences(prompt).some((s) => need.every((p) => p.test(s))), `${name}'s instructions don't tell the reviewer to ${what}: no sentence matches ${need.map(String).join(" and ")}`);
  }
}

Then(/^the instructions tell the reviewer to (.+)$/, function (what: string) {
  const needs = INSTRUCTIONS[what];
  assert.ok(needs, `no patterns for the instruction to ${what}`);
  assertTold(this, what, needs);
});

Then("the instructions tell the reviewer not to wait for a fix, a push or CI", function () {
  assertTold(this, "not wait for a fix, a push or CI", [[NOT, /\bwait\b/i, /\bfix(?:es)?\b/i, /\bpush(?:es)?\b/i, /\bCI\b/]]);
});

Then("the instructions say the factory decides whether to call the reviewer again", function () {
  assertTold(this, "leave the next call to the factory", [[/\bfactory decides\b/i, /\b(?:call|again|another)\b/i]]);
});

Then("the instructions still tell the reviewer to review the whole branch diff again each round", function () {
  assertTold(this, "review the whole branch diff again each round", [[/\breview\b/i, /\bwhole branch diff\b/i, /\bagain\b/i, /\beach round\b/i]]);
});

Then("the instructions don't tell the reviewer to review once per call and then stop", function () {
  const { name, prompt } = agent(this);
  const told = sentences(prompt).filter((s) => /\bonce (?:per|each|every|a) (?:call|time)\b/i.test(s) || /\b(?:then|and) stop\b/i.test(s));
  assert.deepEqual(told, [], `${name}'s instructions tell the reviewer to review once per call, or to stop`);
});

Then("the reviewer's tools are exactly {string}", function (tools: string) {
  assert.deepEqual(agent(this).tools, tools.split(", "));
});

Then("the instructions tell the reviewer never to commit, push or change a file", function () {
  assertTold(this, "never commit, push or change a file", [[/\bnever commit, push or change a file\b/i]]);
});

// ---- the PR review's prompt ----

When("a cell loads the PR review's prompt", function () {
  const sop = loadSop(readFileSync(join(repo, "sop/default.yml"), "utf8"));
  const stage = sop.stages.find((s) => s.id === "pr-review");
  assert.ok(stage, "the default SOP has no pr-review stage");
  mine(this).prompt = readFileSync(join(repo, String(stage.prompt ?? "sop/prompts/pr-review.md")), "utf8");
});

export function prompt(world: object): string {
  const { prompt } = mine(world);
  assert.ok(prompt, "no prompt was loaded");
  return prompt;
}

/** What names each part of a finding, then what the prompt says the part holds. */
const PARTS: Record<string, { named: RegExp; holds: RegExp[] }> = {
  "an H3 heading with the severity's icon, the kind and a short title": { named: /\bH3 heading\b/i, holds: [/\bseverity's icon\b/i, /\bkind\b/i, /\btitle\b/i] },
  "what goes wrong, with its evidence as a file and line": { named: /\bgoes wrong\b/i, holds: [/\bevidence\b/i, /\bfile and (?:a )?line\b|\b(?:file|path):line\b/i] },
  'the heading "### Repro", with the command or test the reviewer ran and its output': { named: /### Repro\b(?!\.)/, holds: [/\bcommand\b/i, /\btest\b/i, /\bran\b/i, /\boutput\b/i] },
  'the heading "### Suggestion", with the change the reviewer suggests': { named: /### Suggestion\b(?!\.)/, holds: [/\bchange\b/i, /\bsuggest\b/i] },
};

Then("the prompt asks for each finding's text to hold these parts, in this order:", function (table: DataTable) {
  const text = prompt(this);
  const parts = table.hashes().map(({ part }) => {
    const p = PARTS[part!];
    assert.ok(p, `no patterns for the part ${part}`);
    return { part: part!, ...p };
  });
  const at: number[] = [];
  for (const p of parts) {
    const from = at.length ? at.at(-1)! + 1 : 0;
    const i = text.slice(from).search(p.named);
    assert.ok(i >= 0, `the prompt doesn't ask for ${p.part}${at.length ? ", after the part before it" : ""}`);
    at.push(from + i);
  }
  parts.forEach((p, i) => {
    // The last part's text ends with its paragraph or list item.
    const rest = text.slice(at[i], at[i + 1]);
    const own = i + 1 < parts.length ? rest : blocks(rest)[0]!;
    for (const h of p.holds) assert.match(own, h, `what the prompt says of ${p.part}`);
  });
});

Then('the prompt says to leave out "### Repro" or "### Suggestion" when the reviewer has none', function () {
  const needs = [/\b(?:leave out|leave .* out|omit)\b/i, /### Repro\b(?!\.)/, /### Suggestion\b(?!\.)/, /\bnone\b|\bhave no\b/i];
  assert.ok(blocks(prompt(this)).some((b) => needs.every((p) => p.test(b))), "the prompt doesn't say to leave out ### Repro or ### Suggestion when the reviewer has none");
});

Then(/^the prompt asks for the whole text inside the finding's one JSON line, with "\\n" for each line break$/, function () {
  const needs = [/\bwhole text\b/i, /\bone (?:JSON )?line\b/i, /\\n/, /\bline breaks?\b/i];
  assert.ok(blocks(prompt(this)).some((b) => needs.every((p) => p.test(b))), "the prompt doesn't ask for the whole text on the finding's one JSON line, with \\n for each line break");
});

/** Each list of choices the prompt gives for `word`. */
function choices(text: string, word: string): string[][] {
  const bare = (s: string) => s.replace(/[`*"]/g, "").trim();
  const list = new RegExp(`\\b${word}\\b.*?(?:\\bone of\\b:?|:)\\s*(.*)$`, "i");
  const all = blocks(text);
  return all.flatMap((b, i) => b.split(/(?<=[.!?])\s+/).flatMap((s): string[][] => {
    const m = list.exec(s);
    if (!m) return [];
    if (m[1]) return [m[1].replace(/\.$/, "").split(/,\s*(?:or|and)\s+|,\s*|\s+(?:or|and)\s+/).map(bare)];
    const rest = all.slice(i + 1);
    const end = rest.findIndex((x) => !/^[-*]\s/.test(x));
    return [(end < 0 ? rest : rest.slice(0, end)).map((x) => bare(x.replace(/^[-*]\s+/, "").split(":")[0]!.replace(/\.$/, "")))];
  }));
}

function assertChoices(text: string, word: string, names: string[]) {
  const given = choices(text, word);
  const same = (list: string[]) => JSON.stringify([...list].sort()) === JSON.stringify([...names].sort());
  assert.ok(given.some(same), `the prompt gives no list of exactly ${names.join(", ")} for the ${word}; its lists are ${JSON.stringify(given)}`);
}

Then("the prompt gives exactly these severities to choose from:", function (table: DataTable) {
  assertChoices(prompt(this), "severity", table.hashes().map((r) => r.severity!));
});

Then("the prompt gives exactly these kinds to choose from:", function (table: DataTable) {
  assertChoices(prompt(this), "kind", table.hashes().map((r) => r.kind!));
});
