// An item's "## Changes the factory's rules" section (PBI 395): what it says it changes, read and held to `main`.
// Pure, apart from the reader of `main` the check is handed.
import { createHash } from "node:crypto";
import type { RuleChange, RulePlace } from "../store/rule-changes.ts";

/** The heading an item says it changes the factory's own rules under. Any other heading isn't read. */
export const RULES_HEADING = "## Changes the factory's rules";
/** The factory's spec, where section §N is the <section> whose <h2> opens with <span class="n">0N</span>. */
export const SPEC_PATH = "docs/superpowers/specs/2026-11-05-software-factory-design.html";
/** A policy file of the factory: a Markdown file directly under `policy/` or `.factory/`. No other path of the factory's repo is read. */
export const POLICY_PATH = /^(policy|\.factory)\/[A-Za-z0-9_-]+\.md$/;

/** True when `path` is a file a rule change may name and the check may read: the spec, or a policy file of the factory. */
export function isRulesFile(path: string): boolean {
  return path === SPEC_PATH || POLICY_PATH.test(path);
}

/** The branch every Before is held to. */
export const RULES_REF = "main";

/** A rule change as the readiness check read it, with what's wrong with its entry, if anything. */
export type RuleChangeRead = RuleChange & { problem?: string };

/** "spec section §6", or a policy file's path, as comments and the item page name a rule. */
export function placeName(p: RulePlace): string {
  return p.kind === "spec" ? `spec section ${p.section}` : p.path;
}

/** The key a place is matched on: "§6" or the policy file's path, as the judge names it. */
export function placeKey(p: RulePlace): string {
  return p.kind === "spec" ? p.section : p.path;
}

/**
 * "§N" or "§N.M", one section, or "§§N, M", a list naming more than one: each spec section a "§" names. A second number
 * after a single "§", as in "§6 and 10-minute leases", isn't a section.
 */
const SECTIONS = /§§\s*(\d+(?:\.\d+)*(?:\s*(?:,|\/|&|and|or)\s*\d+(?:\.\d+)*)*)|§\s*(\d+(?:\.\d+)*)/gi;
/**
 * The branch or commit in a GitHub link, up to the path. `main`, `HEAD` and a commit are one part, so a folder after one
 * is the path's own. Any other branch's name may hold a "/", so where it ends can't be told, and any folder may be in it.
 */
const REF = String.raw`(?:(?:refs\/heads\/)?(?:main|HEAD|[0-9a-f]{40})\/|(?!(?:refs\/heads\/)?(?:main|HEAD|[0-9a-f]{40})\/)(?:[^\s\/]+\/)+?)`;
/** What may stand before a policy file's path and still name the file at the repo's root: a GitHub link, or a path through the repo's name. */
const ROOT = String.raw`(?:https?:\/\/)?(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\/(?:blob|blame|edit|raw|tree)\/${REF}|(?:https?:\/\/)?raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/${REF}|(?:[\w.-]*\/)*software-factory\/`;
/**
 * Each policy file of the factory named in free text, with or without a leading `./` or `/`, a GitHub link or the repo's
 * name in front. It must stand as a whole path, so `docs/policy/x.md` and `policy/x.md.bak` name none. The repo has one
 * `.factory/`, at its root, so a path that ends in a file directly under `.factory/` names that file whatever is in front.
 * Any letter case counts, and the name keeps the judge's spelling, so `Policy/dor.md` needs cover rather than being dropped.
 */
const POLICY_IN_TEXT = new RegExp(String.raw`(?:(?<![\w./-])(?:${ROOT}|\.?\/)?(?=policy\/)|(?<![\w.-])(?=\.factory\/))((?:policy|\.factory)\/[A-Za-z0-9_-]+\.md)(?![\w/-]|\.\w)`, "gi");
/** The "/" that joins a file or a "§N" to a rule named after it, as in `.factory/dor.md/.factory/dod.md`, `dor.md/dod.md` or `§6/policy/dor.md`. */
const JOINING_SLASH = /(?<=\.(?:md|[cm]?[jt]sx?|ya?ml|json|html?)|§\s*\d+(?:\.\d+)*)\/(?=§|\.?\/?(?:policy|\.factory)\/|[\w-]+\.md(?![\w/-]|\.\w))/gi;
/**
 * A bare Markdown file name, such as "dor.md", which may be short for a policy file's path. The names of a repo's own
 * root files, such as CLAUDE.md, are left out, since they never are.
 */
