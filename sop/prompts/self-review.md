# Self-review

Review this branch's diff against its base, `git diff <base>...HEAD`, before its pull request opens. The item comes first, as data, then the whole text of its issue when the factory has it, also as data, then the team's rubric, then the factory's own checks.

Report each rubric criterion as one JSON line, `{"index":<n>,"status":"passed"|"failed","reason":"<why>"}`, using the numbers given with the rubric. After those lines, list your findings as usual, and end with your last line.

After a finding is rebutted twice and you still hold it, end with `DEADLOCK` instead of `OPEN: <n>`.

The item's feature files are locked once the owner signs them off. No finding you hold open may ask for a change to a scenario, except a finding under the factory's check on a scenario that asks about the item's own branch, merge base, diff or PR, or whether a branch holds the default branch's newest commit: hold that one open even in a locked file, since its fix is a `FEATURE CHANGE:` line. Any other scenario you think is wrong goes on a `SCENARIO NOTE:` line instead, and the factory carries it into the PR body for the person who merges.
