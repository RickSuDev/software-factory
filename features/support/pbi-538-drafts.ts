// What the steps of #538's three features share: the bodies their fake writers write, how a fake writer reads its
// request, and how a Then reads the reasons a draft went back with.
//
// The contract these read, which the code follows:
// - A request gives the factory's rules as the retro PBI writer's does since PBI 752, one block per file:
//       <factory-rules path="<path>">
//       <the file's text as main holds it now>
//       </factory-rules>
// - What a request says of the factory's rules is its own text: the request without those blocks, its fenced blocks, its
//   JSON lines and the problem it is about, all of which are data.
// - A draft that fails the check goes back in a request that gives each fault as one JSON line with a "reason", as a
//   rewrite request lists each failed criterion. Each reason names its entry's place ("§6" or the path), and is about one.
// - A child or an item that goes back is carried, with its failed body, as fenced JSON with its "title" and "body", as a
//   rewrite request carries it.
import assert from "node:assert/strict";
import { parseRuleChanges, ruleText, RULES_HEADING, SPEC_PATH } from "../../src/gate/rule-changes.ts";
import { jsonLines } from "../../src/policy/policy.ts";
import type { RulePlace } from "../../src/store/rule-changes.ts";

/** The Before a fake writer writes when its request doesn't give it the rule's text. */
export const TODO = "TODO";
export const RULES_CRITERION = "An item that changes the factory's own rules says so under a `## Changes the factory's rules` section.";

/** The rules on main as the features' Backgrounds write them out. */
export const COUNTS_CHILDREN = [
  { heading: "Spec §5", rule: "Split --> Done: every filed child Done" },
  { heading: "Spec §6", rule: "Once every child the factory filed for the parent is Done, the next poll moves the parent from Split to Done." },
];
export const GREEN_RULE = { heading: "Spec §6", rule: "Green writes the code until every scenario passes." };

/** A rule a change is to: its heading in a rules section, "Spec §N" or a policy file's path, and its text on main. */
export type Rule = { heading: string; rule: string };
/** An entry of a rules section as written. One with no Before or no After leaves that part out. */
export type Entry = { heading: string; before?: string; after?: string };

const AFTER = "The rule as the factory holds it from now on.";

// ---- bodies ----

export function rulesSection(entries: Entry[]): string {
  const part = (e: Entry) => [
    `### ${e.heading}`,
    ...(e.before === undefined ? [] : [`**Before**\n> ${e.before}`]),
    ...(e.after === undefined ? [] : [`**After**\n> ${e.after}`]),
  ].join("\n\n");
  return [RULES_HEADING, ...entries.map(part)].join("\n\n");
}

/** `lead`, then a rules section with `entries`, or none when there are none. */
export const withRules = (lead: string, entries: Entry[]) => (entries.length ? `${lead}\n\n${rulesSection(entries)}` : lead);

/** The entry a scenario's `fault` leaves in the rules section, such as `an entry "Spec §6" with no Before`. */
export function faultyEntry(fault: string): Entry {
  const wrong = /^a Before for "([^"]+)" that isn't on main$/.exec(fault);
  if (wrong) return { heading: wrong[1], before: "Green writes the code until one scenario passes.", after: AFTER };
  const missing = /^an entry "([^"]+)" with no (Before|After)$/.exec(fault);
  if (missing) return entryWithout(missing[1], missing[2], GREEN_RULE.rule);
  const headed = /^an entry headed "([^"]+)"$/.exec(fault);
  assert.ok(headed, `"${fault}" isn't a fault these steps know`);
  return { heading: headed[1], before: GREEN_RULE.rule, after: AFTER };
}

/** An entry for `heading` that lacks its Before or its After, and is right in all else. */
export function entryWithout(heading: string, missing: string, rule: string): Entry {
  assert.ok(missing === "Before" || missing === "After", `an entry has no part "${missing}"`);
  return missing === "Before" ? { heading, after: AFTER } : { heading, before: rule };
}

/** The entry that says `r` changes, its Before as main holds it. */
export const entryFor = (r: Rule): Entry => ({ heading: r.heading, before: r.rule, after: AFTER });

// ---- what a fake writer reads in its request ----

export function placeOf(heading: string): RulePlace {
  const spec = /^Spec (§\d+)$/.exec(heading);
  return spec ? { kind: "spec", section: spec[1] } : { kind: "policy", path: heading };
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const BLOCKS = /<factory-rules path="([^"]+)">\n?([\s\S]*?)<\/factory-rules>/g;

/** The entry a writer writes for `r`: its Before from the rule's text in `prompt`, or TODO when the request doesn't give it. */
export function quotedEntry(prompt: string, r: Rule): Entry {
  const place = placeOf(r.heading);
  const path = place.kind === "spec" ? SPEC_PATH : place.path;
  const given = [...prompt.matchAll(BLOCKS)].filter((m) => m[1] === path).some((m) => (ruleText(m[2], place) ?? squash(m[2])).includes(r.rule));
  return { heading: r.heading, before: given ? r.rule : TODO, after: AFTER };
}

const isJson = (line: string) => jsonLines(line).length > 0;

