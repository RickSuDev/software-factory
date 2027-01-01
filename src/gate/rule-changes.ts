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
 * #1581: every key a section entry for the place covers: its placeKey, and for a policy file its name without its folder
 * too, such as "pr-review.md", since the judge sometimes names it so. A bare name that two folders hold, such as
 * "dor.md", is covered by an entry for either file.
 */
export function placeKeys(p: RulePlace): string[] {
  const key = placeKey(p);
  return p.kind === "policy" && POLICY_PATH.test(key) ? [key, key.slice(key.indexOf("/") + 1)] : [key];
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
/**
 * A "\" between two parts of a path, as in `policy\dor.md` or `policy\/dor.md`. One beside a quote or backtick, or after
 * a ".md", escapes what follows it, as in `\"policy/dor.md\"` or `policy/dor.md\n`, and is no part of the path.
 */
const PATH_BACKSLASH = /(?<=[\w.-])(?<!\.md)\\+\/?(?=[\w.-])/gi;
/** The "/" that joins a file or a "§N" to a rule named after it, as in `.factory/dor.md/.factory/dod.md`, `dor.md/dod.md` or `§6/policy/dor.md`. */
const JOINING_SLASH = /(?<=\.(?:md|[cm]?[jt]sx?|ya?ml|json|html?)|§\s*\d+(?:\.\d+)*)\/(?=§|\.?\/?(?:policy|\.factory)\/|[\w-]+\.md(?![\w/-]|\.\w))/gi;
/**
 * A bare Markdown file name, such as "dor.md", which may be short for a policy file's path. The names of a repo's own
 * root files, such as CLAUDE.md, are left out, since they never are.
 */
const BARE_MD_IN_TEXT = /(?<![\w./-])(?:\.?\/)?(?!(?:CLAUDE|AGENTS|README)\.md)([A-Za-z0-9_-]+\.md)(?![\w/-]|\.\w)/gi;
/** A policy folder named on its own, as in "dor.md in policy/", "the .factory dor.md" or "the policy folder", and not as part of a file's path. */
const FOLDER_IN_TEXT = /(?<![\w./-])(?:\.?\/)?(?:(policy|\.factory)\/(?![\w-]|\.\w)|(\.factory)(?![\w/-]|\.\w)|(policy)(?=`?\s+(?:folder|directory)\b))/gi;
/** A file's folder given right after it, as in "<file> in policy/" or "<file> (.factory/)", or right before it, as in ".factory <file>" or "the policy folder's <file>". */
const FOLDER_NAME = String.raw`(?:\.?\/)?(?:policy|\.factory)(?:\/|\b)(?:\s+(?:folder|directory)\b)?`;
const FOLDER_AFTER_FILE = new RegExp(String.raw`<file>(?:\s+(?:in|under|from)\s+(?:the\s+)?${FOLDER_NAME}|\s*\(\s*(?:(?:in|under|from)\s+)?(?:the\s+)?${FOLDER_NAME}\s*\))`, "gi");
const FOLDER_BEFORE_FILE = new RegExp(String.raw`(?<![\w./-])${FOLDER_NAME}(?:['’]s?)?\s+(?=<file>)`, "gi");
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
/** A spec section named without a "§": "section 5", or a list after "sections", as in "sections 5 and 6". */
const WORDED_SECTION = String.raw`\bsections\s+(\d+(?:\.\d+)*(?:\s*(?:,|\/|&|and|or)\s*\d+(?:\.\d+)*(?![\w-]))*)|\bsection\s+(\d+(?:\.\d+)*)`;
/**
 * RULE_WORDS and a section named in words, without a plain "policy" or ".factory", which beside a policy file only say
 * where it is, as in "policy file policy/dor.md".
 */
const RULE_BESIDE_FILE = new RegExp(RULE_WORDS.source.replace(String.raw`|\bpolicy\b|\.factory\b`, String.raw`|\bpolicy[\s-]+files?[\s-]+format\b|${WORDED_SECTION}`), "i");
/** What joins a rule in words to a policy file: "and" and words like it, or a comma, ";", "&", "+" or "/". */
const JOINER = String.raw`(?:\b(?:and|or|plus|as\s+well\s+as|along\s+with|together\s+with)\b|[,;&+/])`;
/** A bracket that joins a rule to the file before it, as in "(and the state machine)". */
const BRACKET_OPENS_WITH_JOINER = new RegExp(String.raw`^\(\s*${JOINER}`, "i");
/** A phrase that only describes a policy file, as in "the review stage's rubric", with up to three words before its rule's own. "The review stage's row" is a rule. */
const FILE_DESCRIPTION = new RegExp(String.raw`(?:\b(?!(?:and|or|plus|as|with)\b)[\w-]+(?:['’]s?)?\s+){0,3}(?:${RULE_BESIDE_FILE.source})(?:['’]s?)?\s+(?:own\s+)?(?:rubric|prompt|brief)\b`, "gi");
/**
 * Stages by name, as in "the review stage" or "the plan and review stages": the names of spec §6's stage table and the
 * SOP, and short forms of them. Any other word may be another rule, as in "the lease and review stages".
 */
const STAGE_NAME = String.raw`(?:understand|specify|plan(?:ning)?|sign[\s-]?off|red|green|build|(?:self|pr)[\s-]review|review|open[\s-]pr|address|risk[\s-]approval|merge(?:\s+and\s+verify)?|record[\s-]increment)\b`;
const NAMED_STAGES = String.raw`(?:(?:the|each|every|both)\s+)?${STAGE_NAME}(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+|\s*[&/]\s*)${STAGE_NAME})*\s+stages?\b`;
const STAGE_USE = String.raw`(?:(?:which\s+is\s+|that\s+is\s+)?(?:(?:read|used)\s+)?(?:at|in|on|during|for|by|of)\s+${NAMED_STAGES}|(?:(?:which|that)\s+)?${NAMED_STAGES}\s+(?:reads?|uses?))`;
/**
 * Words that say which stages use a file, as in "<file>, read at the plan and review stages", "<file>'s findings line,
 * which the review stage reads" or "the rubric for the review stage". They have to follow the file, the spec, a "§N" or
 * the file's rubric, since "a new row for the review stage" is a rule, and to end there, since "the review stage row" is one.
 */
const FILE_USE = new RegExp(
  String.raw`(<file>|${SPEC_FILE.replaceAll(".", String.raw`\.`)}|§\s*\d+(?:\.\d+)*(?:\s+of\s+the\s+spec)?|\b(?:rubric|prompt|brief)\b)(?:['’]s?)?(?:\s+(?:findings?|rubric|rules?|lines?|text|wording)\b){0,3}\s*,?\s*${STAGE_USE}(?=\s*(?:$|[.:]|<file>|${JOINER}))`, "gi");
/** The same said before the file: "at the review stage, <file>", "the review stage reads <file>" or "the review stage's <file>". */
const USE_BEFORE_FILE = new RegExp(String.raw`^\s*(?:(?:(?:read|used)\s+)?(?:at|in|on|during|for|by)\s+${NAMED_STAGES}\s*[,:]?|${NAMED_STAGES}(?:['’]s?|\s+(?:reads?|uses?)))\s*(?:the\s+)?(?=<file>)`, "gi");
/** A section of the policy file itself, as in "section 2 of <file>" or "<file> section 2". */
const FILE_SECTION = new RegExp(String.raw`(?:${WORDED_SECTION})\s+(?:of|in)\s+(?:the\s+)?(?=<file>)|(?<=<file>(?:['’]s?)?\s+)(?:${WORDED_SECTION})`, "gi");
/** What a line or rule of a file is about: "about", "on" or "for" and the words after it, up to the next joiner, file, dash or stop. */
const TOPIC = String.raw`(?:about|on|for)\s+(?:(?!${JOINER}|<file>|\s-\s)[^.:()–—])+`;
/** Up to four words that say which line or rule it is, as in "the state machine line". A joiner or a preposition ends them. */
const LINE_WORDS = String.raw`(?:\b(?!(?:and|or|plus|as|with|along|together|to|in|of|on|for|from|about|that|which)\b)[\w-]+(?:['’]s?)?\s+){0,4}`;
/**
 * A line or rule of the policy file itself, named by its topic: "<file>'s line about the state machine", "<file>, the
 * line on leases", "the rules line of <file>, on what a stage does" or "the line about leases in <file>". A rule joined
 * to it, as in "<file>'s findings line and the state machine", stays.
 */
const FILE_LINE = new RegExp([
  String.raw`<file>\s+${LINE_WORDS}lines?\b(?!\s*\d)(?:\s*,?\s*${TOPIC})?`,
  String.raw`<file>['’]s?\s+${LINE_WORDS}(?:lines?|rules?)\b(?:\s*,?\s*${TOPIC})?`,
  String.raw`<file>\s+(?:(?:findings?|rules?)\s+)?(?:lines?|rules?)\s*,?\s*${TOPIC}`,
  String.raw`<file>\s*,\s*(?:the|its)\s+(?:(?:findings?|rules?)\s+)?lines?\s+(?!for\b)${TOPIC}`,
  String.raw`${LINE_WORDS}\b(?:lines?|rules?)\s+(?:of|in)\s+(?:the\s+)?<file>(?:\s*,?\s*${TOPIC})?`,
  String.raw`\b(?:lines?|rules?)\s+${TOPIC}(?<=\s(?:of|in)\s+(?:the\s+)?)<file>`,
].join("|"), "gi");
/** Stages right after the file with no joiner, as in "<file> review stage", which only label it. "<file> review stage row" is a rule. */
const FILE_LABEL = new RegExp(String.raw`(<file>(?:['’]s?)?(?:\s+(?:findings?|rubric|rules?|lines?|text|wording)\b){0,3})\s+${NAMED_STAGES}(?=\s*(?:$|[.:]|<file>|${JOINER}))`, "gi");
/** A bracket that holds only named stages, as in "(the review and address stages)", and the text it has to follow to label the file. */
const STAGES_BRACKET = new RegExp(String.raw`^\(\s*${NAMED_STAGES}\s*\)$`, "i");
const FILE_BEFORE = /<file>(?:['’]s?)?(?:\s+(?:findings?|rubric|rules?|lines?|text|wording)\b){0,3}\s*$/i;
/** A bracket with no joiner in it, and the line of the file it has to follow to be that line's topic, as in "<file> rules line (what a stage does)". */
const TOPIC_BRACKET = new RegExp(String.raw`^\((?:(?!${JOINER}|<file>|\s-\s)[^.:()–—])+\)$`, "i");
const LINE_BEFORE = new RegExp(String.raw`(?:<file>['’]s?\s+${LINE_WORDS}(?:lines?|rules?)|<file>\s+${LINE_WORDS}lines?|\b(?:lines?|rules?)\s+(?:of|in)\s+(?:the\s+)?<file>)\s*$`, "i");
/** The words beside a bare file name that only name or describe the file. Any other word may name a rule, so keep this list short. */
const DESCRIBING = new Set([...FILLER, "policy", "factory", "folder", "directory", "markdown", "md", "spec", "section", "sections", "rule", "rules", "rubric", "prompt", "brief", "text", "wording",
  "finding", "findings", "severity", "pr", "review", "reviewer", "definition", "ready", "own", "itself", "which", "that", "is", "it", "read", "reads", "used", "uses", "by", "for", "with", "as", "well", "along", "together", "plus"]);
/** Words of spec §7 and §8, which hold none of the factory's rules. */
const OUTSIDE_WORDS = /\b(?:WIP(?:\s+limits?)?|scheduling|dashboard)\b/gi;
/** A rubric with the words that say which, as in "the grading rubric". */
const WHICH_RUBRIC = new RegExp(String.raw`${LINE_WORDS}\b(?:rubric|prompt|brief)\b`, "gi");
const STATE_MACHINE = /\bstate[\s-]+machine\b/gi;
const STATE_MACHINE_OR_RULE = new RegExp(String.raw`${STATE_MACHINE.source}|${RULE_BESIDE_FILE.source}`, "i");

/**
 * Other wordings of the rules RULE_BESIDE_FILE names, as in "item states" or "how approvals are counted". Words attached
 * to the file count as its own rule, so a rule from elsewhere in such a wording asks for cover only when it's here.
 */
const REWORDED_RULE = new RegExp([
  String.raw`\bitem(?:['’]?s)?\s+states\b(?!\s+(?:it|its|that|the|an?|what|why|how|which|whether)\b)|\b(?:list|table|set)\s+of\s+(?:\w+\s+)?states\b|\b(?:Eligible|Queued)\b`,
  String.raw`\bapprovals?\s+(?:\w+\s+){0,2}count(?:s|ed|ing)?\b|\bfloors?\b|\bproof\s+(?:of|for)\s+(?:the\s+)?red\b`,
  String.raw`\block\w*\s+(?:\w+\s+){0,2}scenarios?\b|\bscenarios?\s+(?:\w+\s+){0,2}lock\w*|\bformat\s+(?:of|for)\s+(?:\w+\s+){0,2}policy\b`,
].join("|"), "i");
/** What parts one run of words from the next: a joiner, a file, a stop, a colon, a dash or a bracket. */
const RUN_END = new RegExp(String.raw`(${JOINER}|<file>|[.:()–—]|\s-\s)`, "i");
/** A colon or a dash, which ties the words on one side of it to those on the other. */
const TIE = /^(?:[:–—]|\s-\s)$/;
/** Text that ends with a file and any words attached to it, so a bracket after it is attached too. */
const ENDS_ATTACHED = new RegExp(String.raw`<file>(?:(?!${JOINER}|<file>|[.:()–—]|\s-\s)[^])*$`, "i");

/**
 * Each run of words in `text`, with `own` true when it is attached to a file, so it says which of that file's rules is
 * meant: right after it or before it, or tied to it by a colon or a dash. A rule given after a colon or a dash may hold
 * an "and", "or" or comma of its own, as in "<file>: every finding names a file, a line and its cost", so those don't
 * end it. Anywhere else a joiner does.
 */
function wordRuns(text: string): { words: string; own: boolean }[] {
  const parts = text.split(RUN_END);
  const out: { words: string; own: boolean }[] = [];
  let attached = false;
  let tied = false;
  for (let i = 0; i < parts.length; i += 2) {
    const end = parts[i + 1] ?? "";
    const beforeFile = end === "<file>" || (TIE.test(end) && !parts[i + 2]?.trim() && parts[i + 3] === "<file>");
    out.push({ words: parts[i], own: attached || beforeFile });
    if (end === "<file>") [attached, tied] = [true, false];
    else if (TIE.test(end)) tied = attached;
    else if (!tied || !/^(?:and|or|,)$/i.test(end)) attached = tied = false;
  }
  return out;
}

/** True when `words` only name or describe a policy file, so they can't name a rule. */
function onlyDescribes(words: string): boolean {
  return (words.replace(PATH_REST, " ").replace(/['’]s?(?![\w])/g, " ").match(/[\p{L}\p{N}]+/gu) ?? []).every((w) => DESCRIBING.has(w.toLowerCase()));
}

/**
 * What `paths`, an entry's text, names beside a policy file: the known rules in words, or "" when it names none, and in
 * `other` each run of words, up to a joiner, a stop or a file, that holds no known rule and isn't known to only describe
 * the file. So a wording this doesn't know asks for cover when a joiner parts it from the file. Words attached to the
 * file, as in "<file>: every finding names a file", "<file> (severity scale)" or "<file>'s checklist", say which of its
 * own rules is meant, so they aren't in `other` unless REWORDED_RULE knows them. Nor are words beside a section's number.
 */
function rulesBesideFile(paths: string): { known: string; other: string[] } {
  const files = paths.replace(POLICY_IN_TEXT, "<file>").replace(BARE_MD_IN_TEXT, "<file>").replace(/[`"*]/g, "").replace(/\\+[nrt]?(?!\w)/g, " ")
    // The file's folder goes first, or the "." and "/" in it would part the file from the words attached to it.
    .replace(FOLDER_AFTER_FILE, "<file>").replace(FOLDER_BEFORE_FILE, "")
    .replace(FOLDER_IN_TEXT, (_, ...names: (string | undefined)[]) => (names[0] ?? names[1] ?? names[2])!.replace(".", ""))
    // A bracket is read like words between commas, so "(leases)" asks for cover, unless it only describes the file before it.
    .replace(/\([^()]*\)/g, (b, at: number, all: string) => {
      if (b.includes("<file>") || BRACKET_OPENS_WITH_JOINER.test(b)) return ` ${b.slice(1, -1)} `;
      const before = all.slice(0, at);
      if ((STAGES_BRACKET.test(b) && FILE_BEFORE.test(before)) || (TOPIC_BRACKET.test(b) && LINE_BEFORE.test(before))) return " ";
      const own = ENDS_ATTACHED.test(before) && !REWORDED_RULE.test(b);
      return !RULE_BESIDE_FILE.test(b) && (own || onlyDescribes(b)) ? " " : ` , ${b.slice(1, -1)} , `;
    })
    .replace(/,(?:\s*,)+/g, ",");
  // Another file's path, such as `src/gate/lease.ts`, names no rule.
  const text = withoutPaths(files).replace(FILE_USE, "$1").replace(FILE_LABEL, "$1").replace(FILE_LINE, "<file>").replace(USE_BEFORE_FILE, " ").replace(FILE_SECTION, " ").replace(FILE_DESCRIPTION, " ");
  // The state machine is read first, or "the state" in it would read as a state.
  const known = [...text.matchAll(STATE_MACHINE), ...text.replace(STATE_MACHINE, " ; ").matchAll(new RegExp(RULE_BESIDE_FILE.source, "gi"))].map((m) => m[0]).join(" ; ");
  // A section list is marked before the split, since a joiner in it, as in "sections 5 and 6", parts no words.
  const other = wordRuns(text.replace(SPEC_IN_TEXT, " ").replace(SECTIONS, " § ").replace(new RegExp(WORDED_SECTION, "gi"), " § ")
    .replace(PATH_REST, " ").replace(OUTSIDE_WORDS, " ").replace(WHICH_RUBRIC, " "))
    .filter(({ words, own }) => !words.includes("§") && !STATE_MACHINE_OR_RULE.test(words) && !onlyDescribes(words) && (!own || REWORDED_RULE.test(words)))
    .map(({ words }) => words);
  return { known, other };
}

/**
 * The spec sections that hold each rule RULE_BESIDE_FILE names in words, as dor.md's rules line places them: the state
 * machine in §5, a state in §5 or in §6's engine mechanics, and every other rule, the policy file format too, in §6.
 */
const RULE_HOMES: [RegExp, string[]][] = [
  [/\bstate[\s-]+machine\b/i, ["§5"]],
  [/\bstates?\b(?![\s-]+machine\b)|\b(?:NotReady|InProgress|SignOff|NeedsInput|InReview|FeatureChangeRequest)\b/i, ["§5", "§6"]],
  [/\bstages?\b|\bleases?\b|\bscenario[\s-]+lock|\bred[\s-]+proof|\bapproval[\s-]+count|\bcount(?:s|ing)?\s+(?:of\s+)?approvals?\b|\bpath[\s-]+floors?\b|\bpolicy[\s-]+files?[\s-]+format\b/i, ["§6"]],
];

/** For each rule `joined` names in words, the spec sections that may hold it. "Section N" is held by §N, and §7 and §8 hold none of the factory's rules. */
function homesOf(joined: string): string[][] {
  const worded = [...joined.matchAll(new RegExp(WORDED_SECTION, "gi"))].flatMap((m) => (m[1] ?? m[2]).split(/\s*(?:,|\/|&|and|or)\s*/i));
  return [
    ...RULE_HOMES.filter(([words]) => words.test(joined)).map(([, homes]) => homes),
    ...worded.map((n) => `§${parseInt(n, 10)}`).filter(isFactoryRule).map((key) => [key]),
  ];
}

/** Words that place a rule in §6 though its wording is unknown, as in "how approvals are counted" or "the lock on scenarios". */
const ENGINE_WORDS = /\bapprov\w*|\bfloors?\b|\block\w*|\bproof\b|\bformat\b/i;
/** The spec sections of which one may hold a rule in a wording the engine doesn't know: §6 where a word places it there, or else §5 or §6, which hold every rule that isn't a policy file's. */
function otherHomes(words: string): string[] {
  return ENGINE_WORDS.test(words) ? ["§6"] : ["§5", "§6"];
}

/** The spec named by its file name, with whatever path or link is in front of it. */
const SPEC_IN_TEXT = new RegExp(String.raw`[\w./:-]*${SPEC_FILE.replaceAll(".", String.raw`\.`)}`, "gi");

/**
 * The words of `paths`, an entry's text, that say which of the spec's rules it means where it names the spec by its path:
 * those after the path, up to the next file, and those the entry opens with before it, as in "section 5 of <spec>".
 * Undefined when the entry doesn't name the spec by its path.
 */
function wordsOnSpec(paths: string): string | undefined {
  const [before, ...after] = paths.replace(POLICY_IN_TEXT, "<file>").replace(BARE_MD_IN_TEXT, "<file>").split(SPEC_IN_TEXT);
  if (after.length === 0) return undefined;
  return [before.includes("<file>") ? "" : before, ...after.map((t) => t.split("<file>")[0])].join(" ; ");
}

/**
 * A place one entry of the judge's `rules` list names, by its key, with what the entry's own `§N` match was. `homes` is
 * set for rules in words beside a policy file: for each rule, the spec sections of which one has to be covered.
 */
type EntryPlace = { key: string; match?: string; homes?: string[][] };

/**
 * PBI 687: every place one entry of the judge's `rules` list names, each its own rule: each spec section any "§" in it
 * names, as "§N", the path of each policy file in it, whatever words the judge puts around it, and each bare Markdown
 * file name, such as "dor.md". An entry with none of these is one place, its trimmed text, so a rule named only in
 * words, such as "the state machine" or "section 5", still needs cover. #857: unless what it names is a path no rule
 * change can name, such as `sop/default.yml`, with only filler around it. That gives none. Any other word beside the
 * path, as in "src/store/items.ts (item states)", may name a rule, so its entry still needs cover. So does the spec's
 * own path with no "§N": it names a rule change without saying which section.
 * #1581: a bare name takes the folder the entry names apart from it, as in "dor.md in policy/", so an entry for the
 * other folder's file doesn't cover it. A rule in words anywhere beside a file named without its folder, as in
 * "pr-review.md and the state machine" or "pr-review.md and item states", gives the entry's text too, or the file's cover would hide it. An entry for the spec section
 * that holds the rule covers it (`homes`). The spec's own path beside such a file, with no section by "§N" or in words,
 * gives the spec's path, which no entry covers, since the judge didn't say which section. A file named by its full path gives nothing more, as before #1581. Nor do
 * words attached to the file that say which of its rules is meant, as in "pr-review.md: every finding names a file", or
 * words that only describe the file or a line of it, as in "pr-review.md (the review stage's rubric)" or "dor.md's line
 * about the state machine", or a rule that a "§N" in the entry
 * holds, as in "§6 leases and dor.md", since the words say which of that section's rules it is.
 */
function entryPlaces(entry: string): EntryPlace[] {
  const out: EntryPlace[] = [];
  const add = (p: EntryPlace) => {
    if (!out.some((o) => o.key === p.key)) out.push(p);
  };
  for (const m of entry.matchAll(SECTIONS)) {
    for (const n of (m[1] ?? m[2]).split(/\s*(?:,|\/|&|and|or)\s*/i)) if (n) add({ key: `§${parseInt(n, 10)}`, match: m[0] });
  }
  const text = () => entry.trim().replace(/^`|`$/g, "");
  const sections = out.map((o) => o.key);
  const paths = entry.replace(PATH_BACKSLASH, "/").replace(JOINING_SLASH, " ");
  for (const m of paths.matchAll(POLICY_IN_TEXT)) add({ key: m[1] });
  const folders = [...new Set([...paths.matchAll(FOLDER_IN_TEXT)].map((m) => (m[1] ?? m[2] ?? m[3]).toLowerCase()))];
  const bare = [...new Set([...paths.matchAll(BARE_MD_IN_TEXT)].map((m) => m[1]))];
  // With several names, which of them a folder goes with can't be told, so the names stay bare.
  const placed = folders.length > 0 && bare.length === 1;
  for (const name of bare) {
    if (placed) for (const folder of folders) add({ key: `${folder}/${name}` });
    else if (!out.some((o) => o.key.endsWith(`/${name}`))) add({ key: name });
  }
  if (out.length === 0) {
    const words = withoutPaths(entry);
    if (words === entry || !onlyFiller(words)) add({ key: text() });
  } else {
    // The files the entry gives by their full path as written, so `policy\dor.md` and "dor.md in policy/" aren't among them.
    const full = new Set([...entry.replace(JOINING_SLASH, " ").matchAll(POLICY_IN_TEXT)].map((m) => m[1]));
    const bareFile = out.slice(sections.length).some((o) => !full.has(o.key));
    // A "§N" already says which section, so the words beside the spec's path aren't read for one.
    const onSpec = bareFile && sections.length === 0 ? wordsOnSpec(paths) : undefined;
    const beside = bareFile ? rulesBesideFile(paths) : { known: "", other: [] };
    const joined = [beside.known, onSpec ?? ""].join(" ; ");
    const homes = [...homesOf(joined), ...beside.other.map(otherHomes)].filter((h) => !h.some((key) => sections.includes(key)));
    if (homes.length > 0) add({ key: text(), homes });
    // "Section 7" gives no home but is still a section, so the spec's path asks for nothing more.
    else if (onSpec !== undefined && !new RegExp(WORDED_SECTION, "i").test(joined)) add({ key: SPEC_PATH });
  }
  return out;
}

/** The judge's `rules` list as places' keys: "§N" for each spec section an entry names, each policy file in it, and the text of one naming a rule only in words (PBI 687). */
export function judgedRules(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const r of raw) {
    if (typeof r !== "string" || !r.trim()) continue;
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
 * `homes` is set for rules in words beside a policy file named without its folder (#1581): for each such rule, the
 * spec sections that may hold it.
 */
export type JudgedRule = { key: string; name: string; rule: boolean; homes?: string[][] };

/** True when a section that covers the keys `covered` covers the judged rule: by its key, or for rules in words beside a file, by a spec section that holds each (#1581). */
export function coversRule(covered: Set<string>, r: JudgedRule): boolean {
  return covered.has(r.key) || (!!r.homes?.length && r.homes.every((homes) => homes.some((h) => covered.has(h))));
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
  if (!Array.isArray(raw)) return [];
  const out: JudgedRule[] = [];
  // A repeat is dropped, but one that needs cover makes the rule it repeats need cover too.
  const add = (j: JudgedRule) => {
    const had = out.find((o) => o.name === j.name);
    if (had) had.rule ||= j.rule;
    else out.push(j);
  };
  for (const r of raw) {
    if (typeof r !== "string" || !r.trim()) continue;
    const places = entryPlaces(r);
    const hidden = places.every((p) => !isFactoryRule(p.key)) && !outsideAlone(r);
    for (const p of places) {
      const rule = isFactoryRule(p.key) || hidden;
      // The text of an entry with `homes` may itself start with a "§N", as in "§6, pr-review.md and the state machine".
      if (p.homes || !p.key.startsWith("§")) {
        add({ key: p.key, name: p.key, rule, ...(p.homes && { homes: p.homes }) });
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

/**
 * #638: each entry's After as the item writes it, in the section's order, one per "###" heading as parseRuleChanges
 * reads them: its quote lines with only the "> " marker taken off, joined with line breaks and with blank lines at
 * either end dropped, and its heading's text without code marks. The After is null where parseRuleChanges' is.
 */
export function ruleChangeAfters(body: string): { heading: string; after: string | null }[] {
  return ruleEntries(body).map((e) => {
    const lines = e.after ?? [];
    let start = 0;
    let end = lines.length;
    while (start < end && !lines[start]!.trim()) start++;
    while (end > start && !lines[end - 1]!.trim()) end--;
    const text = lines.slice(start, end).map((l) => l.replace(/\s+$/, "")).join("\n");
    return { heading: e.heading, after: text.trim() ? text : null };
  });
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
    const h = /^###\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      const name = h[1].replace(/`/g, "").trim();
      const spec = /^spec\s+§\s*(\d+)/i.exec(name);
      // A policy heading names its file by its first word, so a description may follow it, as one may follow "Spec §N".
      const path = name.split(/\s+/)[0].replace(/[,:;.]+$/, "");
      cur = { heading: name, place: spec ? { kind: "spec", section: `§${Number(spec[1])}` } : { kind: "policy", path }, before: null, after: null };
      part = null;
      continue;
    }
    if (!cur) continue;
    const label = /^\s*\*\*(Before|After):?\*\*:?\s*(.*)$/i.exec(line);
    if (label) {
      part = label[1].toLowerCase() as "before" | "after";
      cur[part] = [];
      const inline = /^>\s?(.*)$/.exec(label[2]);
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

/** HTML read as prose: a block tag parts words, an inline one doesn't, entities are decoded and whitespace runs are one space. */
function htmlText(html: string): string {
  const t = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (_t, name: string) => (BLOCK.test(name) ? " " : ""));
  return squash(decode(t));
}

/** Text as it's compared: straight quotes, no Markdown emphasis or code marks, one space between words. */
function comparable(s: string): string {
  return squash(s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\*\*|__|`/g, ""));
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

/** PBI 752: each numbered section of the spec's HTML, in order, its text read as ruleText reads it. */
export function specSections(html: string): SpecSection[] {
  const out: SpecSection[] = [];
  for (const part of html.split(/<section\b/i).slice(1)) {
    const h = /<h2\b[^>]*>\s*<span class="n">\s*(\d+)\s*<\/span>([\s\S]*?)<\/h2>/i.exec(part);
    if (!h) continue;
    const body = part.slice(h.index + h[0].length).split(/<\/section>/i)[0];
    out.push({ section: `§${Number(h[1])}`, title: comparable(htmlText(h[2])), text: comparable(htmlText(body)) });
  }
  return out;
}

const wordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** True when `quote` is in `text` as whole words: no letter or digit runs on past either end. */
function quotes(text: string, quote: string): boolean {
  if (!quote) return false;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
    const cut = (wordChar(quote[0]) && wordChar(text[i - 1])) || (wordChar(quote.at(-1)) && wordChar(text[i + quote.length]));
    if (!cut) return true;
  }
  return false;
}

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
