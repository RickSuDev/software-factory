@pbi-960
Feature: An item reaches Done only once the running factory shows live evidence that its change works
  Today an item moves from Accepted to Done as soon as CI passes on main after its PR merges. CI proves the change
  passes its tests, not that the factory now running it behaves as the change meant. A change can be Done while
  the factory still runs an older commit, or while the change does nothing in the running factory.
  With this item, this repo's Definition of Done asks each PR body for a "Live evidence" section. That section
  names a log line the worker prints, or an API route and what its answer holds, that proves the change in the
  running factory. A merged item whose PR names such evidence stays Accepted after CI passes on main. It moves to
  Done only once the running factory runs a commit that contains the merge and shows the named evidence, and its
  issue gets one comment quoting that evidence. When the evidence hasn't shown 24 hours after the factory began
  running a commit with the merge, the item stays Accepted and Floor lists it under Waiting on you. A PR body with
  no Live evidence section moves the item to Done when CI passes on main, as today. A repo sets the hours to wait
  with `live_evidence_hours` in its ".factory/config.yml", and a bad value there makes the config invalid.
  Unless a scenario says otherwise, the scenarios run against a fake control plane, repo, GitHub and running
  factory, and time passes on a fake clock. Item 482's PR merged into main as commit "m3rge01". Commit "0ld0001"
  is on main before the merge, and commit "n3wer01" is on main after it, so it contains the merge.

  Rule: This repo's Definition of Done asks the PR body for live evidence from the running factory

    @ac-1
    Scenario: This repo's Definition of Done has a line asking for the PR body's Live evidence section
      When a test reads this repo's ".factory/dod.md"
      Then it has a line requiring the PR body's "Live evidence" section
      And that line asks the section to name a log line or an API answer that proves the change in the running factory

  Rule: A PR body without a Live evidence section fails that Definition of Done line before the PR opens

    @ac-2
    Scenario: A PR body with no Live evidence section fails the line, naming the missing section
      Given a run for item 482 whose scenarios were signed off
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And the PR body the cell will open has no "Live evidence" section
      When the cell checks the Definition of Done before the PR opens
      Then the Definition of Done line requiring live evidence fails
      And its reason names the missing "Live evidence" section

    @ac-2
    Scenario: The PR doesn't open while the live evidence line fails
      Given a run for item 482 whose scenarios were signed off
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And the PR body the cell will open has no "Live evidence" section
      When the cell checks the Definition of Done before the PR opens
      Then the stage's findings name the missing "Live evidence" section
      And no PR is opened for item 482

    @ac-2
    Scenario: A PR body whose Live evidence section names a log line doesn't fail the line for a missing section
      Given a run for item 482 whose scenarios were signed off
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And the PR body the cell will open has a "Live evidence" section naming the worker log line "outbox drained 0 rows"
      When the cell checks the Definition of Done before the PR opens
      Then no reason for the Definition of Done line requiring live evidence says the "Live evidence" section is missing

  Rule: A merged item with named evidence stays Accepted while the running factory runs a commit older than its merge

    @ac-3
    Scenario: CI passing on main doesn't move the item to Done while the factory runs a commit older than the merge
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "0ld0001"
      And the worker's output since it started holds the line "outbox drained 0 rows"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

  Rule: The item moves to Done once the running factory runs the merge and the worker's output holds the named line

    @ac-4
    Scenario: The named log line in the worker's output, on a commit with the merge, moves the item to Done
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "outbox drained 0 rows" at "2026-12-19T10:15:00Z"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"

    @ac-4
    Scenario: The issue gets one comment quoting the line, its time and the commit the factory runs
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "outbox drained 0 rows" at "2026-12-19T10:15:00Z"
      When the factory checks item 482's live evidence
      Then item 482's issue has exactly one comment quoting live evidence
      And that comment quotes the line "outbox drained 0 rows"
      And that comment gives the time "2026-12-19T10:15:00Z"
      And that comment names the commit "n3wer01"

    @ac-4
    Scenario: Checking again after the item is Done adds no second comment
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the worker's output since it started holds the line "outbox drained 0 rows" at "2026-12-19T10:15:00Z"
      When the factory checks item 482's live evidence twice
      Then the factory holds item 482 in state "Done"
      And item 482's issue has exactly one comment quoting live evidence

    @ac-4
    Scenario: A line printed before the worker started doesn't count as evidence
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the line "outbox drained 0 rows" was printed only by an earlier worker, before the current worker started
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

    @ac-4
    Scenario: A worker output without the named line leaves the item Accepted
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

  Rule: The item moves to Done once the running factory runs the merge and the named API route answers with what the PR says

    @ac-5
    Scenario: The named route answering with what the PR says moves the item to Done and the issue quotes the answer
      Given item 482 is Accepted and its PR's "Live evidence" section names the route "/api/floor" and says its answer holds "liveEvidence"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the running factory's "/api/floor" answers with a body holding "liveEvidence"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"
      And item 482's issue has exactly one comment quoting live evidence
      And that comment quotes the answer from "/api/floor", holding "liveEvidence"

    @ac-5
    Scenario: A route whose answer lacks what the PR says leaves the item Accepted
      Given item 482 is Accepted and its PR's "Live evidence" section names the route "/api/floor" and says its answer holds "liveEvidence"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "n3wer01"
      And the running factory's "/api/floor" answers with a body that doesn't hold "liveEvidence"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence

    @ac-5
    Scenario: A route answering with what the PR says, while the factory runs a commit older than the merge, leaves the item Accepted
      Given item 482 is Accepted and its PR's "Live evidence" section names the route "/api/floor" and says its answer holds "liveEvidence"
      And CI passed on main at commit "m3rge01"
      And the running factory runs commit "0ld0001"
      And the running factory's "/api/floor" answers with a body holding "liveEvidence"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"

  Rule: Evidence that hasn't shown 24 hours after the factory began running the merge puts the item under Waiting on you

    @ac-6
    Scenario: After 24 hours without the evidence, the item stays Accepted and Floor lists it under Waiting on you
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory began running commit "n3wer01" at "2026-12-18T09:00:00Z"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      And the time is "2026-12-19T09:30:00Z"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And Floor lists item 482 under Waiting on you

    @ac-6
    Scenario: Floor's entry names the check, what the factory found and the commit it runs
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory began running commit "n3wer01" at "2026-12-18T09:00:00Z"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      And the time is "2026-12-19T09:30:00Z"
      When the factory checks item 482's live evidence
      Then Floor's Waiting on you entry for item 482 names the check for the worker log line "outbox drained 0 rows"
      And it says the factory found no such line in the worker's output
      And it names the commit "n3wer01"

    @ac-6
    Scenario: Before 24 hours have passed, the item isn't under Waiting on you
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the running factory began running commit "n3wer01" at "2026-12-18T09:00:00Z"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      And the time is "2026-12-19T08:30:00Z"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And Floor doesn't list item 482 under Waiting on you

    @ac-6
    Scenario: The 24 hours count from when the factory began running a commit with the merge, not from the merge
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01" at "2026-12-17T09:00:00Z"
      And the running factory ran commit "0ld0001" until "2026-12-19T00:00:00Z"
      And the running factory began running commit "n3wer01" at "2026-12-19T00:00:00Z"
      And the worker's output since it started doesn't hold the line "outbox drained 0 rows"
      And the time is "2026-12-19T09:30:00Z"
      When the factory checks item 482's live evidence
      Then Floor doesn't list item 482 under Waiting on you

    @ac-6
    Scenario: A route whose answer lacks what the PR says, after 24 hours, is listed with the answer the factory found
      Given item 482 is Accepted and its PR's "Live evidence" section names the route "/api/floor" and says its answer holds "liveEvidence"
      And CI passed on main at commit "m3rge01"
      And the running factory began running commit "n3wer01" at "2026-12-18T09:00:00Z"
      And the running factory's "/api/floor" answers with the body "{\"lines\":[]}"
      And the time is "2026-12-19T09:30:00Z"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And Floor's Waiting on you entry for item 482 names the check for the route "/api/floor" holding "liveEvidence"
      And it quotes the answer the factory found, "{\"lines\":[]}"
      And it names the commit "n3wer01"

  Rule: A merged item whose PR body has no Live evidence section moves to Done when CI passes on main, as today

    @ac-7 @regression
    Scenario: CI passing on main moves an item with no Live evidence section to Done
      Given item 482 is Accepted and its PR body has no "Live evidence" section
      When CI passes on main at commit "m3rge01"
      Then the factory holds item 482 in state "Done"

  Rule: A `live_evidence_hours` that isn't a whole number above zero makes the repo's config invalid

    @ac-8
    Scenario Outline: A bad `live_evidence_hours` is reported invalid by the readiness check, naming the key
      Given the repo's ".factory/config.yml" sets `live_evidence_hours` to <value>
      When the factory checks the repo's readiness for item 482
      Then the readiness check reports the repo's config as invalid
      And the report names `live_evidence_hours`

      Examples:
        | value     |
        | 0         |
        | -3        |
        | 2.5       |
        | "a day"   |
