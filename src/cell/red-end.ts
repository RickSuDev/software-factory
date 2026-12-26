// #820: Red passes only on the factory's own red verdict for every scenario it expects, read from the report the real
// run of bdd.run wrote during the attempt, and only when its agent's last message asks nothing. An agent whose last
// message says it couldn't read the run's results, or asks how to go on, moves the item to Needs input with its words,
// whatever the report holds. Each Red attempt keeps red evidence: the report path and each expected scenario's verdict.
import type { RedEvidence } from "./api-client.ts";
import type { Results } from "../bdd/messages.ts";

/** #820's live evidence, printed once as the worker starts: the change acts only when a Red attempt ends. */
export const RED_END_LINE = "worker: Red passes only on its own red verdict for every expected scenario from a report written during the attempt, and an agent that couldn't read the run's results or asks how to go on moves the item to Needs input (#820)";

// Code can hold a `?` that asks nothing, as a regex or a URL's query does, and so can a quoted scenario name, step or page
// text, so both are read as blank. A quote opens after a non-word character and closes before one, on the same line, so
// an apostrophe opens none.
// Each is blanked at its own length, so a match's index in the prose is its index in the message too.
const blank = (m: string) => " ".repeat(m.length);
const unquoted = (text: string) => text.replace(/```[\s\S]*?(```|$)/g, blank)
  .replace(/(?<!\w)"[^"\n]*"(?!\w)|“[^”\n]*”|«[^»\n]*»|(?<!\w)'(?=\S)[^\n]*?(?<=\S)'(?!\w)|‘[^\n]*?’(?!\w)/g, blank);
