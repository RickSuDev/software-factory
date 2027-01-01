// #983: a note a stage's agent records on its item. The cell hands it to the cell API, which keeps it as an event, and
// the worker posts it as a comment on the item's issue.

import { safeMentions } from "./mentions.ts";

/** A short text a stage's agent records on its item, with the stage and attempt it came from. */
export type ItemNote = { stageId: string; attempt: number; text: string };

/** The most characters a note may hold, so that its comment stays under GitHub's limit of 65,536. */
export const ITEM_NOTE_CHARS = 60_000;

/** The most notes one attempt may send, so a looping agent can't flood the issue or use up the App's GitHub budget. */
export const ITEM_NOTES_PER_ATTEMPT = 10;

/** The start of each hidden marker the factory finds its own comments by: `factory:`, `factory-flaky-run:`, `factory-retro`. */
const FACTORY_MARKER = /<!--\s*factory\b/i;

/**
 * Why the factory won't post `text`, or null when it will. A note goes out as the factory's own comment, so one holding
 * a factory marker could pass for another comment the factory has yet to post, and stop it. Its length is measured as
 * posted, since the GitHub adapter puts each bare `@name` in a code span.
 */
export function noteRefusal(text: string): string | null {
  if (text.trim() === "") return "text must hold more than blanks";
  if (text.length > ITEM_NOTE_CHARS || safeMentions(text).length > ITEM_NOTE_CHARS) return `text is over ${ITEM_NOTE_CHARS} characters, counting the code marks the factory puts around each @name`;
  if (FACTORY_MARKER.test(text)) return "text may not hold the factory's own comment marker";
  return null;
}

/** The comment that posts `n`: where it came from, then its text as sent. */
export const itemNoteComment = (n: ItemNote): string => `Note from the \`${n.stageId}\` stage, attempt ${n.attempt}:\n\n${n.text}`;
