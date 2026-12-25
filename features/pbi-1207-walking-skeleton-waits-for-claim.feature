@pbi-1207 @db
Feature: The walking-skeleton test waits for the scheduler to claim its item, so a row locked for a moment can't fail CI
  The walking-skeleton test takes an item through the factory one scheduler tick at a time. A tick claims the next
  item it can, and skips any item whose row another connection holds locked at that moment, so it never waits on a
  claim. Today, when something else holds the item's row for a moment as the step's tick runs, that tick claims
  nothing, the step moves on, and the test fails later with the item still where it was.
  With this item, a step that expects the factory to take its item further keeps ticking until the item is claimed,
  for as long as the step's time to claim it allows. If that time runs out, the step fails and says which item it
  was waiting on and what state that item is in. A tick for an item that waits on a person still ends at once.
  "The test factory" is the walking skeleton's fake backlog, fake repo, scripted agent and Postgres.
  "Another connection" is a second Postgres connection that the scenario opens beside the factory's own.

  Background:
    Given a fake backlog, and a fake repo whose only policy files are .factory/config.yml and .factory/dod.md
    And a scripted agent that writes the scenarios, step definitions and code each stage asks for
    And CI on the fake repo goes green for every commit unless a scenario says otherwise

  Rule: A row locked for a moment only delays the claim, and the item still reaches its pull request

    @ac-1
    Scenario: The item's row is locked during the first tick and then let go, and the item still gets its pull request
      Given a labelled item "Export to CSV" with two acceptance criteria
      And the factory has taken the item through readiness and Specify
      And the product owner has approved the scenarios in Run detail
      And another connection holds the row of "Export to CSV" locked while the first tick runs, then lets it go
      When the factory takes the item through Red, Green and its pull request
      Then the first tick claimed nothing
      And "Export to CSV" has an open pull request
      And the item "Export to CSV" is InReview

    @ac-1
    Scenario: The item's row stays locked for several ticks, then is let go, and the item still gets its pull request
      Given a labelled item "Export to CSV" with two acceptance criteria
      And the factory has taken the item through readiness and Specify
      And the product owner has approved the scenarios in Run detail
      And another connection holds the row of "Export to CSV" locked while the first three ticks run, then lets it go
      When the factory takes the item through Red, Green and its pull request
      Then the first three ticks claimed nothing
      And "Export to CSV" has an open pull request

  Rule: When the time to claim the item runs out, the step fails and names the item and its state

    @ac-2
    Scenario: The item's row stays locked until the step's time to claim it runs out
      Given a labelled item "Export to CSV" with two acceptance criteria
      And the factory has taken the item through readiness and Specify
      And the product owner has approved the scenarios in Run detail
      And the step's time to claim an item is 2 seconds
      And another connection keeps the row of "Export to CSV" locked
      When the factory takes the item through Red, Green and its pull request
      Then the step fails
      And the step's failure message names the item "Export to CSV"
      And the step's failure message names the state "Queued"
      And "Export to CSV" has no pull request

    @ac-2
    Scenario: The step gives up when its time to claim runs out, not long after
      Given a labelled item "Export to CSV" with two acceptance criteria
      And the factory has taken the item through readiness and Specify
      And the product owner has approved the scenarios in Run detail
      And the step's time to claim an item is 2 seconds
      And another connection keeps the row of "Export to CSV" locked
      When the factory takes the item through Red, Green and its pull request
      Then the step fails
      And the step ended within 10 seconds of starting

  Rule: A tick for an item that waits on a person doesn't wait for a claim

    @ac-3 @regression
    Scenario: An item waiting at sign-off for the product owner leaves the tick to end at once
      Given a labelled item "Export to CSV" with two acceptance criteria
      And the factory has taken the item through readiness and Specify
      And the item "Export to CSV" is SignOff
      When the test factory ticks
      Then the tick ends within 5 seconds
      And the tick claimed nothing
      And the item "Export to CSV" is still SignOff

    @ac-3 @regression
    Scenario: An item waiting on a question to the product owner leaves the tick to end at once
      Given a labelled item "Export to CSV" with two acceptance criteria
      And the item "Export to CSV" waits on an answer from the product owner
      When the test factory ticks
      Then the tick ends within 5 seconds
      And the tick claimed nothing
      And the item "Export to CSV" still waits on an answer from the product owner
