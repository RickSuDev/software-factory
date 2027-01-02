// #538: a body that only says a spec section or plan task stays as it is, such as "Spec §5 and §6 are unchanged", names
// nothing it implements. This gives the parts of a line that don't say so, for authoring.ts to look for a name in.
//
// A mention goes only when the section or task is itself what stays as it is: the subject, as in "§5 is unchanged", or the
// object, as in "changes no §6 rule". So "Enforces spec §6's rule that a run never changes a locked file" keeps §6. Words this
// can't place keep the mention too, since the readiness judge still reads the item.
//
// The patterns read text a model wrote from untrusted text, so each takes a time in line with the line's length.

const UNCHANGED = String.raw`(?:unchanged|untouched|unaffected|unmodified|unaltered|(?:out of|not in) scope)`;
const SAME = String.raw`(?:${UNCHANGED}|the same|alone|intact|as (?:is|it is|they are|it stands|they stand|before))`;
const CHANGE = String.raw`(?:chang|touch|alter|modif|affect|amend|edit)(?:e|es|ed|s|y|ies|ied|ing|ying)?`;
const NO = String.raw`(?:\S+n't|not|no|never|none|nothing|neither|nor|without|cannot)`;
const ADVERB = String.raw`(?:all|both|also|still|itself|themselves|otherwise|therefore|thus|then|ever|directly|actually|be|been|being|get)`;

/** What may follow words that say something stays as it is. "§6's rules never change a file" and "§6 is unchanged when a push fails" say something else. */
const END = String.raw`(?= [.,;:!?]|$| (?:here|at all|either|too|now|by|in|with|for|from|and|or)(?: |$))`;

/** What says that the section or task right before it stays as it is. "Must not change" asks for something, so it isn't here. */
const AFTER_SUBJECT = new RegExp([
  String.raw`^(?:${ADVERB} )*(?:(?:is|are|stays?|remains?|will (?:be|stay|remain)) (?:${ADVERB} )*)?${SAME}${END}`,
  String.raw`^(?:${ADVERB} )*(?:(?:is|are|do|does|did|will|can) )?(?:(?!should|must)\S+n't|not|never|cannot) (?:${ADVERB} )*(?:${CHANGE}|in scope)${END}`,
  String.raw`^(?:(?:has|have|needs?|gets?|sees?) )?no changes?${END}`,
].join("|"));

/**
 * Those of them with no verb of their own. After other words they may tell how the work is done, as in "implements §6 as it
 * stands", so they speak of the section only where it opens its clause, as in "§5 and §6: unchanged".
 */
const BARE = new RegExp(String.raw`^(?:${ADVERB} )*(?:${SAME}|(?:not|never) (?:${ADVERB} )*(?:${CHANGE}|in scope)|no changes?)${END}`);

/** The same after a subject with a "no" in it, as in "no §5 rule changes" or "nothing in §6 is touched". */
const AFTER_NO_SUBJECT = new RegExp(String.raw`^(?:(?:is|are|will|gets?) )?(?:${ADVERB} )*${CHANGE}${END}`);

/** What says that the section or task right after it stays as it is, as in "without changing §5", "changes no §6 rule" or "not §5". */
const BEFORE_OBJECT = new RegExp([
  String.raw`^${NO} (?:(?:an?|any|be|to|have|has|needs?|requires?|makes?|further|other|ever|also|itself|going|directly|actually) ){0,3}${CHANGE} (?:[:] )?`,
  String.raw`^${CHANGE} (?=(?:no|nothing|none|neither) )`,
  String.raw`^(?:not|nor) (?!(?:in|of|to|from) )`,
  String.raw`^(?:${UNCHANGED}|the same) : `,
].join("|"));

/** The same at the start of a clause only, since elsewhere "none of §6" and "doesn't implement §6" may tell of the gap to fill. */
const BEFORE_OBJECT_AT_START = /^(?:none (?=(?:in|of) )|(?:it|this|this item|the item) (?:doesn't|does not|won't|will not) implement )/;

const LEAVES = /^(?:leav(?:e|es|ing)|keep(?:s|ing)?) /;
const LEFT = new RegExp(String.raw`^${SAME}${END}`);

/** Before a mention, these make what follows a condition or a thing to check, as in "Checks that §6 is unchanged". */
const CONDITION = /^(?:when|whenever|if|whether|unless|until|where|once|sure|(?:enforc|ensur|guarante|prov|check|verif|test|confirm|assert)(?:e|es|s|y|ies|ing|ying|eeing|ees?)?)$/;

