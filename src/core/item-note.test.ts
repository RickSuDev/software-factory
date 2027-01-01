import assert from "node:assert/strict";
import { test } from "node:test";
import { ITEM_NOTE_CHARS, itemNoteComment, noteRefusal } from "./item-note.ts";

test("an item note's comment names its stage and attempt, then gives the text as sent", () => {
  assert.equal(itemNoteComment({ stageId: "pr-review", attempt: 2, text: "One.\n\n- two" }), "Note from the `pr-review` stage, attempt 2:\n\nOne.\n\n- two");
});

test("a note that is blank, too long or holds the factory's marker is refused, and any other is taken", () => {
  assert.equal(noteRefusal("a".repeat(ITEM_NOTE_CHARS)), null);
  assert.equal(noteRefusal("<!-- a plain comment --> The export drops the last row."), null);
  assert.match(noteRefusal(" \n")!, /blanks/);
  assert.match(noteRefusal("a".repeat(ITEM_NOTE_CHARS + 1))!, /over 60000 characters/);
  assert.match(noteRefusal("x <!-- factory:pr:https://github.com/o/r/pull/1 -->")!, /marker/);
  assert.match(noteRefusal("x <!-- factory-flaky-run: https://github.com/o/r/actions/runs/1 -->")!, /marker/);
  assert.match(noteRefusal("x <!-- factory-retro r#0 -->")!, /marker/);
});

test("a note's length is measured as posted, with each bare name in a code span", () => {
  const tagged = "@ac-1 passed\n".repeat(4_600);
  assert.ok(tagged.length < ITEM_NOTE_CHARS);
  assert.match(noteRefusal(tagged)!, /over 60000 characters/);
  assert.equal(noteRefusal("@ac-1 passed\n".repeat(3_900)), null);
});