const prose = (text: string) => unquoted(text.replace(/```[\s\S]*?(```|$)/g, blank).replace(/`[^`\n]*`/g, blank));

// A request put as a plain sentence: "let me know how …", "tell me whether …". It must open a clause or follow "please"
// or "you to", so "the results tell me which scenarios fail" asks nothing. "Let me know if …" is mostly a polite close, so
// it counts only when it offers the owner a choice, as "if I should" or "if you want me to". An offer to "change anything"
// or "make any changes" names no choice, so it's a polite close too, unless an "or leave it …" gives one.
const EDIT = String.raw`(?:change|adjust|tweak|edit|alter|modify|revise|rework|redo|refine|update|fix|add|do|make|explain|clarify|go\s+over|look\s+at)`;
const ANYTHING = String.raw`(?:anything|something|any\s+of\s+(?:it|this|that|them)|(?:(?:any|some)\s+)?(?:(?:more|other|further|additional|small)\s+)*(?:changes?|adjustments?|tweaks?|edits?|updates?|fixes|modifications?|revisions?))`;
const OPEN_ENDED = String.raw`\s+${EDIT}(?:(?:\s+or\s+|,\s*(?:or\s+)?)${EDIT})*\s+${ANYTHING}\b(?![^.!?\n]*\bor\s+(?:to\s+)?(?:leave|keep|go\s+on|wait|stop|hand)\b)`;
const IF_CHOICE = String.raw`if\s+(?:(?:I|we)\s+should|you\s+(?:want|need|prefer)\s+(?:me|us)\s+to|you(?:['’]d|\s+would)\s+(?:(?:like|prefer|want)\s+(?:me|us)\s+to|(?:rather|prefer)\s+(?:I|we)))(?!${OPEN_ENDED})`;
const REQUEST = new RegExp(String.raw`(?:(?:^|[.!?:;,—–]\s|\n)[\s*_>\d.)-]*(?:(?:and|so|then|or|but|just)\s+)*|\b(?:please|you\s+to)\s+(?:just\s+)?)`
  + String.raw`(?:(?:let\s+(?:me|us)\s+know|tell\s+(?:me|us))\s+(?:how|whether|which|what|${IF_CHOICE}))\b|\bplease\s+(?:advise|(?:confirm|decide|choose|say)\s+(?:how|whether|which|what|${IF_CHOICE}))\b`, "i");
// A need the agent states for itself: "I need your decision on …", "I'd like to know whether …".
const NEEDS = String.raw`\b(?:I|we)(?:['’]ll)?\s+(?:(?:still|also|just|now|will|do)\s+)*(?:need|want)|\b(?:I|we)(?:['’]d|\s+would)\s+(?:(?:still|also|just)\s+)*(?:like|need)|\b(?:I|we)(?:['’](?:m|re)|\s+am|\s+are)\s+(?:(?:still|now)\s+)*(?:waiting\s+(?:for|on)|awaiting)`;
const NEED = new RegExp(String.raw`(?:${NEEDS})\s+(?:your\s+(?:[\w'’-]+\s+)?(?:decision|answer|go-ahead|approval|permission|input|guidance|call|choice)|to\s+know\s+(?:how|whether|which|what|if)|you\s+to\s+(?:decide|choose|pick|confirm|say))\b`, "i");

/** Whether a message asks something, on any line of it, outside code and quoted text: a `?` that ends a sentence, or a plain request such as "let me know how" or "I need your decision". */
export const asks = (text: string): boolean => {
  const said = prose(text);
  return /\?(?=[\s*_)"'»”’]|$)/.test(said) || REQUEST.test(said) || NEED.test(said);
};

const CANNOT = String.raw`(?:couldn['’]t|could not|can['’]t|cannot|can not|(?:(?:was|were|am|are|is|been)\s+)?(?:still\s+)?unable to|(?:(?:wasn|weren|haven|hadn|isn|aren)['’]t|(?:was|were|am|are|have|had)? ?not)\s+(?:been\s+)?(?:able|allowed|permitted) to|failed to)`;
const ADVERBS = String.raw`(?:(?:still|also|then|again|just|even|actually|really|yet)\s+)*`;
const NOUN = String.raw`(?:results?|output|report|logs?)\b`;
// The words between the verb and the noun. One such as "in" or "wrong" means something else went unseen: "I couldn't see
// a crash in the report" comes from an agent that read it.
const GAP = String.raw`(?:(?!(?:in|on|among|with|why|how|whether|if|where|any\s+(?:problem|issue|error)s?|anything\s+wrong|that\s+the|propert(?:y|ies))\b)[\w'’./-]+\s+){0,7}?`;
const READING = String.raw`(?:reading|seeing|opening|accessing|viewing|loading|getting at)`;
// A read the agent was refused, as "I was denied access to the run's results" or "I was blocked from reading the output".
const REFUSED = String.raw`(?:refused|denied|blocked|rejected|disallowed|forbidden)`;
const WAS_REFUSED = String.raw`(?:(?:have|has|had)\s+)?(?:was|were|am|are|been|got)\s+${ADVERBS}(?:refused|denied|(?:blocked|stopped|prevented|barred|kept)\s+from\s+${READING})`;
const NO_READ = String.raw`(?:${WAS_REFUSED}|${CANNOT}\s+${ADVERBS}(?:read|see|open|access|view|load|get at)|(?:(?:don|didn)['’]t|do not|did not) have (?:any )?access to|(?:have|had) no access to)\s+${GAP}${NOUN}`;
// The agent is the subject: "I" or "we", also as in "I ran them but couldn't read …", or left out at a sentence's start.
const AGENT_COULD_NOT = new RegExp(String.raw`(?:\b(?:I|we)(?:['’](?:m|ve|re|d))?\s+(?:[^.!?\n]*?\b(?:but|and|so|yet)\s+)?|(?:^|[.!?]\s|\n)[\s*_>-]*)${ADVERBS}${NO_READ}`, "gi");
// In the passive no agent is named, so the noun must be the run's: "the run's results", "the output of the run", or a bare
// "the results" or "the output file". A bare "the report" may be the product's own, as may one that explains a failure.
const RUN = String.raw`(?:run|tests?|bdd|bdd\.run|cucumber|scenarios?|suite|command)(?:['’]s?)?`;
const RUNS_NOUN = String.raw`(?:(?:the|its|their|my|this|that|these|those)\s+)?(?:(?:[\w'’./-]+\s+){0,3}?${RUN}\s+(?:[\w'’-]+\s+){0,2}?${NOUN}(?:\s+files?)?|${NOUN}(?:\s+files?)?\s+(?:of|from)\b(?:\s+(?:the|that|this|my)\s+(?:\w+\s+)?${RUN})?|results|output files?)`;
const CLAUSE = String.raw`(?:(?:^|[.!?]\s|\n)[\s*_>-]*|[,;—–]\s*|\b(?:but|and|so|though|although|however,?)\s+|\bI\s+${CANNOT}\b[^.!?\n]*(?:\b(?:because|since|as)\s+|:\s*))`;
const RUNS_RESULTS_UNREAD = new RegExp(String.raw`${CLAUSE}${RUNS_NOUN}\s+${ADVERBS}(?:${CANNOT}\s+${ADVERBS}be\s+(?:read|seen|opened|accessed|viewed|loaded)|(?:(?:is|are|was|were)\s+not|(?:is|are|was|were)n['’]t)\s+(?:readable|accessible))\b`, "gi");
// "The read of the output file was refused", "access to the run's results is blocked".
const READ_REFUSED = new RegExp(String.raw`${CLAUSE}(?:(?:the|my|a|any|each|every|that)\s+)?(?:[\w'’-]+\s+){0,2}?(?:reads?\s+of|access\s+to|${READING}(?:\s+of)?|(?:permission|attempts?|requests?)\s+to\s+(?:read|see|open|access|view|load))\s+${RUNS_NOUN}\s+(?:(?:has|have|had)\s+)?(?:was|were|is|are|been|got)\s+${ADVERBS}${REFUSED}\b`, "gi");
// The noun comes first: "the run wrote its output to a file I can't read", "the results are there, but I can't read them".
const NOUN_FIRST = new RegExp(String.raw`\b${NOUN}(?:(?:[^.!?\n]|[.!?](?=\S))*?\b(?:files?|paths?|place|directory|folder|location|one|results?|output|report|logs?))?\s+(?:(?:that|which)\s+)?(?:I|we)\s+${ADVERBS}${CANNOT}\s+${ADVERBS}(?:read|open|access|view|load)(?=\s*(?:[.,;:!?)—–]|$|\n)|\s+(?:so|but|and|because|since|as|from|here|again|either|yet)\b)`, "gi");
// A report or results page is the product's own.
const NOUN_THEN_THEM = new RegExp(String.raw`\b${NOUN}(?!\s+(?:page|screen|view|tab|table|list|panel)\b)(?:[^.!?\n]|[.!?](?=\S))*?\b(?:I|we)\s+${ADVERBS}${CANNOT}\s+${ADVERBS}(?:read|open|access|view|load)\s+(?:it|them)\b`, "gi");
// What refused the read is the subject: "the harness refused to let me read the run's output", "the sandbox blocked my
// read of the output file". "Me" or "my" makes the read the agent's; without one, the subject must be the agent's own
// surroundings, as "the Read tool was denied on the output file" or "the sandbox denied access to the run's results".
const REFUSES = String.raw`(?:refus(?:e[sd]?|ing)|den(?:y|ies|ied|ying)|(?:block|reject|prevent|disallow)(?:s|ed|ing)?|stop(?:s|ped|ping)?|bar(?:s|red|ring)?|ke(?:eps?|pt)|forb(?:ids?|ade)|(?:wo|would|did|does|do)(?:n['’]t|\s+not)\s+(?:let|allow|permit))`;
const A_READ = String.raw`(?:reads?\s+of|access(?:\s+to)?|${READING}(?:\s+of)?|(?:permission|attempts?|requests?|calls?)\s+to\s+(?:read|see|open|access|view|load))`;
const RUNS_OWN = String.raw`${NOUN}(?!\s+(?:page|screen|view|tab|table|list|panel)\b)`;
const SURROUNDINGS = String.raw`(?:tool|sandbox|harness|classifier|hook|permissions?|permission\s+(?:mode|check|system|rules?|settings?))`;
const READ_BLOCKED = new RegExp(String.raw`\b${REFUSES}\s+(?:to\s+(?:let|allow|permit)\s+)?(?:(?:me|us)\s+(?:(?:to|from)\s+)?(?:read|see|open|view|load|permission\s+to\s+(?:read|open|access|view)|${A_READ})|(?:my|our)\s+(?:[\w'’-]+\s+){0,2}?${A_READ})\s+${GAP}${RUNS_OWN}`
  + String.raw`|\b${SURROUNDINGS}\s+(?:(?:has|have|had)\s+)?${ADVERBS}${REFUSES}\s+(?:(?:the|a|any|every|each|all)\s+)?(?:[\w'’-]+\s+){0,2}?${A_READ}\s+${GAP}${RUNS_OWN}`
  + String.raw`|\b(?:tool|read|bash)(?:\s+(?:tool|call|command))?\s+(?:(?:has|have|had)\s+)?(?:was|were|is|are|been|got)\s+${ADVERBS}${REFUSED}\s+(?:(?:on|for|to|from|when|while)\s+)?(?:${A_READ}\s+)?${GAP}${RUNS_OWN}`, "gi");
// An agent that can't say how the scenarios ended hasn't read the results, however it puts what stopped it.
const CANT_CONFIRM = new RegExp(String.raw`\b(?:I|we)\s+${ADVERBS}(?:(?:${CANNOT}|have\s+no\s+way\s+(?:to|of))\s+${ADVERBS}(?:confirm|tell|say|know|verify|check|see|be\s+sure)(?:ing)?|(?:don['’]t|do\s+not)\s+${ADVERBS}know)\s+`
  + String.raw`(?:(?!(?:why|and|so|but|until|because|since|as|when|unless|without|in|on)\b)[\w'’-]+\s+){0,5}?(?:scenarios?|tests|they|all\s+three)\s+(?:(?!(?:why|and|so|but|until|because|since|as|when)\b)[\w'’-]+\s+){0,3}?(?:fail(?:s|ed|ing)?|red|pass(?:es|ed)?|ended|went)\b`, "gi");
// A pass it can't confirm is a true caveat, not an unread result, when it's one for Green to bring about, as "until Green
// builds the service", or one of scenarios or tests that Red never runs, as "other items' scenarios" or "the full suite's
// tests". "The other two scenarios" are the item's own, and so may "the other scenarios" be when it can't confirm they fail.
const NOT_THE_AGENTS = String.raw`(?![^.!?,;\n]*\b(?:(?:I|we)(?:['’]\w+)?\s+(?:can|could|get|have|read|see|open|run|re-?run|am|are|know)|me|us|you)\b)`;
const BY_GREEN = String.raw`(?:until|till|once|before|after|when)\s+${NOT_THE_AGENTS}(?:(?:the\s+)?Green\b|(?![^.!?,;\n]*\b(?:results?|outputs?|reports?|logs?|files?|runs?|reads?|access|permissions?)\b)[^.!?,;\n]*?\b(?:Green|implement\w*|built|builds?|exists?|lands?|ships?|shipped|written|added|in\s+place)\b)`;
const PASS_THEN_GREEN = new RegExp(String.raw`^,?\s+(?:(?!(?:n?or|and|but|so|fail\w*|red)\b)[\w'’-]+\s+){0,4}?${BY_GREEN}`, "i");
const GREEN_THEN_PASS = new RegExp(String.raw`\b${BY_GREEN}[^.!?,;\n]*,\s*$`, "i");
const NOT_RUN_BY_RED = /\b(?:(?:an)?other\s+(?:items?|features?|files?|suites?)|(?:full|whole|entire)\s+(?:test\s+)?suite)(?![\w-])/i;
const THE_OTHERS = /\b(?:other\s+(?!(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b)|rest\s+of\s+)/i;
// The sentence goes on to the scenarios' failure, which it can't confirm either: "…, or whether mine fail".
const NOR_THE_RED = /^[^.!?\n]*\b(?:n?or|and)\s+(?:that|whether|if)\b[^.!?\n]*\b(?:fail(?:s|ed|ing)?|red)\b/i;
const isCaveat = (match: string, before: string, after: string): boolean => {
  if (NOR_THE_RED.test(after)) return false;
  if (NOT_RUN_BY_RED.test(match)) return true;
  if (!/\bpass(?:es|ed)?$/i.test(match)) return false;
  // "The other tests pass or fail" is about tests Red doesn't run, but "the other scenarios pass or fail" may be its own.
  if (THE_OTHERS.test(match) && (/\btests\b/i.test(match) || !/^\s+or\s+(?:fail|(?:are\s+)?red)/i.test(after))) return true;
  return PASS_THEN_GREEN.test(after) || GREEN_THEN_PASS.test(before);
};
/** The text with each such caveat blanked at its own length. */
const withoutCaveats = (text: string): string =>
  text.replace(CANT_CONFIRM, (m: string, at: number) => isCaveat(m, text.slice(0, at), text.slice(at + m.length)) ? blank(m) : m);
const UNREAD = [AGENT_COULD_NOT, RUNS_RESULTS_UNREAD, READ_REFUSED, NOUN_FIRST, NOUN_THEN_THEM, READ_BLOCKED, CANT_CONFIRM];

// How an agent says it got round the unread result. Either it read the results another way, "so I read
// reports/cucumber.ndjson instead", or says what they show, "reports/cucumber.ndjson shows all three red", or it ran them
// again and then says how the scenarios ended.
const RESULTS = String.raw`(?:${GAP}(?:[\w./-]*\.ndjson\b|${NOUN})|it\b|them\b)`;
const THEN = String.raw`(?:(?:then|instead|later|finally|eventually|also|just|now|have|have\s+now|have\s+since)\s+)*`;
const RERAN = String.raw`(?:re-?ran|retried|(?:ran|tried)\b[^.!?\n]*?\b(?:again|instead|once\s+more|a\s+second\s+time)|(?:redirected|piped|wrote|saved|copied|printed)\b)`;
const READ_SINCE = new RegExp(String.raw`(?<!\b(?:once|until|till|if|unless|before)\s+)\b(?:I|we)(?:['’]ve)?\s+${THEN}(?:${RERAN}(?:[^.!?\n]|[.!?](?=\S))*?\b(?:and|then)\s+${THEN})?(?:(?:read|re-?read|opened|viewed|loaded|parsed)|(?:managed|was\s+able|were\s+able)\s+to\s+(?:read|open|view|load)|can\s+now\s+(?:read|open|view))\s+${RESULTS}`, "i");
// A read still to come, or a red the agent only supposes, shows nothing: "once the report shows them red", "I think the report shows …".
const SHOWN = new RegExp(String.raw`(?<!\b(?:once|until|till|if|unless|whether|before|no|expect|assume|presumably|probably|likely|believe|think|hope|guess)\b[^.!?;\n]*)(?:\.ndjson|\b${NOUN})(?:\s+files?)?\s+${ADVERBS}(?:shows?|showed|has|had|holds?|held|says?|said|records?|recorded|lists?|listed|gives?|gave|confirms?|confirmed)\b(?:(?!\b(?:no|not|nothing|none|neither|whether|if)\b)(?:[^.!?\n]|[.!?](?=\S)))*?\b(?:red|fail(?:s|ed|ing|ures?)?)\b`, "i");
const RAN_AGAIN = new RegExp(String.raw`\b(?:I|we)(?:['’]ve)?\s+${THEN}${RERAN}`, "i");
const ENDED_RED = /\b(?:scenarios?|they|all|both|each|every\s+one)\b[^.!?\n]*?\b(?:fail(?:s|ed)?|(?:is|are|was|were|came\s+(?:back|out))\s+(?:all\s+)?red)\b/i;
// What leaves the results unread after all: another try that went no better.
const STILL_UNREAD = new RegExp(String.raw`\b(?:I|we|but|yet)\s+${ADVERBS}${CANNOT}\s+${ADVERBS}(?:(?:read|open|access|view|load|see)\s+${RESULTS}|(?:confirm|tell|say|know|verify|check|be\s+sure)\b)`
  + String.raw`|\b(?:it|that|this|read|run|try|attempt|access|which)\s+(?:was|is|got)\s+${ADVERBS}${REFUSED}\b|\b${REFUSES}\s+(?:(?:to\s+let\s+)?(?:me|us|my|our)\b|the\s+read\b|(?:it|that|this)\s+(?:again|too|as\s+well)\b)`, "i");
// A red the agent only expects. It counts against a run it says it ran again, never against results it says it read.
const SUPPOSED = /\b(?:should|would|expect|assume|presumably|probably|likely|believe|think)\b/i;

/** Whether what a message says after an unread result shows its agent read the results another way or on a later try. */
const readSince = (after: string): boolean =>
  !STILL_UNREAD.test(after) && (READ_SINCE.test(after) || SHOWN.test(after) || (RAN_AGAIN.test(after) && ENDED_RED.test(after) && !SUPPOSED.test(after)));

/**
 * Whether a message says its agent couldn't read, or was refused, the run's results, its output or its report, or can't
 * say how the scenarios ended, and not
 * that the product couldn't read one, nor that the agent went on to read them another way or on a later try, nor that it
 * can't confirm a pass Red never looks for.
 */
export const couldNotRead = (text: string): boolean => {
  const said = withoutCaveats(prose(text));
  const ends = UNREAD.flatMap((re) => [...said.matchAll(re)].map((m) => m.index + m[0].length));
  // A path the agent read instead is often in backticks, so what follows keeps its inline code's words.
  return ends.length > 0 && !readSince(withoutCaveats(unquoted(text).replaceAll("`", " ")).slice(Math.max(...ends)));
};

/**
 * The Needs input question for how Red's agent ended, or null when its last message neither says it couldn't read the
 * run's results nor asks anything. The question gives the agent's words whole.
 */
export function redEndQuestion(lastMessage: string): string | null {
  const text = lastMessage.trim();
  const unread = couldNotRead(text);
  if (!unread && !asks(text)) return null;
  const why = unread ? "its agent said it couldn't read the run's results" : "its agent asked how to go on";
  return `Red didn't pass: ${why}, so the factory needs your answer before Red runs again. The agent's last message:\n\n${text}`;
}

/**
 * The red evidence a Red attempt keeps from the real run's report, `results` its classified scenarios, or null when the
 * run wrote none. Each name in `expected` gets one verdict: `not run` when the report holds fewer of the item's scenarios
 * by that name than Red expects, or one in `unfinished`, the pickle ids a run cut short never finished. Otherwise its
 * worst: green, then crash, then red.
 */
export function redEvidence(report: string, results: Results | null, tag: string, expected: string[], finished?: Iterable<string>): RedEvidence {
  const done = finished ? new Set(finished) : null;
  const mine = results ? [...results].filter(([id, r]) => r.tags.includes(tag) && (!done || done.has(id))).map(([, r]) => r) : [];
  const want = new Map<string, number>();
  for (const name of expected) want.set(name, (want.get(name) ?? 0) + 1);
  const scenarios = [...want].map(([name, n]) => {
    const ran = mine.filter((r) => r.name === name);
    const verdict: RedEvidence["scenarios"][number]["verdict"] = ran.length < n ? "not run"
      : ran.some((r) => r.verdict === "green") ? "green" : ran.some((r) => r.verdict === "crash") ? "crash" : "red";
    return { name, verdict };
  });
  return { report, scenarios };
}