const BARE_MD_IN_TEXT = /(?<![\w./-])(?:\.?\/)?(?!(?:CLAUDE|AGENTS|README)\.md)([A-Za-z0-9_-]+\.md)(?![\w/-]|\.\w)/gi;
/** The extensions that make a word with no "/" a file's name, so "e.g" isn't one. */
const BARE_FILE = /^[\w-]+(?:\.[\w-]+)*\.(?:md|[cm]?[jt]sx?|ya?ml|json|toml|html?|css|sql|sh|feature)$/i;

/** A file with no extension, by its well-known name or its leading ".", such as `cell/Dockerfile` or `.gitignore`, but not `.factory` or a bare `.md`. */
const NO_EXTENSION = /(?:^|\/)(?:Dockerfile|Containerfile|Makefile|CODEOWNERS|LICENSE|\.(?!(?:factory|md)$)[A-Za-z][\w-]*)$/;

/** The spec's file name, by which an entry names the spec whatever is in front of it, such as a GitHub link. */
const SPEC_FILE = SPEC_PATH.split("/").at(-1)!;

/** `text` without its file and folder paths, but for the spec's own and the folders `policy/` and `.factory/` themselves. */
function withoutPaths(text: string): string {
  return text.replace(/[\w./-]+/g, (word) => {
    const w = word.replace(/[.-]+$/, "");
    if (w.toLowerCase().endsWith(SPEC_FILE) || /^(?:\.?\/)?(?:policy\/|\.factory\/?)$/i.test(w)) return word;
    const folder = w.endsWith("/");
    return folder || /\/[^/]*\.[A-Za-z]\w*(?:\/|$)/.test(w) || BARE_FILE.test(w) || NO_EXTENSION.test(w) ? " " : word;
  });
}