/** The words a section or task is spoken of with, as in "the state machine in §5 and any other §6 mechanic". Any other word ends the mention. */
const SPOKEN_WITH = new RegExp(String.raw`^(?:an?|the|any|other|all|both|each|every|own|its|existing|current|no|nothing|none|neither|nor|and|or|in|of|to|from|part|anything|spec|specification|design|plan|phase|sections?|tasks?|factory|rules?|mechanics?|engine|states?|machine|stages?|table|rows?|text|words|wording|behaviou?rs?|steps?|leases?|scenario|locks?|red|proof|approval|counting|path|floors?|policy|files?)(?:'s)?$`);

/** Words before a subject that leave it the clause's first, so that all it lists is what stays as it is. */
const OPENS = /^(?:that|so|note|means|then|this)$/;
/** Words that leave it so only when what's before them does: "Only §6 is unchanged", but not "implements only §6". */
const OPENS_TOO = /^(?:also|here|(?!(?:re|mis)?apply$|comply$|supply$|rely$)\S+ly)$/;

/** Words that, right after a break, still speak of what's before it: "§5 and §6: unchanged", "§5, which doesn't change". */
const STILL = String.raw`(?!\s*(?:unchanged|untouched|unaffected|unmodified|unaltered|out\s+of\s+scope|no\s+changes?\b|not\s|neither\s|(?:which|that)\s+(?:is|are|stays?|remains?|does|do|has|have)(?:n['’]t)?\b))`;

/** Where one clause ends and the next begins. A comma, "and" or "or" inside a list of sections is no such place. */
const BREAKS = new RegExp([
  String.raw`[.!?;](?=\s)`,
  // A label such as "Unchanged:" or "Implements:" speaks of what follows it.
  String.raw`(?<!(?:changed|touched|affected|modified|altered|scope|changes?|changes? to|implements?|implemented|implementing)):(?=\s)${STILL}`,
  String.raw`\s[–—-](?=\s)${STILL}`, String.raw`—${STILL}`,
  // A comma, but not one between two sections, nor one in a list of a word or two each, as in "no stage, state or §6 rule",
  // nor one before "any", which goes on with what a "no" denies: "doesn't change §5, any other §6 mechanic".
  String.raw`(?<!§\s?\d[\w.]{0,6}),(?=\s)(?!\s+(?:or|nor|any)\s)(?!\s+[^\s§,]+(?:\s+[^\s§,]+)?(?:,|\s+(?:or|and|nor)\s))${STILL}`,
  String.raw`(?<=§\s?\d[\w.]{0,6}),(?=\s)(?!\s+any\s)(?!\s+(?:(?:and|or|nor)\s+)?(?:the\s+)?(?:spec\s+)?(?:§|sections?\s|\d))${STILL}`,
  String.raw`(?<!\S)(?:but|while|whereas|so|because|since|though|although|except|says?|asks?|requires?|other\s+than)(?!\S)`,
  String.raw`(?<!\S)and(?=\s+(?:leav|keep|chang|touch|does|doesn|it\s|this\s|no\s|not\s|nothing|none|neither))`,
].join("|"), "gi");

/** Quoted words, which are a name or someone else's, so "unchanged" in them excludes nothing. */
const QUOTED = /"([^"]*)"|“([^“”]*)”|`([^`]*)`/g;

const MAY_EXCLUDE = new RegExp(String.raw`\b(?:${UNCHANGED.replaceAll(" ", String.raw`\s+`)}|no|not|never|none|nothing|neither|nor|without|cannot|same|alone|intact|as\s+(?:is|it|they|before))\b|n['’]t\b`, "i");

/** True when `line` may say that something stays as it is, so its clauses need reading one by one. */
const mayExclude = (line: string) => MAY_EXCLUDE.test(line);

/** What stands in brackets and speaks of what's before them, as in "§6 (unchanged)" or "§6 (it doesn't change)". The pronoun is captured. */
const OF_BEFORE = /^\s*((?:it|this|they|both|these|which)\s+)?(?:unchanged|untouched|unaffected|unmodified|unaltered|out\s+of\s+scope|not|no\s+changes?|is|are|isn|aren|does|do|doesn|don|stays?|remains?)\b/i;

/** `inner` as a clause of its own, or joined with "which" to what's before the brackets when it speaks of that. An aside goes. */
function bracketed(inner: string): string {
  if (/§|\bsections?\b|\btasks?\b/i.test(inner)) return `; ${inner} ; `;
  if (!mayExclude(inner)) return "";
  const of = OF_BEFORE.exec(inner);
  return of ? ` which ${inner.slice(of[1]?.length ?? 0)}` : `; ${inner} ; `;
}

