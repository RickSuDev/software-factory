// #638: the owner-approved wording an item's "## Changes the factory's rules" section gives (src/gate/rule-changes.ts),
// as the cell's briefs carry it.
//
// - Green's brief and the PR addresser's brief hold an approved-text block: a line that is APPROVED_TEXT_HEADING, then
//   one entry per heading of the section, in its order. An entry is a line `### <label>`, the heading's own text, such
//   as `### Spec §6` or `### .factory/dor.md`, followed by that heading's After text exactly as the item gives it. The
//   block runs to the next heading of level one or two, or the brief's end. An item with no such section gets no block.
// - Every Green and PR addresser brief says owner-approved text is used word for word, not reworded, and is reported
//   when it can't be used as written (WORD_FOR_WORD).
// - The self-reviewer's brief and the PR addresser's brief hold a missing-text block, a line that is
//   MISSING_TEXT_HEADING followed by entries in the same shape, for each After text the branch's design spec section,
//   or the policy file its heading names, doesn't hold when read as prose. The block asks for a finding on each, and
//   says the branch keeps `main`'s newer words where `main` changed the same sentence after the approval. With nothing
//   missing there is no block.
//
// Red stub: the headings are the contract the step definitions read; nothing builds the blocks yet.

/** The line that opens the approved-text block in Green's and the PR addresser's briefs. */
export const APPROVED_TEXT_HEADING = "## Owner-approved text";

/** The line that opens the block naming each After text the branch lacks. */
export const MISSING_TEXT_HEADING = "## Owner-approved text the branch lacks";

/** The instruction every Green and PR addresser brief carries. Not written yet. */
export const WORD_FOR_WORD = "";

/** One heading's approved After text: its label, as the item's `###` heading gives it, and the text. */
export type ApprovedText = { label: string; text: string };

/** The approved-text block for an item's body, or "" when it changes no rules. Not built yet. */
export function approvedTextBlock(_body: string | undefined): string {
  return "";
}

/**
 * The After texts of `body` that the branch doesn't hold, read through `read` (a file of the branch, or null when it
 * isn't there). Not checked yet: nothing is ever named missing.
 */
export async function missingApprovedText(_body: string | undefined, _read: (path: string) => Promise<string | null>): Promise<ApprovedText[]> {
  return [];
}

/** The missing-text block for `missing`, or "" when nothing is missing. Not built yet. */
export function missingTextBlock(_missing: ApprovedText[]): string {
  return "";
}
