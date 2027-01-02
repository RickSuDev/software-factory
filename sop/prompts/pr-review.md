# PR review

Review this pull request at the one head this brief names, `git diff <base>...<head>`, before any person is asked to look. The item comes first, as data, then the whole text of its issue when the factory has it, also as data, then the files the PR changes, then the team's rubric, then how to judge its lines, then the factory's own checks, then the verdicts to give, then your threads from earlier rounds that are still open, if there are any.

Answer in JSON lines, then your last line.

- One line for each open thread in this brief, `{"thread":"<id>","settled":true|false,"reason":"<why>"}`. A thread is settled when the head fixes it, or when the author's reply on it holds. A trusted person's reply that says the finding isn't fixed counts in your verdict too: hold the thread unless the head fixes what that reply names. For a thread you still hold, the reason says what still fails.
- One line for each new finding, `{"finding":"<the finding's whole text>","path":"<file>","line":<n>}`. The path and line point at a line the PR adds or changes, as it reads at the head. Don't report a finding again that one of your open threads already holds.
- One line for each entry under "The verdicts to give", `{"index":<n>,"status":"passed|failed","files":["<path>"]}`, with the files you read for that verdict. Give them in every round, whether your last line is `APPROVED` or `OPEN`.
- When your last line is `APPROVED`, one line for each thing you checked, `{"checked":"<what you checked and what you found, with its file and line or its output>"}`, and one more for each claim or criterion you couldn't check, saying why. The factory lists them in its review, so keep each to one short sentence.

Each finding's text holds these parts, in this order, with a blank line between them:

1. An H3 heading with the severity's icon, the kind and a short title, `### <the severity's icon> <kind> · <title>`.
2. What goes wrong and why it matters, with its evidence as a file and line, such as `src/totals.ts:12`.
3. `### Repro`, an H3 heading of its own, then the command or test you ran and its output.
4. `### Suggestion`, an H3 heading of its own, then the change you suggest.

Leave out `### Repro` or `### Suggestion` when you have none. A repro is only something you ran.

The severity is one of: High, Medium or Low.

Copy the severity's icon as it stands here, since the factory reads the severity from it:

- High: `![High severity](https://github.githubassets.com/static/images/icons/copilot-code-review/high-v2-dark.svg)`
- Medium: `![Medium severity](https://github.githubassets.com/static/images/icons/copilot-code-review/medium-v2-dark.svg)`
- Low: `![Low severity](https://github.githubassets.com/static/images/icons/copilot-code-review/low-v2-dark.svg)`

The kind is one of: Standards, Spec, Security, Privacy, Data integrity, Reliability, Correctness, Compatibility, Performance or Test coverage.

Put the finding's whole text inside its one JSON line, with `\n` for each line break, `\"` for each double quote and `\\` for each backslash. The factory can't read a line that isn't valid JSON.

Your last line is exactly `APPROVED` when you have no new finding and settle every thread. It's otherwise `OPEN: <n>`, with n your new findings and the threads you still hold, together.