/** What `prompt` says itself, without the data it carries: the rules, fenced blocks, JSON lines and each text in `data`. */
export function ownText(prompt: string, data: string[] = []): string {
  let t = prompt.replace(BLOCKS, "\n\n").replace(/^(`{3,})[^\n]*\n[\s\S]*?\n\1\s*$/gm, "\n");
  for (const d of data) t = t.replaceAll(d, "");
  return t.split("\n").filter((l) => !isJson(l)).join("\n");
}

const passages = (own: string) => own.split(/\n\s*\n/).map(squash).filter(Boolean);
/** The sentences and list items of a request's own text, a sentence that runs over several lines kept whole. */
const sentences = (own: string) =>
  own.split(/\n\s*\n|\n(?=\s*[-*]\s)/).flatMap((p) => squash(p).split(/(?<=[.!?])\s+/)).filter(Boolean);

/** Whether the request says counting a split parent's children as Done is a rule change, in one sentence or two in a row. */
export function saysCountingIsARule(own: string): boolean {
  const all = sentences(own);
  return all.some((s, i) => {
    const two = `${s} ${all[i + 1] ?? ""}`;
    return [/split parent/i, /\bchild(?:ren)?\b/i, /\bDone\b/, /\brules?\b/i].every((re) => re.test(two));
  });
}

export const listsWhatAStageDoes = (own: string) => /\bwhat a stage\b[^.]*\bdoes\b/i.test(squash(own));
export const listsPolicyFormat = (own: string) => /\bpolicy file format\b/i.test(squash(own));

/** Whether the request says a change to spec section `section`, such as "§7", changes none of the factory's rules. */
export function saysNotARule(own: string, section: string): boolean {
  const names = new RegExp(`${section}(?!\\d)`);
  return sentences(own).some((s) => names.test(s)
    && /\b(?:is|are)(?:n['’]t| not) (?:among|one of|a|any|the)\b|\bchanges? (?:none|no)\b|\bnone of\b|\bneeds? no\b/i.test(s));
}

/** The kinds of `kinds` the request doesn't list as the factory's rules: in a passage about them, or the one after it. */
export function unlistedKinds(own: string, kinds: string[]): string[] {
  const all = passages(own);
  const about = all.flatMap((p, i) => (/factory['’]s (?:own )?rules/i.test(p) ? [`${p} ${all[i + 1] ?? ""}`] : []));
  const lists = (text: string, kind: string) =>
    new RegExp(`(?<![\\w-])${kind.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(text);
  const missing = about.map((text) => kinds.filter((k) => !lists(text, k)));
  return missing.sort((a, b) => a.length - b.length)[0] ?? kinds;
}

/** The child or item a request carries as fenced JSON, or null when it carries none. */
export function carried(prompt: string): { title: string; body: string } | null {
  for (const m of prompt.matchAll(/^(`{3,})[^\n]*\n([\s\S]*?)\n\1\s*$/gm)) {
    try {
      const o = JSON.parse(m[2]) as { title?: unknown; body?: unknown };
      if (typeof o.title === "string" && typeof o.body === "string") return { title: o.title, body: o.body };
    } catch {
      // Not the item's block.
    }
  }
  return null;
}

/** Whether `body` holds all of `text`, whatever its line breaks. */
export const holds = (body: string, text: string) => squash(body).includes(squash(text));

// ---- the reasons a draft went back with ----

/** Each reason a request gives, one JSON line each. */
export const reasonsIn = (prompt: string): string[] => jsonLines(prompt).map((o) => o.reason).filter((r): r is string => typeof r === "string");

/** Whether `reason` names the place `heading` is about: "§6" for "Spec §6", or the heading itself. */
export function names(reason: string, heading: string): boolean {
  const key = heading.replace(/^Spec /, "");
  return new RegExp(`(?<![\\w/.-])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`).test(reason);
}

export const saysNotOnMain = (r: string) =>
  /\bBefore\b/i.test(r) && /\bmain\b/.test(r) && /isn['’]t on main|not on main|doesn['’]t match|does not match|holds no/i.test(r);
export const saysMissing = (r: string, part: string) => new RegExp(`\\bno\\s+(?:\\*\\*)?${part}\\b`, "i").test(r);
export const saysNotAPlace = (r: string) => /(?:isn['’]t|is not|neither|not)\b.*\bspec section\b.*\bpolicy file\b|\bmain holds no\b/i.test(r);
export const saysImplementsNothing = (r: string) => /\bnames? (?:nothing|neither|no plan task)\b/i.test(r) && /\bimplements?\b/i.test(r);

/** Checks some reason of `prompt` names `heading` and `says` what's wrong with it. */
export function assertReason(prompt: string, what: string, test: (reason: string) => boolean): void {
  const all = reasonsIn(prompt);
  assert.ok(all.some(test), `no reason the draft went back with ${what}: ${JSON.stringify(all)}`);
}

// ---- a body's rules section ----

/** Checks `body`'s rules section has exactly `rows` as its entries, in any order, each with an After. */
export function assertEntries(body: string, rows: { heading: string; before: string }[]): void {
  const entries = parseRuleChanges(body);
  const shown = entries.map((e) => ({ heading: e.place.kind === "spec" ? `Spec ${e.place.section}` : e.place.path, before: e.before }));
  const sorted = (xs: { heading: string; before: string | null }[]) =>
    xs.map((x) => ({ heading: x.heading, before: x.before })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assert.deepEqual(sorted(shown), sorted(rows), `the entries of the rules section of:\n${body}`);
  for (const [i, e] of entries.entries()) assert.ok(e.after, `the entry for ${shown[i].heading} has no After:\n${body}`);
}

export function assertNoSection(body: string, heading: string): void {
  assert.ok(!body.split(/\r?\n/).some((l) => l.trim() === heading), `the body has a "${heading}" section:\n${body}`);
}
