@pbi-1012
Feature: Live evidence is what the PR's Live evidence section quotes, not code its prose names or the factory's trailer
  Item 960 made an item whose PR body names live evidence wait in Accepted until the running factory shows it. The
  factory reads that evidence from the PR body's "Live evidence" section: a route written `GET /route` followed by what
  its answer holds, or else the first text in backticks as the log line the worker prints.
  Two kinds of PR body make the factory wait for a log line no worker prints, so an item that is finished ends up
  under Waiting on you. First, the factory opens each PR with the cell's summary and adds its own trailer straight
  after: "Refs #N" and "Reviewed against" the review policy, which names `.factory/pr-review.md` or the factory's
  default `pr-review.md` in backticks. When "Live evidence" is the summary's last section, the trailer reads as part of
  it. A section that names nothing, such as one saying the change touches no file the factory runs, is read as naming
  the policy file as its log line. Second, a section that names code in its prose, such as a function, before it
  quotes the log line on a line of its own is read as naming that code as its log line.
  With this item, the factory's trailer is never read as live evidence. A backtick span on a line of its own is the
  log line, ahead of code the prose names. A section whose only backtick span is a log line inside a sentence, and a
  section naming a route and what its answer holds, are read as they are today.
  Unless a scenario says otherwise, the scenarios run against a fake control plane, repo, GitHub and running factory.
  Item 482's PR merged into main as commit "m3rge01", and commit "n3wer01" is on main after it, so it contains the merge.

  Rule: A Live evidence section that names nothing, followed by the factory's trailer, names no live evidence

    @ac-1
    Scenario: The repo's review policy named in the trailer isn't read as the log line
      Given a merged PR whose body is:
        """
        ## Problem

        Item 482 asked for it.

        ## Live evidence

        None. The change touches no file the running factory runs.

        Refs #482

        Reviewed against [`.factory/pr-review.md`](https://github.com/acme/widgets/blob/c0nf1g0/.factory/pr-review.md).

        ## Definition of Done

        The factory checked these lines at d0d0001.

        - [x] Every existing test still passes.
        """
      When the factory reads its live evidence
      Then it finds no live evidence

    @ac-1
    Scenario: The factory's default review policy named in the trailer isn't read as the log line
      Given a merged PR whose body is:
        """
        ## Problem

        Item 482 asked for it.

        ## Live evidence

        None. The change touches no file the running factory runs.

        Refs #482

        Reviewed against the factory's default `pr-review.md`.

        ## Shadow risk tier

        **Low**. Recorded only, so a person still approves this PR.
        """
      When the factory reads its live evidence
      Then it finds no live evidence

    @ac-1
    Scenario: The trailer isn't read as live evidence when it ends the PR body
      Given a merged PR whose body is:
        """
        ## Live evidence

        None. The change touches no file the running factory runs.

        Refs #482

        Reviewed against the factory's default `pr-review.md`.
        """
      When the factory reads its live evidence
      Then it finds no live evidence

    @ac-1
    Scenario: An item whose Live evidence section names nothing before the trailer moves to Done when CI passes on main
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Problem

        Item 482 asked for it.

        ## Live evidence

        None. The change touches no file the running factory runs.

        Refs #482

        Reviewed against [`.factory/pr-review.md`](https://github.com/acme/widgets/blob/c0nf1g0/.factory/pr-review.md).

        ## Definition of Done

        The factory checked these lines at d0d0001.

        - [x] Every existing test still passes.
        """
      And the running factory runs commit "n3wer01"
      And the worker's output since it started doesn't hold the line ".factory/pr-review.md"
      When CI passes on main at commit "m3rge01"
      Then the factory holds item 482 in state "Done"
      And Floor doesn't list item 482 under Waiting on you

  Rule: A backtick span on a line of its own is the log line, ahead of code the section's prose names

    @ac-2
    Scenario: The log line quoted on its own line is read, not the function the prose names
      Given a merged PR whose body is:
        """
        ## Live evidence

        The `checkLiveEvidence` pass now logs how many items it checked. The worker prints:

        `live evidence: checked 3 items`
        """
      When the factory reads its live evidence
      Then the log line it waits for is "live evidence: checked 3 items"

    @ac-2
    Scenario: The log line quoted on its own line is read when the prose names several pieces of code
      Given a merged PR whose body is:
        """
        ## Live evidence

        `parseLiveEvidence` now skips the trailer, and `checkLiveEvidence` logs each pass. Once the worker runs this
        change it prints, after its first pass:

        `live evidence: checked 3 items`

        Refs #482

        Reviewed against the factory's default `pr-review.md`.
        """
      When the factory reads its live evidence
      Then the log line it waits for is "live evidence: checked 3 items"

    @ac-2
    Scenario: The worker printing the quoted line moves the item to Done
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        The `checkLiveEvidence` pass now logs how many items it checked. The worker prints:

        `live evidence: checked 3 items`
        """
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "live evidence: checked 3 items"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"

    @ac-2
    Scenario: The worker printing only the code the prose names leaves the item Accepted
      Given item 482 is Accepted and its merged PR's body is:
        """
        ## Live evidence

        The `checkLiveEvidence` pass now logs how many items it checked. The worker prints:

        `live evidence: checked 3 items`
        """
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "checkLiveEvidence started"
      And the worker's output since it started doesn't hold the line "live evidence: checked 3 items"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

  Rule: A section whose only backtick span is a log line inside a sentence names that log line, as today

    @ac-3 @regression
    Scenario: A log line quoted inside a sentence is the log line
      Given a merged PR whose body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.
        """
      When the factory reads its live evidence
      Then the log line it waits for is "outbox drained 0 rows"

    @ac-3 @regression
    Scenario: A log line quoted inside a sentence is the log line when the factory's trailer follows
      Given a merged PR whose body is:
        """
        ## Live evidence

        Once the outbox empties, the worker prints `outbox drained 0 rows` in its output.

        Refs #482

        Reviewed against [`.factory/pr-review.md`](https://github.com/acme/widgets/blob/c0nf1g0/.factory/pr-review.md).

        ## Definition of Done

        The factory checked these lines at d0d0001.

        - [x] Every existing test still passes.
        """
      When the factory reads its live evidence
      Then the log line it waits for is "outbox drained 0 rows"

  Rule: A section naming a route and what its answer holds names that route and answer, as today

    @ac-4 @regression
    Scenario: A route followed by what its answer holds is read as the route and what it holds
      Given a merged PR whose body is:
        """
        ## Live evidence

        `GET /api/floor` answers with a body that holds `liveEvidence`.
        """
      When the factory reads its live evidence
      Then it reads the route "/api/floor" and that its answer holds "liveEvidence"

    @ac-4 @regression
    Scenario: A route and what its answer holds are read when the factory's trailer follows
      Given a merged PR whose body is:
        """
        ## Live evidence

        `GET /api/floor` answers with a body that holds `liveEvidence`.

        Refs #482

        Reviewed against the factory's default `pr-review.md`.
        """
      When the factory reads its live evidence
      Then it reads the route "/api/floor" and that its answer holds "liveEvidence"
