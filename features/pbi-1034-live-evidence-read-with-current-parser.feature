@pbi-1034
Feature: An Accepted item's live evidence is checked as the current parser reads its merged PR's body
  Item 960 holds a merged item in Accepted until the running factory shows the live evidence its PR body names. The
  factory reads that evidence from the PR body once, when CI passes on main, and keeps what it read. Each later check
  looks for what it kept. So when a parser fix lands, such as #1012's, items already waiting keep waiting for what the
  old parser read. #974 is one: its PR body's Live evidence section names `main()` in its prose before it quotes the
  worker's start-up line on a line of its own. The factory kept `main()` as the log line, the worker never prints it,
  and #974 waits in Accepted although its line is in the worker's output.
  With this item, each check reads the merged PR's body with the current parser and looks for what that parser reads.
  When that differs from what the factory kept, the check looks for the current reading. When it matches, the check
  and its outcome are as today. Reading #974's line out of its body takes #1012's parser, which reads a backtick span
  on a line of its own ahead of code the prose names.
  Unless a scenario says otherwise, the scenarios run against a fake control plane, repo, GitHub and running factory,
  and time passes on a fake clock. Each item's PR merged into main as commit "m3rge01", CI passed on main at that
  commit, and commit "n3wer01" is on main after it, so it contains the merge.

  Rule: When the evidence the factory kept differs from what the current parser reads, the check looks for the current reading

    @ac-1
    Scenario: The line the current parser reads, in the worker's output, moves the item to Done
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      And the factory kept the worker log line "outbox started" as item 482's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "outbox drained 0 rows"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"
      And item 482's issue has exactly one comment quoting live evidence
      And that comment quotes the line "outbox drained 0 rows"

    @ac-1
    Scenario: Only the line the factory kept, in the worker's output, leaves the item Accepted
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      And the factory kept the worker log line "outbox started" as item 482's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "outbox started"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

    @ac-1
    Scenario: Floor's entry for overdue evidence names the check for the line the current parser reads
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      And the factory kept the worker log line "outbox started" as item 482's live evidence when CI passed on main
      And the running factory began running commit "n3wer01" at "2026-12-18T09:00:00Z"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      And the worker's output since it started doesn't hold the line "outbox started"
      And the time is "2026-12-19T09:30:00Z"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And Floor's Waiting on you entry for item 482 names the check for the worker log line "outbox drained 0 rows"
      And Floor's Waiting on you entry for item 482 doesn't name "outbox started"

    @ac-1
    Scenario: The route the current parser reads, answering with what the PR says, moves the item to Done
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        `GET /api/floor` answers with a body that holds `liveEvidence`.
        """
      And the factory kept the worker log line "GET /api/floor" as item 482's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the worker's output since it started doesn't hold the line "GET /api/floor"
      And the running factory's "/api/floor" answers with a body holding "liveEvidence"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"
      And item 482's issue has exactly one comment quoting live evidence
      And that comment quotes the answer from "/api/floor", holding "liveEvidence"

    @ac-1
    Scenario: A body the current parser reads no evidence from moves the item to Done, as CI passed on main
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        None. The change touches no file the running factory runs.
        """
      And the factory kept the worker log line ".factory/pr-review.md" as item 482's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the worker's output since it started doesn't hold the line ".factory/pr-review.md"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"
      And Floor doesn't list item 482 under Waiting on you

  Rule: #974, waiting on the code its prose names, moves to Done once the worker's output holds its start-up line

    @ac-2
    Scenario: #974's start-up line in the worker's output moves it to Done
      Given item 974 is Accepted and its merged PR's body is:
        """
        ## Problem

        When CI failed on a stage's commit, the cell asked GitHub to re-run the failed checks and then waited for the re-run inside the claim.

        ## Live evidence

        A re-run is rare, so the worker prints this line once when `main()` starts, and its presence in the worker's startup log shows the running factory has this change:

        `worker: a stage that re-runs failed CI checks ends its claim through ci_pending, and its next claim reads the re-run (#974)`

        When an actual re-run is still running, the item's event log gets a `ci_pending` transition whose payload holds `rerun.checks`. The stopped attempt's message starts with `The factory re-ran "<check>" on <sha> once, and the re-run is still running`.

        Refs #974

        Reviewed against the factory's default `pr-review.md`.

        Self-review took 1 round.

        PR review took 2 rounds.

        ## Definition of Done

        - [x] Every existing test still passes.
        """
      And the factory kept the worker log line "main()" as item 974's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "worker: a stage that re-runs failed CI checks ends its claim through ci_pending, and its next claim reads the re-run (#974)"
      And the worker's output since it started doesn't hold the line "main()"
      When the factory checks item 974's live evidence
      Then the factory holds item 974 in state "Done"
      And item 974's issue has exactly one comment quoting live evidence
      And that comment quotes the line "worker: a stage that re-runs failed CI checks ends its claim through ci_pending, and its next claim reads the re-run (#974)"

    @ac-2
    Scenario: #974, overdue on the code its prose names, leaves Waiting on you once its start-up line is found
      Given item 974 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        A re-run is rare, so the worker prints this line once when `main()` starts, and its presence in the worker's startup log shows the running factory has this change:

        `worker: a stage that re-runs failed CI checks ends its claim through ci_pending, and its next claim reads the re-run (#974)`

        When an actual re-run is still running, the item's event log gets a `ci_pending` transition whose payload holds `rerun.checks`. The stopped attempt's message starts with `The factory re-ran "<check>" on <sha> once, and the re-run is still running`.

        Refs #974

        Reviewed against the factory's default `pr-review.md`.
        """
      And the factory kept the worker log line "main()" as item 974's live evidence when CI passed on main
      And the running factory began running commit "n3wer01" at "2026-12-18T09:00:00Z"
      And the worker's output since it started holds the line "worker: a stage that re-runs failed CI checks ends its claim through ci_pending, and its next claim reads the re-run (#974)"
      And the worker's output since it started doesn't hold the line "main()"
      And the time is "2026-12-19T09:30:00Z"
      When the factory checks item 974's live evidence
      Then the factory holds item 974 in state "Done"
      And Floor doesn't list item 974 under Waiting on you

  Rule: When the evidence the factory kept matches what the current parser reads, the check and its outcome are as today

    @ac-3 @regression
    Scenario: The kept line in the worker's output moves the item to Done with one comment quoting it
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      And the factory kept the worker log line "outbox drained 0 rows" as item 482's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "outbox drained 0 rows" at "2026-12-19T10:15:00Z"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"
      And item 482's issue has exactly one comment quoting live evidence
      And that comment quotes the line "outbox drained 0 rows"
      And that comment gives the time "2026-12-19T10:15:00Z"
      And that comment names the commit "n3wer01"

    @ac-3 @regression
    Scenario: A worker output without the kept line leaves the item Accepted
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      And the factory kept the worker log line "outbox drained 0 rows" as item 482's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

    @ac-3 @regression
    Scenario: The kept line, while the factory runs a commit older than the merge, leaves the item Accepted
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      And the factory kept the worker log line "outbox drained 0 rows" as item 482's live evidence when CI passed on main
      And the running factory runs commit "0ld0001"
      And the worker's output since it started holds the line "outbox drained 0 rows"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

    @ac-3 @regression
    Scenario: After 24 hours without the kept line, Floor's Waiting on you entry names its check and the commit
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      And the factory kept the worker log line "outbox drained 0 rows" as item 482's live evidence when CI passed on main
      And the running factory began running commit "n3wer01" at "2026-12-18T09:00:00Z"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      And the time is "2026-12-19T09:30:00Z"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And Floor's Waiting on you entry for item 482 names the check for the worker log line "outbox drained 0 rows"
      And it says the factory found no such line in the worker's output
      And it names the commit "n3wer01"

    @ac-3 @regression
    Scenario: The kept route answering with what the PR says moves the item to Done
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        `GET /api/floor` answers with a body that holds `liveEvidence`.
        """
      And the factory kept the route "/api/floor", holding "liveEvidence", as item 482's live evidence when CI passed on main
      And the running factory runs commit "n3wer01"
      And the running factory's "/api/floor" answers with a body holding "liveEvidence"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"
      And item 482's issue has exactly one comment quoting live evidence
      And that comment quotes the answer from "/api/floor", holding "liveEvidence"
