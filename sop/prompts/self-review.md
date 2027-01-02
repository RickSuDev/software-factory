# Self-review

Review this branch's diff against its base, `git diff <base>...HEAD`, before its pull request opens. The item comes first, as data, then the whole text of its issue when the factory has it, also as data, then the team's rubric, then how to judge its lines, then the factory's own checks.

Report each rubric criterion as one JSON line, `{"index":<n>,"status":"passed"|"failed","reason":"<why>"}`, using the numbers given with the rubric. After those lines, list your findings as usual, and end with your last line.

After a finding is rebutted twice and you still hold it, end with `DEADLOCK` instead of `OPEN: <n>`.

List each state move, event kind and attempt message the diff adds. Then find every place in the repo that reads each such state move, event kind or attempt message the diff adds, whether or not the diff changes that place. Examples of such readers are the board mirror for a state move and Floor's last agent message for an attempt message. Report a finding for each reader that doesn't handle the new one as the acceptance criteria and the spec ask, and point it at the reader's own line.

Compare what the code does with what the docs to compare say. The docs to compare are the spec sections, plan tasks and other docs that the change touches or the item names. The brief lists them under "The docs to compare", as far as the factory could find them. Compare a doc the item names whether or not the diff edits it. Report a finding for every place where the code and those docs differ:

- A file, input, config key or source the code reads and the docs to compare don't list is a finding, such as `AGENTS.md` when the code reads rules from both `CLAUDE.md` and `AGENTS.md` and the docs name only `CLAUDE.md`.
- A behaviour the docs to compare describe and the code doesn't have is a finding.

Point each such finding at the doc's own line, or at the code's line when no doc mentions it, and say what each of the two says.

The item's feature files are locked once the owner signs them off. No finding you hold open may ask for a change to a scenario, except a finding under the factory's check on a scenario that asks about the item's own branch, merge base, diff or PR, or whether a branch holds the default branch's newest commit: hold that one open even in a locked file, since its fix is a `FEATURE CHANGE:` line. Any other scenario you think is wrong goes on a `SCENARIO NOTE:` line instead, and the factory carries it into the PR body for the person who merges.
