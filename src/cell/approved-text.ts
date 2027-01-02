// #638: the owner-approved wording an item's "## Changes the factory's rules" section gives (src/gate/rule-changes.ts),
// as the cell's briefs carry it.
//
// - Green's brief and the PR addresser's brief hold an approved-text block: a line that is APPROVED_TEXT_HEADING, then
//   one entry per heading of the section, in its order. An entry is a line `### <label>`, the heading's own text, such
//   as `### Spec §6` or `### .factory/dor.md`, followed by that heading's After text exactly as the item gives it, its
//   quote lines kept with only the `> ` marker taken off. The
//   block runs to the next heading of level one or two, or the brief's end. An item with no such section gets no block.
// - Every Green and PR addresser brief says owner-approved text is used word for word, not reworded, and is reported
//   when it can't be used as written (WORD_FOR_WORD), under WORD_FOR_WORD_HEADING, which also ends the blocks above it.
// - The self-reviewer's brief and the PR addresser's brief hold a missing-text block, a line that is
//   MISSING_TEXT_HEADING followed by entries in the same shape, for each After text the branch's design spec section,
//   or the policy file its heading names, doesn't hold when read as prose. The block asks for a finding on each (or,
//   for the addresser, a fix), and says the branch keeps `main`'s newer words where `main` changed the same sentence
//   after the approval, and adds what the After adds. #1713: it also quotes each sentence of those texts that `main` has
//   removed since, and says the branch leaves it out, so neither agent puts it back. With nothing missing there is no
//   block. The block only informs: self-review still passes or fails on the reviewer's own answer.
// - #1713: Green's brief and the PR addresser's brief hold a changed-text block, a line that is CHANGED_TEXT_HEADING, for
//   each approved sentence that has changed on `main` since (src/cell/changed-text.ts), right after the approved-text
//   block. It has one `### <label>` entry per heading with such a sentence, and a list item for each, which quotes the
//   approved wording beside `main`'s current wording, or says `main` removed it. With none changed there is no block.
import { isRulesFile, markdownSentences, parseRuleChanges, placeHolds, placeName, ruleChangeTexts, SPEC_PATH } from "../gate/rule-changes.ts";
import type { RulePlace } from "../store/rule-changes.ts";

/** The line that opens the approved-text block in Green's and the PR addresser's briefs. */
export const APPROVED_TEXT_HEADING = "## Owner-approved text";

/** The line that opens the block naming each After text the branch lacks. */
export const MISSING_TEXT_HEADING = "## Owner-approved text the branch lacks";

/** #1713: the line that opens the block naming each approved sentence that has changed on `main` since. */
export const CHANGED_TEXT_HEADING = "## Owner-approved text `main` has changed since";

/** The heading the word-for-word instruction sits under. */
export const WORD_FOR_WORD_HEADING = "## Using approved wording";

/** The instruction every Green and PR addresser brief carries. */
export const WORD_FOR_WORD =
  "Use owner-approved text, such as the After quotes of an item's `## Changes the factory's rules` section, word for word, never reworded, shortened, split or merged with your own words, and add no sentence of your own inside it. "
  + "If owner-approved text can't be used as written, as when it no longer fits the sentence around it, report it in your last message, naming the text and why, rather than writing your own version.";

/** The word-for-word section of a Green or PR addresser brief. */
export const wordForWordNote = (): string => `${WORD_FOR_WORD_HEADING}\n\n${WORD_FOR_WORD}`;

/** One heading's approved After text: its label, as the item's `###` heading gives it, and the text. */
export type ApprovedText = { label: string; text: string };

/** An entry of the rules section that gives an After: its label, its After and Before as written, and the change parseRuleChanges reads. */
export type ApprovedEntry = ApprovedText & { before: string | null; change: ReturnType<typeof parseRuleChanges>[number] };

/** Each entry of the body's rules section that gives an After, with its heading's label, in the section's order. */
export function approvedEntries(body: string | undefined): ApprovedEntry[] {
  if (!body) return [];
  // Both read one entry per `###` heading, in order, so they line up by index. The briefs carry the After as written,
  // its quote lines kept; the comparison, and the approval's hash, use parseRuleChanges' joined form.
  const written = ruleChangeTexts(body);
  const out: ApprovedEntry[] = [];
  parseRuleChanges(body).forEach((change, i) => {
    const w = written[i];
    if (change.after !== null && w?.heading && w.after !== null) out.push({ label: w.heading, text: w.after, before: w.before, change });
  });
  return out;
}

const entryLines = (texts: ApprovedText[]) => texts.map((t) => `### ${t.label}\n\n${t.text}`).join("\n\n");

