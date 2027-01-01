// #538: a body that only says a spec section or plan task stays as it is, such as "Spec §5 and §6 are unchanged", names
// nothing it implements. This gives the parts of a line that don't say so, for authoring.ts to look for a name in.
//
// The patterns read text a model wrote from untrusted text, so each takes a time in line with the line's length.

/** A section or task, as the words beside a "no" give it. */
const REF = String.raw`(?:§|(?:sections?|tasks?)\b)`;

/** Says that something stays as it is, with no "no" or "not". */
const UNCHANGED = /\b(?:unchanged|untouched|unaffected|unmodified|unaltered|out\s+of\s+scope)\b|\b(?:stays?|remains?|is|are)\s+(?:the\s+same|as\s+(?:is|it|they)\b)|\b(?:leav(?:es?|ing)|keep(?:s|ing)?)(?:\s+\S+){1,8}?\s+(?:alone|intact|the\s+same|as\s+(?:is|it|they))\b/i;

const NEGATION = /\b(?:no|not|never|none|nothing|neither|nor|without|cannot)\b|n['’]t\b/i;

const CHANGE = /\b(?:chang|touch|alter|modif|affect|amend|edit)(?:e|es|ed|s|y|ies|ied|ing|ying)?\b/i;

/** A change right before the "no", as in "touches nothing in §6". */
const CHANGE_LAST = /\b(?:chang|touch|alter|modif|affect|amend|edit)(?:e|es|ed|s|y|ies|ied|ing|ying)?\s+$/i;

/** A "no" with the section or task a few words after it, as in "no §5 rule" or "nothing in the spec's §6". */
const NO_REF = new RegExp(String.raw`^\S+\s+(?:[^\s§]+\s+){0,4}?[^\s§]{0,20}${REF}`, "i");

/** What a clause that does name something to build says before the part that excludes, as in "Implements §6 with no change to §5". */
const BUILDS = /\b(?:implement|chang|add|extend|updat|cover|build|deliver|follow)(?:e|es|ed|s|ing)?\b/i;

/** The start of a clause's words that say a section or task stays as it is, or -1 when it says no such thing. */
function exclusionAt(clause: string): number {
  const plain = clause.search(UNCHANGED);
  const no = clause.search(NEGATION);
  if (no < 0) return plain;
  const after = clause.slice(no);
  const excludes = CHANGE.test(after) || NO_REF.test(after) || CHANGE_LAST.test(clause.slice(Math.max(0, no - 20), no));
  if (!excludes) return plain;
  return plain < 0 ? no : Math.min(plain, no);
}

/** Words that, right after a break, still speak of what's before it: "§5 and §6: unchanged", "§5, which doesn't change". */
const STILL = String.raw`(?!\s*(?:unchanged|untouched|unaffected|unmodified|unaltered|out\s+of\s+scope|no\s+changes?\b|not\s|neither\s|(?:which|that)\s+(?:is|are|stays?|remains?|does|do|has|have)(?:n['’]t)?\b))`;

/** Where one clause ends and the next begins. A comma, "and" or "or" inside a list of sections is no such place. */
const BREAKS = new RegExp([
  String.raw`[.!?;](?=\s)`,
  // A label such as "Unchanged:" speaks of what follows it.
  String.raw`(?<!(?:changed|touched|affected|modified|altered|scope|changes?|changes? to)):(?=\s)${STILL}`,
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

/** True when `line` may say that something stays as it is, so its clauses need reading one by one. */
const mayExclude = (line: string) => UNCHANGED.test(line) || NEGATION.test(line);

/** The parts of `line` that don't say a section or task stays as it is: the whole line when it says so nowhere. */
export function withoutExclusions(line: string): string[] {
  const said = line.replace(QUOTED, (quote) => (mayExclude(quote) ? `${quote[0]}Quoted${quote.at(-1)}` : quote));
  if (!mayExclude(said)) return [line];
  // What stands in brackets is a clause of its own when it names a section. Otherwise it's an aside, which goes unless it excludes.
  const flat = said.replace(/\(([^()]*)\)/g, (_, inner: string) => (/§|\bsections?\b|\btasks?\b/i.test(inner) ? `; ${inner} ; ` : mayExclude(inner) ? inner : ""));
  return flat.split(BREAKS).flatMap((clause) => {
    const at = exclusionAt(clause);
    if (at < 0) return [clause];
    const before = clause.slice(0, at);
    if (!BUILDS.test(before)) return [];
    // "Implements §6 and §5 is unchanged": what follows the last "and" is what stays as it is.
    const and = before.lastIndexOf(" and ");
    return [and < 0 ? before : before.slice(0, and)];
  });
}