/** A word as the patterns read it: in lower case with no marks around it. */
const plainWord = (raw: string) => raw.toLowerCase().replaceAll("’", "'").replace(/^[("'“‘`[]/, "").replace(/[.,;:!?)"”`\]]{1,3}$/, "");

/** How many words the patterns see from a word on, which is more than the longest of them takes. */
const WINDOW = 14;

/** `clause` with a ";" for each mention of a section or task it says stays as it is. */
function withoutExcluded(clause: string): string {
  const raw = clause.split(/\s+/).filter(Boolean);
  const words = raw.map(plainWord);
  // A number, a "§" and a quoted name are the section or task itself. "#426" is an issue.
  const spoken = words.map((w, i) => SPOKEN_WITH.test(w) || w.startsWith("§") || (/\d/.test(w) && !w.startsWith("#")) || /^["“'‘`]/.test(raw[i]));
  const condition = words.findIndex((w) => CONDITION.test(w));
  const upTo = condition < 0 ? raw.length : condition;
  // The words from `i` on, each sign that ends one as a word of its own.
  const from = (i: number) => {
    const seen = raw.slice(i, i + WINDOW).map((r, k) => `${words[i + k]}${/[.,;:!?]$/.test(r) ? ` ${r.at(-1)}` : ""}`).join(" ");
    return i + WINDOW < raw.length ? `${seen} …` : seen;
  };
  const gone = new Set<number>();
  const drop = (start: number, end: number) => {
    for (let i = start; i < end; i++) gone.add(i);
  };
  const isBreak = (i: number) => words[i] === "and" || raw[i].endsWith(",");
  /** True when the run from `i` on is the first thing its clause speaks of. */
  const opens = (i: number) => {
    while (i > 0 && OPENS_TOO.test(words[i - 1])) i--;
    return i === 0 || OPENS.test(words[i - 1]);
  };
  const count = (text: string) => text.split(" ").filter((w) => /[^.,;:!?]/.test(w)).length;

  let start = 0; // where the run of spoken words that ends before `i` begins
  let no = -1; // the first "no" in that run
  let left = false; // whether a "leaves" came before, as in "leaves the page and §6 unchanged"
  for (let i = 0; i < raw.length && i <= upTo; i++) {
    const text = from(i);
    // The subject: the run right before these words.
    const said = words[i] === "which" ? from(i + 1) : text;
    if (i > start) {
      if (no >= 0 && AFTER_NO_SUBJECT.test(said)) drop(no, i);
      else if (AFTER_SUBJECT.test(said)) {
        const opened = opens(start) || (start === 1 && words[0] === "with");
        // "Implements §6 as it stands", "implements §6, which doesn't change" and "implements §6 and is unchanged" still implement it.
        const loose = words[i] === "which" || words[i - 1] === "and" || BARE.test(said);
        const ofIt = !loose || opened || left;
        // "Implements §6 and §5 is unchanged": only what follows the last "and" is the subject.
        const plural = /^(?:both |all )?(?:are|aren't|do|don't|stay|remain)\b/.test(said);
        const whole = opened || (plural && words[start] === "and");
        let first = start;
        if (!whole) for (let k = start; k < i - 1; k++) if (isBreak(k)) first = k + 1;
        if (ofIt) drop(first, i);
      }
    }
    // The object: the run right after these words.
    const before = BEFORE_OBJECT.exec(text) ?? (i === 0 ? BEFORE_OBJECT_AT_START.exec(text) : null);
    const leaves = LEAVES.test(text);
    left ||= words[i].startsWith("leav");
    if (before || leaves) {
      const first = i + (before ? count(before[0]) : 1);
      let end = first;
      while (end < raw.length && spoken[end]) end++;
      if (leaves) {
        if (LEFT.test(from(end))) drop(first, end);
      } else if (end > first && !words[end - 1].endsWith("'s")) {
        // "doesn't change §5 and task 9 adds a row": what follows the last "and" goes with the words after it.
        let last = end;
        if (end < raw.length && !/[.,;:!?]$/.test(raw[end - 1])) for (let k = first; k < end; k++) if (words[k] === "and") last = k;
        drop(first, last);
      }
    }
    if (!spoken[i]) {
      start = i + 1;
      no = -1;
    } else if (no < 0 && /^(?:no|nothing|none|neither)$/.test(words[i])) no = i;
  }
  return raw.map((r, i) => (gone.has(i) ? ";" : r)).join(" ");
}

/** The parts of `line` that don't say a section or task stays as it is: the whole line when it says so nowhere. */
export function withoutExclusions(line: string): string[] {
  // A quoted name is one word, so the clauses are read around it.
  const said = line.replace(QUOTED, (quote) => (mayExclude(quote) ? `${quote[0]}Quoted${quote.at(-1)}` : quote.replace(/\s+/g, "_")));
  if (!mayExclude(said)) return [line];
  return said.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "").replace(/\(([^()]*)\)/g, (_, inner: string) => bracketed(inner)).split(BREAKS).map(withoutExcluded);
}
