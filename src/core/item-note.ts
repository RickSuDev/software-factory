// #983: a note a stage's agent records on its item. The cell hands it to the cell API, which keeps it as an event, and
// the worker posts it as a comment on the item's issue.

/** A short text a stage's agent records on its item, with the stage and attempt it came from. */
export type ItemNote = { stageId: string; attempt: number; text: string };

/** The most characters a note may hold, so that its comment stays under GitHub's limit of 65,536. */
export const ITEM_NOTE_CHARS = 60_000;

/** The start of the hidden marker the factory finds its own comments by. */
const FACTORY_MARKER = /<!--\s*factory:/i;

/**
 * Why the factory won't post `text`, or null when it will. A note goes out as the factory's own comment, so one holding
 * the factory's marker could pass for another comment the factory has yet to post, and stop it.
 */
export function noteRefusal(text: string): string | null {
  if (text.trim() === "") return "text must hold more than blanks";
  if (text.length > ITEM_NOTE_CHARS) return `text is over ${ITEM_NOTE_CHARS} characters`;
  if (FACTORY_MARKER.test(text)) return "text may not hold the factory's own comment marker";
  return null;
}

/** The comment that posts `n`: where it came from, then its text as sent. */
export const itemNoteComment = (n: ItemNote): string => `Note from the \`${n.stageId}\` stage, attempt ${n.attempt}:\n\n${n.text}`;
