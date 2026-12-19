@pbi-961
Feature: Red runs only the item's own scenarios in the cell, and leaves the rest of the suite to CI
  Today Red runs the repo's bdd.run as it stands, so the cell runs the whole suite: every earlier item's scenarios
  as well as this item's. Red then judges only the scenarios carrying the item's tag and ignores the rest. The
  rest still take their time in the cell and hold a WIP slot while they run, and a scenario of another item that
  hangs, or that fails on main, still runs in this item's cell. CI runs the full suite on the pushed commit
  anyway.
  With this item, Red runs bdd.run with a filter on the item's tag added, so only the item's own scenarios run.
  The rules Red judges them by stay as they are: each new scenario must fail on a Then, each @regression scenario
  must pass, and a scenario bdd.run's own filter leaves out, such as one tagged @local, neither runs nor counts as
  missing. Run detail shows the scoped command Red ran.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host, a fake shell and
  a fake clock. The fake shell runs a scenario only when the command's tag filters select it, and records each
  command it was given. Item 482's scenarios carry "@pbi-482". Item 470's feature file is already on main, and its
  scenarios carry "@pbi-470". None of these scenarios is tagged @local, since Red for this item runs on the
  factory as it is before the build.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
    And item 470's feature file on main has the scenario "Old totals round down"

  Rule: Red runs bdd.run with the item's tag added as a filter, so no scenario without the item's tag runs

    @ac-1
    Scenario: Red's command is bdd.run with the item's tag filter added
      Given item 482 has these scenarios:
        | scenario              | tags |
        | Totals add up         |      |
        | Refunds show negative |      |
      And at Red, every scenario the cell runs fails on its Then
      When Red runs for item 482
      Then the command Red ran is "npm run bdd -- --tags \"not @local\" --tags \"@pbi-482\""
      And the scenarios that ran at Red are "Totals add up" and "Refunds show negative"
      And the scenario "Old totals round down" didn't run at Red

    @ac-1
    Scenario: Red adds the item's tag filter to the repo's own bdd.run, whatever it is
      Given the repo's "bdd.run" is "npx cucumber-js --profile ci --tags \"not @slow\""
      And item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, every scenario the cell runs fails on its Then
      When Red runs for item 482
      Then the command Red ran is "npx cucumber-js --profile ci --tags \"not @slow\" --tags \"@pbi-482\""
      And the scenario "Old totals round down" didn't run at Red

    @ac-1
    Scenario: A bdd.run with no tag filter of its own still runs only the item's scenarios
      Given the repo's "bdd.run" is "npm run bdd --"
      And item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, every scenario the cell runs fails on its Then
      When Red runs for item 482
      Then the command Red ran is "npm run bdd -- --tags \"@pbi-482\""
      And the scenarios that ran at Red are "Totals add up"
      And the scenario "Old totals round down" didn't run at Red

    @ac-1
    Scenario: A scenario in the item's own feature file that lacks the item's tag doesn't run
      Given item 482's feature file also holds the scenario "Shared setup works" tagged "@pbi-470"
      And item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, every scenario the cell runs fails on its Then
      When Red runs for item 482
      Then the scenarios that ran at Red are "Totals add up"
      And the scenario "Shared setup works" didn't run at Red

  Rule: Run only on the item's scenarios, Red passes when the new scenarios fail on a Then and the @regression ones pass

    @ac-2
    Scenario: New scenarios failing on an assertion and a passing @regression scenario pass Red
      Given item 482 has these scenarios:
        | scenario                      | tags        |
        | Totals add up                 |             |
        | Refunds show negative         |             |
        | Every existing export opens   | @regression |
      And at Red, "Totals add up" and "Refunds show negative" fail on an assertion in their Then
      And at Red, "Every existing export opens" passes
      When Red runs for item 482
      Then Red passes
      And the command Red ran is "npm run bdd -- --tags \"not @local\" --tags \"@pbi-482\""
      And the scenario "Old totals round down" didn't run at Red

    @ac-2
    Scenario: Red passes with only one new scenario and one @regression scenario
      Given item 482 has these scenarios:
        | scenario                    | tags        |
        | Totals add up               |             |
        | Every existing export opens | @regression |
      And at Red, "Totals add up" fails on an assertion in its Then
      And at Red, "Every existing export opens" passes
      When Red runs for item 482
      Then Red passes
      And the scenarios that ran at Red are "Totals add up" and "Every existing export opens"

  Rule: Run only on the item's scenarios, Red fails when a @regression scenario fails, naming it

    @ac-3
    Scenario: A failing @regression scenario fails Red, and Red names it
      Given item 482 has these scenarios:
        | scenario                    | tags        |
        | Totals add up               |             |
        | Every existing export opens | @regression |
      And at Red, "Totals add up" fails on an assertion in its Then
      And at Red, "Every existing export opens" fails on an assertion in its Then
      When Red runs for item 482
      Then Red fails
      And Red's finding names the scenario "Every existing export opens" as a regression scenario that doesn't pass before the build
      And Red's findings name no other scenario
      And the scenario "Old totals round down" didn't run at Red

    @ac-3
    Scenario: A @regression scenario that crashes fails Red too, and Red names it
      Given item 482 has these scenarios:
        | scenario                    | tags        |
        | Totals add up               |             |
        | Every existing export opens | @regression |
      And at Red, "Totals add up" fails on an assertion in its Then
      And at Red, "Every existing export opens" crashes in its Given
      When Red runs for item 482
      Then Red fails
      And Red's finding names the scenario "Every existing export opens" as a regression scenario that doesn't pass before the build
      And the command Red ran is "npm run bdd -- --tags \"not @local\" --tags \"@pbi-482\""

  Rule: Run only on the item's scenarios, Red fails when a new scenario passes before any behaviour exists, naming it

    @ac-4
    Scenario: A new scenario that already passes fails Red, and Red names it
      Given item 482 has these scenarios:
        | scenario              | tags |
        | Totals add up         |      |
        | Refunds show negative |      |
      And at Red, "Totals add up" passes
      And at Red, "Refunds show negative" fails on an assertion in its Then
      When Red runs for item 482
      Then Red fails with only the finding "scenario passes before any behaviour exists: Totals add up"
      And the command Red ran is "npm run bdd -- --tags \"not @local\" --tags \"@pbi-482\""
      And the scenario "Old totals round down" didn't run at Red

    @ac-4
    Scenario: Every new scenario passing fails Red, naming each one
      Given item 482 has these scenarios:
        | scenario              | tags |
        | Totals add up         |      |
        | Refunds show negative |      |
      And at Red, every scenario the cell runs passes
      When Red runs for item 482
      Then Red fails
      And Red's findings say "scenario passes before any behaviour exists: Totals add up"
      And Red's findings say "scenario passes before any behaviour exists: Refunds show negative"
      And the scenario "Old totals round down" didn't run at Red

  Rule: A scenario tagged @local neither runs at Red nor counts as missing

    @ac-5
    Scenario: The item's @local scenario doesn't run and Red passes without it
      Given item 482 has these scenarios:
        | scenario                  | tags   |
        | Totals add up             |        |
        | The export opens in Excel | @local |
      And at Red, every scenario the cell runs fails on its Then
      When Red runs for item 482
      Then Red passes
      And Red reports no finding about "The export opens in Excel"
      And the scenarios that ran at Red are "Totals add up"
      And the command Red ran is "npm run bdd -- --tags \"not @local\" --tags \"@pbi-482\""

    @ac-5
    Scenario: The item's @local scenario stays out even when it would pass if it ran
      Given item 482 has these scenarios:
        | scenario                  | tags   |
        | Totals add up             |        |
        | The export opens in Excel | @local |
      And at Red, "Totals add up" fails on its Then
      And "The export opens in Excel" would pass if it ran
      When Red runs for item 482
      Then Red passes
      And the scenario "The export opens in Excel" didn't run at Red
      And the scenario "Old totals round down" didn't run at Red

  Rule: Another item's scenario doesn't run at this item's Red, and Red's verdict doesn't depend on it

    @ac-6
    Scenario: Another item's scenario that fails on main doesn't run, and Red passes
      Given "Old totals round down" fails on main
      And item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, "Totals add up" fails on an assertion in its Then
      When Red runs for item 482
      Then the scenario "Old totals round down" didn't run at Red
      And Red passes
      And Red reports no finding about "Old totals round down"

    @ac-6
    Scenario: Another item's scenario that would hang past the command time limit doesn't stop Red
      Given "Old totals round down" runs past the repo's command time limit
      And item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, "Totals add up" fails on an assertion in its Then
      When Red runs for item 482
      Then the scenario "Old totals round down" didn't run at Red
      And Red passes
      And Red reports no finding that bdd.run was stopped

    @ac-6
    Scenario: Another item's failing scenario doesn't rescue an item whose own scenario fails Red
      Given "Old totals round down" fails on main
      And item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, "Totals add up" passes
      When Red runs for item 482
      Then Red fails with only the finding "scenario passes before any behaviour exists: Totals add up"
      And the scenario "Old totals round down" didn't run at Red

  Rule: Run detail shows the scoped command Red ran

    @ac-7
    Scenario: Red's stage on Run detail names the scoped command after Red passes
      Given item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, every scenario the cell runs fails on its Then
      And Red has run for item 482 and passed
      When a person opens item 482's Run detail
      Then Red's stage names the command "npm run bdd -- --tags \"not @local\" --tags \"@pbi-482\""

    @ac-7
    Scenario: Red's stage on Run detail names the scoped command after Red fails
      Given item 482 has these scenarios:
        | scenario      | tags |
        | Totals add up |      |
      And at Red, every scenario the cell runs passes
      And Red has run for item 482 and failed
      When a person opens item 482's Run detail
      Then Red's stage names the command "npm run bdd -- --tags \"not @local\" --tags \"@pbi-482\""
