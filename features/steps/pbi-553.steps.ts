// Step definitions for features/pbi-553-address-prompt-reminds-of-doc-updates.feature.
//
// Every scenario runs the engine through #18's harness, from #152's run that resumes at address, with #128's fake repo
// host, scripted PR reviewer and PR addresser, #194's PR 57 and #258's person's threads. The scenarios of a later
// attempt (@ac-2) also run on #980's fakes: its Definition of Done, its fake judge, which fails line 3 at each attempt,
// and its PR addresser's commits. This file only records each brief the PR addresser gets, with the address attempt it
// ran in, and reads the reminder out of it.
//
// What the Thens read:
// - The brief in an attempt is the prompt of the PR addresser's first run in that attempt.
// - The brief's own words are what's left without its fenced blocks, which hold the item and the review comments, and
//   without the findings listed under "Your last attempt failed".
// - The reminder is each paragraph or list item of those words, with the lines indented under it, that names the
//   Definition of Done and the docs, or the spec, and tells of an update. The Thens hold it to what it says, not to
//   exact wording, but all of it has to stand in such a paragraph or list item.
import { BeforeStep, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { Ctx as CellCtx } from "./pbi-18.steps.ts";
import { ctx as pr128, ordinal } from "./pbi-128.steps.ts";

const ADDRESSER = "factory-pr-addresser";
const CARRIED = /^#+ Your last attempt failed\s*$/;

type Brief = { attempt: number; prompt: string };
type World = { pbi18?: CellCtx; pbi553?: Brief[] };

/** Records the PR addresser's briefs, in front of every fake the scenario's other steps put on the run. */
BeforeStep({ tags: "@pbi-553" }, function ({ pickleStep }) {
  const w = this as World;
  const run = w.pbi18;
  if (pickleStep.text !== "the cell runs" || !run || w.pbi553) return;
  const briefs: Brief[] = (w.pbi553 = []);
  pr128(this);
  const prev = run.agent;
  run.agent = async (a, base) => {
    if (a.agent === ADDRESSER && !a.resume) {
      const started = run.calls.filter((x) => x.route === "/stage" && x.body.stageId === "address" && x.body.status === "started").at(-1);
      briefs.push({ attempt: Number(started?.body.attempt ?? 0), prompt: a.prompt });
    }
    return prev ? prev(a, base) : base(a);
  };
});

function briefIn(world: object, which: string): string {
  const { pbi18: run, pbi553: briefs } = world as World;
  assert.ok(run && briefs, "the cell never ran");
  assert.equal(run.error, null, `the cell failed: ${run.error instanceof Error ? run.error.stack : String(run.error)}`);
  const b = briefs.find((x) => x.attempt === ordinal(which));
  assert.ok(b, `the PR addresser didn't run in address's ${which} attempt: it ran in attempts ${briefs.map((x) => x.attempt).join(", ") || "none"}`);
  return b.prompt;
}

/** The paragraphs and list items of the brief's own words, each on one line. */
function ownBlocks(brief: string): string[] {
  const blocks: string[] = [];
  let fence: string | null = null;
  let carried = false;
  let open = false;
  for (const line of brief.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      continue;
    }
    if (mark) { fence = mark; open = false; continue; }
    if (!line.trim()) { open = false; continue; }
    if (/^#+ /.test(line)) { carried = CARRIED.test(line); open = false; continue; }
    const item = /^(?:[-*+]|\d+[.)]) /.test(line);
    // The carried findings are the list under their heading. The first paragraph after that list is the brief's own.
    if (carried && (item || open || /^\s/.test(line))) { open = true; continue; }
    carried = false;
    if (blocks.length && !item && (open || /^\s/.test(line))) blocks[blocks.length - 1] += ` ${line.trim()}`;
    else blocks.push(line.trim());
    open = true;
  }
  return blocks.map((b) => b.replace(/\s+/g, " "));
}

const isReminder = (b: string) =>
  /\bDefinition of Done\b/.test(b) && /\b(?:docs?|documentation|spec)\b/i.test(b) && /\bupdat(?:e|es|ed|ing)\b/i.test(b);

function reminderIn(world: object, which: string): string {
  const brief = briefIn(world, which);
  const found = ownBlocks(brief).filter(isReminder);
  assert.ok(found.length > 0, `the PR addresser's brief in address's ${which} attempt holds no reminder of the doc updates the Definition of Done requires:\n${brief}`);
  return found.join("\n");
}

/** What each step says the reminder tells the agent, and what its words must hold for that. */
const TOLD: Record<string, RegExp[]> = {
  "tells the PR addresser to make every doc update the Definition of Done requires before it finishes": [
    /\b(?:every|each|all|any)\b/i, /\b(?:docs?|documentation)\b/i, /\bDefinition of Done (?:also )?(?:requires|needs|asks for|calls for)\b/,
    /\bbefore (?:finishing|ending|stopping|you (?:finish|end|stop)|you're (?:finished|done)|you are (?:finished|done))\b/i,
  ],
  "names both the spec and the plan as docs to update": [/\bspec\b/i, /\bplan\b/i],
  "tells the PR addresser to update them in the same attempt as the code fix": [/\b(?:same|this) attempt\b/i, /\b(?:code|fix|fixes)\b/i],
  "tells the PR addresser to update the parts of the spec and the plan that cover the behaviour it changed": [
    /\bspec\b/i, /\bplan\b/i, /\b(?:parts?|sections?|passages?)\b/i, /\b(?:cover|covers|covering|describe|describes|describing)\b/i,
    /\bbehaviou?r\b/i, /\bchang(?:e|es|ed)\b/i,
  ],
};

/** Words that would make the updates optional. */
const EXCUSED = /\b(?:needn't|need not|no need to|don't have to|do not have to|don't need to|optional(?:ly)?)\b/i;

for (const [what, needs] of Object.entries(TOLD)) {
  Then(new RegExp(`^the reminder in address's (\\w+) attempt ${what}$`), function (which: string) {
    const reminder = reminderIn(this, which);
    const lacks = needs.filter((n) => !n.test(reminder));
    assert.deepEqual(lacks.map(String), [], `the reminder in address's ${which} attempt isn't one that ${what}:\n${reminder}`);
    assert.doesNotMatch(reminder, EXCUSED, `the reminder in address's ${which} attempt lets the PR addresser skip the updates`);
  });
}

Then(/^the reminder in address's (\w+) attempt has the same words as in address's first attempt$/, function (which: string) {
  assert.equal(reminderIn(this, which), reminderIn(this, "first"), `the reminder in address's ${which} attempt has other words than in its first`);
});