/** What a path leaves beside it that is still part of naming the file: a line number, a link's `?plain=1`, or a glob's `*.md`. */
const PATH_REST = /(?::|#L|\blines?\s+)\d+(?:\s*(?:[-–:,]|\band\b|\bto\b)\s*L?\d+)*(?![\w-])|\?plain=1\b|\*\.\w+/gi;
/** The words that say nothing of a rule when they stand beside a path. Any other word may name one, so keep this list short. */
const FILLER = new Set(["a", "an", "the", "this", "its", "in", "of", "at", "on", "to", "from", "under", "and", "or", "see", "file", "files", "path", "line", "lines", "change", "changes", "edit", "edits", "default", "sop", "http", "https"]);

/** True when `words`, an entry without its paths, holds only punctuation, line numbers and filler, so it can't name a rule. */
function onlyFiller(words: string): boolean {
  return (words.replace(PATH_REST, " ").match(/[\p{L}\p{N}]+/gu) ?? []).every((w) => FILLER.has(w.toLowerCase()));
}

/**
 * The factory's rules dor.md's rules line names in words: the state machine and its states, leases, the scenario lock,
 * red proof, approval counting, path floors, a stage, and a policy file or its format. Text naming one names a rule.
 * "State" counts only as a noun, as in "the NotReady state" or "a state", so "The item states it ..." names no rule.
 */
const RULE_WORDS = /\bstages?\b|\bstate[\s-]+machine\b|\b(?:a|an|the|its|new|each|every|which|what|another|one)\s+states?\b|\bstates?\s+(?:transitions?|changes?)\b|\b(?:NotReady|InProgress|SignOff|NeedsInput|InReview|FeatureChangeRequest)\b|\b(?:Eligible|Queued|Accepted|Done|Failed|Abandoned|Split)\s+states?\b|\bleases?\b|\bscenario[\s-]+lock|\bred[\s-]+proof|\bapproval[\s-]+count|\bcount(?:s|ing)?\s+(?:of\s+)?approvals?\b|\bpath[\s-]+floors?\b|\bpolicy\b|\.factory\b/i;

/** #1646: what parts one rule from the next in an entry: "and", a comma or a semicolon. An "and" inside a file's name, such as `policy/a-and-b.md`, parts nothing. */
const RULE_JOINER = /[,;]|(?<![\w\/-])and(?:\/or)?(?![\w-]|\.\w)/i;

/** #1646: a line number that opens a list of them, as in "lines 2 and 5". */
const LINE_NUMBER = /(?::|#L|\blines?\s+)\d/i;
/**
 * #1646: a part that is only a number or a range, which goes on with a list of line numbers when it follows one. Only
 * spaces, quotes, brackets, emphasis, "&" and closing punctuation may stand around it. Any other sign, as in "§5", "#12",
 * "≥ 2" or "5%", makes the number something else than a line's, so its part is read as an entry of its own.
 */
const NUMBER_ALONE = /^[\s`'"‘’“”()[\]*_&]*L?\d+(?:\s*(?:[-–:]|to\b)\s*L?\d+)*[\s`'"‘’“”()[\]*_.:!?–—-]*$/i;

/**
 * #1646: the entries one entry of the judge's `rules` list is read as. One that names a policy file by its full path is
 * split at each joiner, and each part is read just as if the judge had listed it alone, so a part joined to a path needs
 * the cover it needs by itself: "the state machine", "the state machine in §7" and "the state machine in pr-review.md"
 * alike. Any other entry is read whole. It doesn't judge whether a part names a rule, since asking once too often beats
 * letting a rule through.
 */
function entryParts(entry: string): string[] {
  if (entry.replace(JOINING_SLASH, " ").search(POLICY_IN_TEXT) < 0) return [entry];
  // A list such as "§§5, 6" is joined by "/" first, so its numbers stay with their "§§". A part that holds only line
  // numbers, as in "policy/dor.md, lines 2 and 5", is part of naming the file (#857), so it's dropped. That's told after
  // the split, so a rule that opens with a number, as in "policy/dor.md line 4 and 2 approvals needed", isn't taken for one.
  let inLines = false;
  return entry.replace(SECTIONS, (list) => list.replace(/,|and/gi, "/")).split(RULE_JOINER).filter((p) => {
    const moreLines = inLines && NUMBER_ALONE.test(p);
    inLines = moreLines || LINE_NUMBER.test(p);
    return !moreLines && /[\p{L}\p{N}]/u.test(p.replace(PATH_REST, " "));
  });
}

/** The judge's `rules` list as the entries to read: its text entries, each split into its parts (#1646). */
function judgedEntries(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => (typeof r === "string" && r.trim() ? entryParts(r) : []));
}

/** A place one entry (a part entryParts gives) names, by its key, with what the entry's own `§N` match was. */
type EntryPlace = { key: string; match?: string };

/**
 * PBI 687: every place one entry of the judge's `rules` list names, each its own rule: each spec section any "§" in it
 * names, as "§N", the path of each policy file in it, whatever words the judge puts around it, and each bare Markdown
 * file name, such as "dor.md". An entry with none of these is one place, its trimmed text, so a rule named only in
 * words, such as "the state machine" or "section 5", still needs cover. #857: unless what it names is a path no rule
 * change can name, such as `sop/default.yml`, with only filler around it. That gives none. Any other word beside the
 * path, as in "src/store/items.ts (item states)", may name a rule, so its entry still needs cover. So does the spec's
 * own path with no "§N": it names a rule change without saying which section. An
 * entry that joins other rules to a policy file's full path is split by entryParts before it comes here (#1646).
 */
function entryPlaces(entry: string): EntryPlace[] {
  const out: EntryPlace[] = [];
  const add = (p: EntryPlace) => {
    if (!out.some((o) => o.key === p.key)) out.push(p);
  };
  for (const m of entry.matchAll(SECTIONS)) {
    for (const n of (m[1] ?? m[2]).split(/\s*(?:,|\/|&|and|or)\s*/i)) if (n) add({ key: `§${parseInt(n, 10)}`, match: m[0] });
  }
  const paths = entry.replace(JOINING_SLASH, " ");
  for (const m of paths.matchAll(POLICY_IN_TEXT)) add({ key: m[1] });
  for (const m of paths.matchAll(BARE_MD_IN_TEXT)) if (!out.some((o) => o.key.endsWith(`/${m[1]}`))) add({ key: m[1] });
  if (out.length === 0) {
    const words = withoutPaths(entry);
    if (words === entry || !onlyFiller(words)) add({ key: entry.trim().replace(/^`|`$/g, "") });
  }
  return out;
}

/** The judge's `rules` list as places' keys: "§N" for each spec section an entry names, each policy file in it, each part in words beside one (#1646), and the text of one naming a rule only in words (PBI 687). */
export function judgedRules(raw: unknown): string[] {
  const out: string[] = [];
  for (const r of judgedEntries(raw)) {
    for (const p of entryPlaces(r)) if (!out.includes(p.key)) out.push(p.key);
  }
  return out;
}

/**
 * PBI 687: the spec sections whose changes aren't the factory's rules. dor.md's rules line names WIP and scheduling in
 * §7 and the dashboard in §8 as needing no "Changes the factory's rules" section.
 */
const NOT_RULES = new Set(["§7", "§8"]);

/** True when a change to the place `key` names ("§N" or a policy file's path) is a change to the factory's own rules. */
export function isFactoryRule(key: string): boolean {
  return !NOT_RULES.has(key);
}

/** "§7" or "§8", with any subsection, as a whole token. */
const OUTSIDE_SECTION = /§+\s*[78](?:\.\d+)*(?![\d.]*\d)/g;

/**
 * PBI 687: true when the judge's raw `rules` list names at least one rule, and each entry names §7 or §8 and nothing
 * else that could name a place: no other number or "§", no path or policy file, no stage. "§7", "Spec §7.2" and
 * "§7 and §8" are such entries; "§7/§6", "§§7, 6" and "policy/dor.md, on WIP in §7" aren't. It reads the raw list, not
 * its keys, so a reader that drops a key can't leave §7 alone behind.
 */
export function onlyOutsideRules(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false;
  const entries = raw.filter((r) => typeof r !== "string" || r.trim() !== "");
  return entries.length > 0 && entries.every((r) => typeof r === "string" && outsideAlone(r));
}

/** True when `entry` names §7 or §8 and nothing else that could name a place, as onlyOutsideRules reads each entry. */
function outsideAlone(entry: string): boolean {
  if (entry.search(OUTSIDE_SECTION) < 0) return false;
  const rest = entry.replace(OUTSIDE_SECTION, " ");
  return !/[§\d\/\\]/.test(rest) && !/\.[A-Za-z]/.test(rest) && !RULE_WORDS.test(rest);
}

/**
 * PBI 687: true when `text`, such as the judge's reason for failing the rules line, names a rule other than §7 or §8:
 * another spec section, by "§N" or "section N", a policy file or ".factory/" path, or a rule dor.md's rules line names
 * in words, such as a stage, the state machine, a lease, the scenario lock or approval counting.
 */
export function namesOtherRule(text: string): boolean {
  for (const m of text.matchAll(/(?:§+\s*|\bsection\s+)(\d+)/gi)) if (!NOT_RULES.has(`§${Number(m[1])}`)) return true;
  return /(?:^|[\s`'"(])(?:policy|\.factory)\/|\b[\w-]+\.md\b/i.test(text) || RULE_WORDS.test(text);
}

/**
 * A rule the judge found, by its place's key, with its name as a finding gives it. `rule` is true when a section has to
 * cover it: any place but §7 or §8, and §7 or §8 too when its entry says more than §7 or §8 alone, such as
 * "§7 and the state machine", and names no other place the engine can read (PBI 687). Such an entry may hide another
 * rule in words, so its key is held to the section like any rule, whatever else the judge named.
 * `worded` is set for a bare file name the judge gave with other text beside it, such as "dor.md and the state machine",
 * in any entry. That text may name another rule, so an entry for the file's path doesn't cover it (#1581).
 */
export type JudgedRule = { key: string; name: string; rule: boolean; worded?: true };

/** A bare file name that stands alone, with only spaces, backticks or quotes round it (#1581). */
const BARE_NAME_ALONE = /^[\s`'"‘’“”]*[A-Za-z0-9_-]+\.md[\s`'"‘’“”]*$/;

/** True when a section entry for `place` covers the judged rule: by its key, or for a policy file by its name without its folder too, unless the rule is `worded` (#1581). */
export function coversRule(place: RulePlace, r: JudgedRule): boolean {
  const key = placeKey(place);
  return key === r.key || (!r.worded && POLICY_PATH.test(key) && key.split("/")[1] === r.key);
}

const STAGE = /\b([A-Za-z][\w-]*)\s+stage\b/i;
const NOT_STAGE = new Set(["the", "a", "an", "each", "every", "any", "one"]);
const EDGE = /^(?:[\s,:;.()\-–—]|\b(?:and|the|in|of|under|spec|section)\b)+|(?:[\s,:;.()\-–—]|\b(?:in|of|under|spec|section)\b)+$/gi;

/**
 * The judge's `rules` list as judgedRules reads it, each with its name: "spec section §N", or for a stage in spec §6's
 * stage table, such as "§6 address stage", "the address stage in spec section §6" (PBI 687). An entry that names one
 * spec section and says which of its rules in a few words, such as "§5 NotReady state", keeps those words:
 * "spec section §5 (NotReady state)". Repeats are dropped.
 */
export function judgedRuleNames(raw: unknown): JudgedRule[] {
  const out: JudgedRule[] = [];
  // A repeat is dropped, but one that needs cover makes the rule it repeats need cover too.
  const add = (j: JudgedRule) => {
    const had = out.find((o) => o.name === j.name);
    if (had) {
      had.rule ||= j.rule;
      if (j.worded) had.worded = true;
    } else out.push(j);
  };
  for (const r of judgedEntries(raw)) {
    const places = entryPlaces(r);
    const hidden = places.every((p) => !isFactoryRule(p.key)) && !outsideAlone(r);
    for (const p of places) {
      const rule = isFactoryRule(p.key) || hidden;
      if (!p.key.startsWith("§")) {
        add({ key: p.key, name: p.key, rule, ...(BARE_NAME_ALONE.test(p.key) && !BARE_NAME_ALONE.test(r) && { worded: true }) });
        continue;
      }
      const place = `spec section ${p.key}`;
      const stage = p.key === "§6" ? STAGE.exec(r) : null;
      let name = place;
      if (stage && !NOT_STAGE.has(stage[1].toLowerCase())) name = `the ${stage[1]} stage in ${place}`;
      else if (places.length === 1 && p.match) {
        const words = r.replace(p.match, " ").replace(/`/g, "").replace(EDGE, "").replace(/\s+/g, " ").trim();
        if (words && words.length <= 60) name = `${place} (${words})`;
      }
      add({ key: p.key, name, rule });
    }
  }
  return out;
}

/** The section's lines, from the line after its heading up to the next heading of level one or two, or null when it has none. */
export function rulesSection(body: string): string[] | null {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === RULES_HEADING);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2}\s/.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

/**
 * `body` without its "Changes the factory's rules" section, each up to the next heading of level one or two as
 * rulesSection reads it, so its "###" entries and their Before and After go with it (PBI 687).
 */
export function withoutRulesSection(body: string): string {
  const kept: string[] = [];
  let dropping = false;
  let dropped = false;
  for (const line of body.split(/\r?\n/)) {
    if (line.trim() === RULES_HEADING) dropping = true;
    else if (/^#{1,2}\s/.test(line)) dropping = false;
    if (dropping) dropped = true;
    else kept.push(line);
  }
  return !dropped ? body : kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Each rule the item's section changes, in its order. A "### Spec §N" heading names a spec section, and any other "###"
 * heading a policy file by its path, its first word. Under it, "**Before**" and "**After**" are each followed by their text as "> "
 * quote lines, joined into one line. A part the entry doesn't give is null.
 */
export function parseRuleChanges(body: string): RuleChange[] {
  const joined = (p: string[] | null) => (p === null ? null : squash(p.join(" ")) || null);
  return ruleEntries(body).map((e) => ({ place: e.place, before: joined(e.before), after: joined(e.after) }));
}

/** One "###" entry of the rules section as written: its heading's text, its place, and its Before and After quote lines. */
type RawEntry = { heading: string; place: RulePlace; before: string[] | null; after: string[] | null };

/** A part's quote lines joined with line breaks, blank lines at either end dropped, or null when it holds no text. */
function writtenText(part: string[] | null): string | null {
  const lines = part ?? [];
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start]!.trim()) start++;
  while (end > start && !lines[end - 1]!.trim()) end--;
  const text = lines.slice(start, end).map((l) => l.trimEnd()).join("\n");
  return text.trim() ? text : null;
}

/**
 * #638, #1713: each entry's Before and After as the item writes them, in the section's order, one per "###" heading as
 * parseRuleChanges reads them: the quote lines with only the "> " marker taken off, and the heading's text without code
 * marks. A part is null where parseRuleChanges' is.
 */
export function ruleChangeTexts(body: string): { heading: string; before: string | null; after: string | null }[] {
  return ruleEntries(body).map((e) => ({ heading: e.heading, before: writtenText(e.before), after: writtenText(e.after) }));
}

/** #638: each entry's heading and After, as ruleChangeTexts gives them. */
export function ruleChangeAfters(body: string): { heading: string; after: string | null }[] {
  return ruleChangeTexts(body).map(({ heading, after }) => ({ heading, after }));
}

function ruleEntries(body: string): RawEntry[] {
  const lines = rulesSection(body);
  if (!lines) return [];
  const out: RawEntry[] = [];
  let cur: RawEntry | null = null;
  let part: "before" | "after" | null = null;
  const flush = () => {
    if (cur) out.push(cur);
  };
  for (const line of lines) {
    const h = /^###\s(.+)$/.exec(line);
    if (h) {
      flush();
      // The "#" marks that may close a heading aren't its text, unless it has no other.
      const text = h[1].trim();
      const name = (text.replace(/(?<!#)#+$/, "") || text.slice(0, 1)).replace(/`/g, "").trim();
      const spec = /^spec\s+§\s*(\d+)/i.exec(name);
      // A policy heading names its file by its first word, so a description may follow it, as one may follow "Spec §N".
      const path = name.split(/\s+/)[0].replace(/(?<![,:;.])[,:;.]+$/, "");
      cur = { heading: name, place: spec ? { kind: "spec", section: `§${Number(spec[1])}` } : { kind: "policy", path }, before: null, after: null };
      part = null;
      continue;
    }
    if (!cur) continue;
    const label = /^\s*\*\*(Before|After):?\*\*:?(.*)$/i.exec(line);
    if (label) {
      part = label[1].toLowerCase() as "before" | "after";
      cur[part] = [];
      const inline = /^>\s?(.*)$/.exec(label[2].trimStart());
      if (inline) cur[part]!.push(inline[1]);
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote && part) cur[part]!.push(quote[1]);
  }
  flush();
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", sect: "§" };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (e, name: string) => {
  if (name[0] === "#") return String.fromCodePoint(parseInt(name.slice(name[1] === "x" || name[1] === "X" ? 2 : 1), name[1] === "x" || name[1] === "X" ? 16 : 10));
  return ENTITIES[name.toLowerCase()] ?? e;
});
const BLOCK = /^(p|div|li|ul|ol|br|hr|h[1-6]|tr|td|th|table|thead|tbody|section|blockquote|pre|dl|dt|dd|figure|figcaption|details|summary|aside|header|footer|nav|article)$/i;

/** HTML without its tags, comments, scripts and styles, its entities not yet decoded: each block tag gives `mark`, an inline one nothing. */
function untagged(html: string, mark: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (_t, name: string) => (BLOCK.test(name) ? mark : ""));
}

/** HTML read as prose: a block tag parts words, an inline one doesn't, entities are decoded and whitespace runs are one space. */
function htmlText(html: string): string {
  return squash(decode(untagged(html, " ")));
}

const straightQuotes = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/** Text as it's compared: straight quotes, no Markdown emphasis or code marks, one space between words. */
function comparable(s: string): string {
  return squash(straightQuotes(s).replace(/\*\*|__|`/g, ""));
}

/**
 * The text of the rule's place in `source`, as a Before is compared with it: a spec section's HTML read as prose, or a
 * policy file's Markdown. Null when the spec has no such section.
 */
export function ruleText(source: string, place: RulePlace): string | null {
  if (place.kind === "policy") return comparable(source);
  return specSections(source).find((s) => s.section === place.section)?.text ?? null;
}

/** A section of the spec as the readiness check reads it: "§N", its heading, and its body's text as a Before is compared with it. */
export type SpecSection = { section: string; title: string; text: string };

/** Each numbered section of the spec's HTML, in order: its "§N", and its heading and body as HTML. */
function* sectionParts(html: string): Generator<{ section: string; title: string; body: string }> {
  for (const part of html.split(/<section\b/i).slice(1)) {
    const h = /<h2\b[^>]*>\s*<span class="n">\s*(\d+)\s*<\/span>([\s\S]*?)<\/h2>/i.exec(part);
    if (!h) continue;
    yield { section: `§${Number(h[1])}`, title: h[2], body: part.slice(h.index + h[0].length).split(/<\/section>/i)[0] };
  }
}

/** PBI 752: each numbered section of the spec's HTML, in order, its text read as ruleText reads it. */
export function specSections(html: string): SpecSection[] {
  return [...sectionParts(html)].map((s) => ({ section: s.section, title: comparable(htmlText(s.title)), text: comparable(htmlText(s.body)) }));
}

/** #1713: the part of `source` that `place` names, as written: a spec section's body, or a policy file whole. Null when the spec has no such section. */
export function placeSource(source: string, place: RulePlace): string | null {
  if (place.kind === "policy") return source;
  for (const s of sectionParts(source)) if (s.section === place.section) return s.body;
  return null;
}

/** Where one sentence ends and the next starts. "e.g." and the like end none. */
const SENTENCE_GAP = /(?<=[.!?]["')\]]*)(?<!\b(?:e\.g|i\.e|vs|cf)\.)\s+/i;

/**
 * Markdown without its emphasis marks, for text that's quoted as well as compared: a `*` or `_` that is text stays, as in
 * a code span or a glob such as src/*.ts or features/**\/*.feature. A mark beside the "/" of a path, or a `*` before a
 * file's extension, is read as a glob's even outside a code span.
 */
function withoutEmphasis(s: string): string {
  // A code span's own marks are set aside first, since emphasis may run across the span.
  return s.replace(/(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (span) => span.replace(/\*/g, "\uE000").replace(/_/g, "\uE001"))
    .replace(/\*\*(?![\s/*])((?:[^*]|\*(?!\*))*?)(?<![\s/])\*\*/g, "$1")
    .replace(/(?<![\p{L}\p{N}_])__(?![\s_])(.*?)(?<!\s)__(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/(?<![\p{L}\p{N}*])\*(?![\s/*])([^*]*)(?<![\s/])\*(?![\p{L}\p{N}*/]|\.[\p{L}\p{N}])/gu, "$1")
    .replace(/\uE000/g, "*").replace(/\uE001/g, "_");
}

/** The sentences of each block of prose, its emphasis already taken out: straight quotes, no code marks, one space between words, and none without a letter or digit. */
function blockSentences(blocks: string[]): string[] {
  return blocks.flatMap((b) => squash(straightQuotes(b).replace(/`/g, "")).split(SENTENCE_GAP)).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** #1713: the sentences of a part of the spec's HTML, read as prose, where a `*` is always text. A block, such as a paragraph or list item, ends its last one. */
export function htmlSentences(html: string): string[] {
  return blockSentences(untagged(html, "\0").split("\0").map(decode));
}

/** #1713: the sentences of Markdown text, such as a policy file or an approved After. A blank line, a list item or a heading ends the one before it, and its marker isn't read. */
export function markdownSentences(text: string): string[] {
  const blocks: string[] = [];
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    const starts = BLOCK_START.test(line);
    if (starts || !open) blocks.push("");
    blocks[blocks.length - 1] += ` ${starts ? line.replace(BLOCK_START, "").replace(/^\s*\[[ xX]\]\s/, "") : line}`;
    open = line.trim() !== "" && !/^\s*#{1,6}\s/.test(line);
  }
  return blockSentences(blocks.map(withoutEmphasis));
}

const wordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Where `quote` is in `text` as whole words, so no letter or digit runs on past either end, or -1. */
export function quotedAt(text: string, quote: string): number {
  if (!quote) return -1;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
    const cut = (wordChar(quote[0]) && wordChar(text[i - 1])) || (wordChar(quote.at(-1)) && wordChar(text[i + quote.length]));
    if (!cut) return i;
  }
  return -1;
}

/** True when `quote` is in `text` as whole words. */
const quotes = (text: string, quote: string): boolean => quotedAt(text, quote) >= 0;

/**
 * #638: true when the rule's place in `source` (as ruleText reads it) holds `quote` word for word, as an After is held to
 * the run's branch. Markdown emphasis and code marks in the quote don't count, nor does markup in the source, nor line
 * breaks, with one exception for a policy file: a line of a quote of several lines that opens a Markdown block, such as
 * a `- [ ]` criterion, a list item or a heading, has to open a line of the file too, so a criterion run onto the line
 * before it doesn't hold.
 */
export function placeHolds(source: string, place: RulePlace, quote: string): boolean {
  // A policy file is Markdown too, so its single-`*` emphasis is stripped as the quote's is: an After written with emphasis holds.
  const text = place.kind === "policy" ? comparable(plainEmphasis(source)) : ruleText(source, place);
  // A quote is held as written too, so a `*` that isn't emphasis, as in two globs such as `src/*.ts` and `test/*.ts`, can match the spec's.
  const held = text !== null && (quotes(text, comparable(quote)) || quotes(text, comparable(plainEmphasis(quote))));
  if (!held || place.kind !== "policy" || !quote.includes("\n")) return held;
  const starts = source.split(/\r?\n/).map((l) => comparable(plainEmphasis(l)));
  return quote.split(/\r?\n/).filter((l) => BLOCK_START.test(l)).every((l) => {
    const line = comparable(plainEmphasis(l));
    return starts.some((s) => s.startsWith(line) && !wordChar(s[line.length]));
  });
}

/** A Markdown line that opens a block of its own: a list item, a checkbox, a numbered item or a heading. */
const BLOCK_START = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s)/;

/** Markdown text without its single-`*` emphasis marks: "*five*" reads "five"; a list bullet or a lone `*` is kept. */
function plainEmphasis(s: string): string {
  return s.replace(/(^|[^\p{L}\p{N}*])\*(?!\s)([^*]*?[^\s*])\*(?![\p{L}\p{N}*])/gu, "$1$2");
}

/**
 * Checks each entry: it names a spec section or a policy file of the factory, it gives a Before and an After, and its
 * Before is found word for word in its place on `main`. A heading naming any other path is never read, so an item can't
 * use the check to probe the factory's other files.
 * `read` reads a file of the factory's repo on `main`, or null when it isn't there. Without it, no Before can be held
 * to `main`, so every entry that gives one fails. Each spec or policy file is read once.
 */
export async function checkRuleChanges(changes: RuleChange[], read: ((path: string) => Promise<string | null>) | undefined): Promise<RuleChangeRead[]> {
  const files = new Map<string, Promise<string | null>>();
  const file = (path: string) => {
    if (!files.has(path)) files.set(path, read ? read(path) : Promise.resolve(null));
    return files.get(path)!;
  };
  const out: RuleChangeRead[] = [];
  for (const ch of changes) {
    const name = placeName(ch.place);
    const path = ch.place.kind === "spec" ? SPEC_PATH : ch.place.path;
    let problem: string | undefined;
    if (ch.place.kind === "policy" && !POLICY_PATH.test(ch.place.path)) problem = `${name} isn't a spec section or a policy file of the factory.`;
    else if (ch.before === null) problem = `The entry for ${name} gives no Before.`;
    else if (ch.after === null) problem = `The entry for ${name} gives no After.`;
    else if (!read) problem = `The factory couldn't read main to check the Before quoted for ${name}.`;
    else {
      const source = await file(path);
      const text = source === null ? null : ruleText(source, ch.place);
      if (text === null) problem = `main holds no ${name}, so the Before quoted for it doesn't match main.`;
      else if (!quotes(text, comparable(ch.before))) problem = `The Before quoted for ${name} doesn't match main word for word.`;
    }
    out.push(problem ? { ...ch, problem } : { ...ch });
  }
  return out;
}

/** SHA-256 over each rule's place, Before and After, in order: what an owner's approval is for. */
export function ruleChangesHash(changes: RuleChange[]): string {
  const plain = changes.map((c) => ({ place: c.place, before: c.before, after: c.after }));
  return createHash("sha256").update(JSON.stringify(plain)).digest("hex");
}

export type DiffWord = { text: string; changed: boolean };

/** Each side's words, split on whitespace, with those outside their longest common run marked changed. */
export function wordDiff(before: string, after: string): { before: DiffWord[]; after: DiffWord[] } {
  const a = before.split(/\s+/).filter(Boolean);
  const b = after.split(/\s+/).filter(Boolean);
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const keptA = new Set<number>();
  const keptB = new Set<number>();
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) {
      keptA.add(i++);
      keptB.add(j++);
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  return {
    before: a.map((text, i) => ({ text, changed: !keptA.has(i) })),
    after: b.map((text, j) => ({ text, changed: !keptB.has(j) })),
  };
}