/** The approved-text block for an item's body, or "" when it changes no rules. */
export function approvedTextBlock(body: string | undefined): string {
  const entries = approvedEntries(body);
  if (!entries.length) return "";
  return [
    APPROVED_TEXT_HEADING,
    "The owner approved the After text under each heading below, the wording that spec section or policy file holds once this item ships. Put each one in its place exactly as given.",
    entryLines(entries),
  ].join("\n\n");
}

/** #1713: an approved sentence `main` held earlier and no longer does, and what stands in its place there, or null when `main` removed it. */
export type ChangedSentence = { approved: string; current: string | null };

/** One heading's changed sentences. */
export type ChangedText = { label: string; place: RulePlace; sentences: ChangedSentence[] };

/** #1713: the block for the approved sentences that have changed on `main`, or "" when none has. */
export function changedTextBlock(changed: ChangedText[]): string {
  if (!changed.length) return "";
  const item = (s: ChangedSentence) => s.current === null
    ? `- \`main\` removed this approved sentence, with nothing in its place:\n\n  > ${s.approved}`
    : `- The approved text says:\n\n  > ${s.approved}\n\n  \`main\` now says:\n\n  > ${s.current}`;
  return [
    CHANGED_TEXT_HEADING,
    "`main` held each approved sentence below earlier and has reworded or removed it since. "
    + "These sentences are the one exception to using owner-approved text word for word. "
    + "Keep `main`'s newer words there, and add only what the After adds. "
    + "Don't put back a sentence `main` removed. Use the rest of the approved text word for word. "
    + "The quotes are read as prose, without markup, so take the markup from the file itself.",
    ...changed.map((c) => `### ${c.label}\n\n${c.sentences.map(item).join("\n\n")}`),
  ].join("\n\n");
}

/** #1713: the line an attempt's message gets when its brief reported changed sentences: the places that hold them. */
export function changedTextNote(changed: ChangedText[]): string {
  const places = [...new Set(changed.map((c) => placeName(c.place)))];
  return `Approved rule text has changed on \`main\` since, in ${places.join(" and ")}, so the brief told the agent to keep \`main\`'s newer words there.`;
}

/**
 * The After texts of `body` that the branch doesn't hold, read through `read` (a file of the branch, or null when it
 * isn't there). A heading naming no spec section or policy file of the factory is never read, nor named.
 */
export async function missingApprovedText(body: string | undefined, read: (path: string) => Promise<string | null>): Promise<ApprovedText[]> {
  const files = new Map<string, Promise<string | null>>();
  const file = (path: string) => {
    if (!files.has(path)) files.set(path, read(path).catch(() => null));
    return files.get(path)!;
  };
  const out: ApprovedText[] = [];
  for (const e of approvedEntries(body)) {
    const path = e.change.place.kind === "spec" ? SPEC_PATH : e.change.place.path;
    if (!isRulesFile(path)) continue;
    const source = await file(path);
    if (source === null || !placeHolds(source, e.change.place, e.text)) out.push({ label: e.label, text: e.text });
  }
  return out;
}

/**
 * The missing-text block for `missing`, or "" when nothing is missing: asking the reviewer for a finding, or the
 * addresser for a fix. #1713: the sentences of those texts that `changed` says `main` removed are its exception.
 */
export function missingTextBlock(missing: ApprovedText[], who: "reviewer" | "addresser" = "reviewer", changed: ChangedText[] = []): string {
  if (!missing.length) return "";
  const removed = [...new Set(missing.flatMap((m) => {
    const after = markdownSentences(m.text);
    return changed.filter((c) => c.label === m.label).flatMap((c) => c.sentences).filter((s) => s.current === null && after.includes(s.approved)).map((s) => s.approved);
  }))];
  const leaveOut = who === "reviewer"
    ? "Give no finding on a text that lacks only such a sentence, and give one if the branch puts such a sentence back."
    : "A text that lacks only such a sentence needs no change.";
  const ask = who === "reviewer"
    ? "Give a finding on each one, quoting its text, so the fix puts it in its place word for word."
    : "Change the branch so each one stands in its place word for word, whether or not a comment asks for it.";
  return [
    MISSING_TEXT_HEADING,
    `The owner approved the After text under each heading below, and the branch doesn't hold it where the heading points: the design spec's section, or the policy file the heading names, read as prose. ${ask}`,
    "Where `main` changed the same sentence after the approval, the branch keeps `main`'s newer words there and adds what the After adds.",
    ...(removed.length ? [
      `The other exception is a sentence \`main\` removed after the approval. The branch leaves each one below out, though the approved text holds it. ${leaveOut}`,
      removed.map((s) => `> ${s}`).join("\n\n"),
    ] : []),
    entryLines(missing),
  ].join("\n\n");
}

// #638: the worker prints this as it starts, the live evidence that the briefs carry the approved wording.
export const APPROVED_TEXT_LINE = "worker: Green's and the PR addresser's briefs carry each owner-approved After text word for word, and the self-reviewer's brief names each the branch lacks (#638)";
