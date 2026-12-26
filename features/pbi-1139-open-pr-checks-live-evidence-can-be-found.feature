@pbi-1139
Feature: Open PR checks that the factory can find the live evidence a PR names
  This repo's Definition of Done asks each PR body for a "Live evidence" section, and Open PR checks that line
  against the body before the PR opens (#960). Today an agent judges the line on the body's words alone. Once the PR
  merges, the factory reads the section with its own parser and waits for what that parser finds: a route written
  `GET /route` followed by what its answer holds, else a log line on a line of its own, else the first text in
  backticks (#1012). So a body can pass the judge and still make a merged item wait for text that never appears:
  the parser reads a function the prose names as the log line, or a route's answer holds a placeholder such as
  `<A's id>` that no answer ever holds. Such an item ends up under Floor's Waiting on you with its work finished.
  With this item, Open PR reads the section as the factory will read it after merge. A log line passes when it has
  at least three words and a file on the branch prints it, as written or from a template string. Text under three
  words, such as `main()`, fails even when the branch's files hold it, since code a file calls is no log line. A log
  line no file on the branch prints fails the "Live evidence" line, and the finding names the log line the factory
  would look for. A route, or what its answer holds, that holds a placeholder fails the line, and the finding names
  the placeholder. A section that names nothing in backticks is judged as it is today. When the section names a log
  line or a route, the judge's prompt holds the check in the words Floor uses for it, so the judge sees what the
  factory will wait for.
  Every scenario runs the cell engine at Open PR against a fake control plane, a fake agent, a fake repo, a fake
  repo host and a fake CI, so it needs no model and no network. Unless a scenario says otherwise, the judge answers
  "passed" for every Definition of Done line, so a failure comes from the factory's own check.

  Background:
    Given a run for item 1139 that has passed Green and Self-review
    And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
    And every other Definition of Done line passes

  Rule: A log line the factory would read from the section must have at least three words and be one the branch prints

    @ac-1
    Scenario: A section whose first backtick text is code under three words, not the log line, fails the line
      Given a file on the branch calls `main()`, so the text "main()" is in the branch's files
      And a file on the branch prints the line "worker: X"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The worker prints a line once as `main()` starts. Check that the worker log holds `worker: X`.
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding says the factory would look for the log line "main()"
      And its finding says a log line needs at least three words

    @ac-1
    Scenario: The finding about code read as the log line reaches Open PR's agent when it writes the body again
      Given a file on the branch calls `main()`, so the text "main()" is in the branch's files
      And a file on the branch prints the line "worker: X"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The worker prints a line once as `main()` starts. Check that the worker log holds `worker: X`.
        """
      When Open PR checks the Definition of Done
      Then Open PR's agent is asked to write the PR body again
      And that brief says the factory would look for the log line "main()"

    @ac-3
    Scenario: A log line on a line of its own that a file on the branch prints passes
      Given a file on the branch prints the line "live evidence: checked 3 items"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The `checkLiveEvidence` pass now logs how many items it checked. The worker prints:

        `live evidence: checked 3 items`
        """
      When Open PR checks the Definition of Done
      Then the factory's live evidence check finds the log line "live evidence: checked 3 items" on the branch
      And the "Live evidence" line passes

    @ac-3
    Scenario: A log line on a line of its own that no file on the branch prints fails the line
      Given no file on the branch prints the line "live evidence: checked 3 items"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The worker prints:

        `live evidence: checked 3 items`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding says the factory would look for the log line "live evidence: checked 3 items"

  Rule: A log line the branch builds from a template string counts as printed

    @ac-4
    Scenario: A log line that fills in a template string's value passes
      Given a file on the branch prints the template string "gives each command ${minutes} minutes"
      And no file on the branch prints the line "gives each command 90 minutes" as written
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The worker prints, as it starts:

        `gives each command 90 minutes`
        """
      When Open PR checks the Definition of Done
      Then the factory's live evidence check finds the log line "gives each command 90 minutes" on the branch
      And the "Live evidence" line passes

    @ac-4
    Scenario: A log line whose fixed words differ from the template string's fails the line
      Given a file on the branch prints the template string "gives each command ${minutes} minutes"
      And no file on the branch prints the line "gives each run 90 minutes"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The worker prints, as it starts:

        `gives each run 90 minutes`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding says the factory would look for the log line "gives each run 90 minutes"

  Rule: Neither a route nor what its answer holds can be a placeholder

    @ac-2
    Scenario: A route whose answer holds a placeholder fails the line, naming the placeholder
      Given Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        Start item B now from item A, then `GET /v1/floor` answers with a body that holds `startNowFrom: [{ id: <A's id> }]`.
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding names the placeholder "<A's id>"

    @ac-2
    Scenario: A route that holds a placeholder fails the line, naming the placeholder
      Given Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `GET /v1/items/<id>` answers with a body that holds `startNowFrom`.
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding names the placeholder "<id>"

  Rule: A section that names nothing in backticks is judged as it is today

    @ac-5 @regression
    Scenario: A section saying the change touches no file the factory runs passes when the judge passes it
      Given Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        None. The change touches only docs and tests, no file the running factory runs.
        """
      When Open PR checks the Definition of Done
      Then the judge is asked about the "Live evidence" line
      And the "Live evidence" line passes

    @ac-5 @regression
    Scenario: A section saying the change touches no file the factory runs fails with the judge's reason when the judge fails it
      Given the judge answers "failed" for the "Live evidence" line, with the reason "the change edits src/worker/main.ts"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        None. The change touches only docs and tests, no file the running factory runs.
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding holds the reason "the change edits src/worker/main.ts"

  Rule: The judge's prompt holds the check the factory will wait for, in the words Floor uses for it

    @ac-6
    Scenario: The judge's prompt names the log line check as Floor words it
      Given a file on the branch prints the line "live evidence: checked 3 items"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The worker prints:

        `live evidence: checked 3 items`
        """
      When Open PR checks the Definition of Done
      Then the judge is asked about the "Live evidence" line
      And the judge's prompt holds "the worker log line `live evidence: checked 3 items` in the worker's output since it started"

    @ac-6
    Scenario: The judge's prompt names the route check as Floor words it
      Given Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `GET /v1/floor` answers with a body that holds `startNowFrom`.
        """
      When Open PR checks the Definition of Done
      Then the judge is asked about the "Live evidence" line
      And the judge's prompt holds "`GET /v1/floor` answering with a body that holds `startNowFrom`"
