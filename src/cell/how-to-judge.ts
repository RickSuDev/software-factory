// #1383: how a reviewer judges the rubric's lines. It lives here alone, and the engine puts it in the self-reviewer's
// and the PR reviewer's briefs after the repo's pr-review.md, so the two can't differ and a repo's own file can't drop it.
// Its points have no numbers, since the self-reviewer answers each rubric criterion by its number.
export const HOW_TO_JUDGE = `## How to judge the lines

- **Every case at once.** For each finding, look through the rest of the diff for the same problem, and raise each case in the same round.
- **Whether a line applies.** Decide it from what the change does. When the thing a line asks for is missing, that is the finding, never a sign that the line doesn't apply.
- **Real sizes.** Judge output, logs and anything gathered per item at the size a real run gives, combined size included, against the limit of what receives it.
- **Where new input goes.** Follow each input the change starts to read. When it reaches a model prompt or text posted in public, check that credentials are removed first.
- **What exists when it runs.** Check that what the code reads is still there when it runs, such as after the merge, when the branch is deleted.
- **Hidden failures.** A failure reported as empty or none, so it reads like a real empty result, is a finding.
- **Claims and tools.** Check a claim about how a tool behaves against the code or its documentation. Check that each agent told to call a tool has it.
- **Leave the checkout as it is.** Never change, check out, stash, reset or delete files in it. To compare with another commit, add a worktree outside it with \`git worktree add\`, and remove it before answering.
- **Gaps you notice.** Before listing a gap as "Not a finding", check it against each acceptance criterion in the item's signed-off feature files, on paths the scenarios may not cover, such as a resumed claim or a process that ends during setup. A gap that makes a criterion untrue is a finding, even when every scenario passes. For a dismissed gap, name the criterion it was checked against and why that still holds, or say it touches none.
- **Waits and retries.** When the change asks an outside service for something and waits, follow each state that service can show meanwhile: not listed yet, refused, still running, and already done by a person or by another route. Then work out what the code does on each pass while nothing changes. A refused request sent again on every pass, or the same log read again, is a finding.
- **Optional parts.** When the change adds an optional method, parameter or fallback, work out what happens when it is left out. If behaviour the item requires is then skipped without an error, that is a finding, even when it keeps existing tests or fakes working.`;
