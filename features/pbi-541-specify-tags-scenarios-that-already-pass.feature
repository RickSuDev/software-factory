@pbi-541
Feature: Specify finds the new scenarios that already pass and tags them @regression before sign-off, so Red never fails on one
  Red expects every new scenario to fail on a Then, except one tagged @regression, which must pass. Today Specify
  never runs what it wrote, so a scenario that already passes is signed off and locked untagged. Red then fails on
  it, and the owner has to approve a change of one tag before the item can go on.
  With this item, Specify checks each new scenario of the item before it asks for sign-off:
  - It runs the scenario against the unchanged code, which is the default branch's code with none of the item's own
    change applied. A scenario that repeats its work, as a bdd:repeat scenario does, runs every repetition Red would.
  - A scenario that passes gets the @regression tag, whether or not Specify's agent gave it one, and Specify's output
    records that it passed before any change.
  - A scenario that fails on a Then goes to sign-off without the tag.
  - A scenario that can't be run, such as one whose steps aren't defined yet, needs a word from Specify's agent:
    why it fails before the change, or that it is expected to pass and so is tagged @regression. Without one,
    Specify's attempt fails, and its retry is told which scenarios still need it.
  "Specify's output" is what Specify's attempt records, which Run detail shows. The scenarios run the cell engine
  against a fake control plane, a fake agent and a fake BDD runner. A scenario here that is tagged @regression
  describes what the factory already does.

  Background:
    Given item 482 is at Specify

  Rule: A new scenario that passes against the unchanged code is tagged @regression when Specify hands off

    @ac-1
    Scenario: A repeating scenario that passes on every repetition is tagged, and one that fails is not
      Given Specify's agent writes these scenarios, none tagged @regression:
        | scenario                            | against the unchanged code      |
        | The standby takes over on every run | passes on each of 3 repetitions |
        | The takeover names the lost worker  | fails on its Then               |
      When Specify runs its check and hands off
      Then "The standby takes over on every run" is tagged @regression in the scenarios put up for sign-off
      And "The takeover names the lost worker" isn't tagged @regression in the scenarios put up for sign-off

    @ac-1
    Scenario: The check runs every repetition Red would run
      Given Specify's agent writes these scenarios, none tagged @regression:
        | scenario                            | against the unchanged code      |
        | The standby takes over on every run | passes on each of 3 repetitions |
        | The takeover names the lost worker  | fails on its Then               |
      When Specify runs its check and hands off
      Then Specify's check ran 3 repetitions of "The standby takes over on every run"

    @ac-1
    Scenario: An ordinary scenario that passes is tagged too
      Given Specify's agent writes these scenarios, none tagged @regression:
        | scenario                    | against the unchanged code |
        | Old totals still round down | passes                     |
        | Totals include VAT          | fails on its Then          |
      When Specify runs its check and hands off
      Then "Old totals still round down" is tagged @regression in the scenarios put up for sign-off

    @ac-1
    Scenario: An item whose every scenario already passes isn't put up for sign-off, since Red could prove nothing
      Given Specify's agent writes these scenarios on every attempt, none tagged @regression:
        | scenario                    | against the unchanged code |
        | Old totals still round down | passes                     |
        | Old refunds stay negative   | passes                     |
      When Specify runs its check until its retries are spent
      Then Specify fails with a finding that every scenario of the item already passes
      And no scenarios are put up for sign-off

  Rule: Specify's output records each scenario it saw pass before any change

    @ac-2
    Scenario: The output names the scenarios that passed, and only those
      Given Specify's agent writes these scenarios, none tagged @regression:
        | scenario                            | against the unchanged code      |
        | The standby takes over on every run | passes on each of 3 repetitions |
        | Old totals still round down         | passes                          |
        | Totals include VAT                  | fails on its Then               |
      When Specify runs its check and hands off
      Then Specify's output records that "The standby takes over on every run" was observed passing before any change
      And Specify's output records that "Old totals still round down" was observed passing before any change
      And Specify's output doesn't record that "Totals include VAT" was observed passing

    @ac-2
    Scenario: A passing scenario the agent tagged itself is recorded too
      Given Specify's agent writes these scenarios:
        | scenario                    | tagged      | against the unchanged code |
        | Old totals still round down | @regression | passes                     |
        | Totals include VAT          |             | fails on its Then          |
      When Specify runs its check and hands off
      Then Specify's output records that "Old totals still round down" was observed passing before any change

  Rule: A new scenario that fails against the unchanged code goes to Red without the tag

    @ac-3 @regression
    Scenario: A failing scenario the agent left untagged stays untagged
      Given Specify's agent writes these scenarios, none tagged @regression:
        | scenario           | against the unchanged code |
        | Totals include VAT | fails on its Then          |
      When Specify runs its check and hands off
      Then "Totals include VAT" isn't tagged @regression in the scenarios put up for sign-off

    @ac-3
    Scenario: A failing scenario the agent tagged @regression loses the tag
      Given Specify's agent writes these scenarios:
        | scenario           | tagged      | against the unchanged code |
        | Totals include VAT | @regression | fails on its Then          |
        | Refunds show VAT   |             | fails on its Then          |
      When Specify runs its check and hands off
      Then "Totals include VAT" isn't tagged @regression in the scenarios put up for sign-off

    @ac-3
    Scenario: A repeating scenario that fails on one repetition counts as failing
      Given Specify's agent writes these scenarios:
        | scenario                            | tagged      | against the unchanged code         |
        | The standby takes over on every run | @regression | fails on the last of 3 repetitions |
        | The takeover names the lost worker  |             | fails on its Then                  |
      When Specify runs its check and hands off
      Then "The standby takes over on every run" isn't tagged @regression in the scenarios put up for sign-off

    @ac-3
    Scenario: After an unlock, a scenario that passes only because the item's change is on the branch isn't tagged
      Given item 482 was unlocked from InReview, with its change already on its branch
      And Specify's agent writes these scenarios, none tagged @regression:
        | scenario                    | against the unchanged code | with the item's change |
        | Totals include VAT          | fails on its Then          | passes                 |
        | Old totals still round down | passes                     | passes                 |
      When Specify runs its check and hands off
      Then "Totals include VAT" isn't tagged @regression in the scenarios put up for sign-off
      And "Old totals still round down" is tagged @regression in the scenarios put up for sign-off

    @ac-3
    Scenario: An outline with a row that passes and a row that fails goes back to be split, since one tag can't fit both
      Given Specify's agent writes the outline "Totals in <country>" on every attempt, without the @regression tag
      And against the unchanged code, its row "Norway" passes and its row "France" fails on its Then
      When Specify runs its check until its retries are spent
      Then Specify fails with a finding that names "Totals in <country>" and says some of its rows already pass
      And no scenarios are put up for sign-off

  Rule: For a new scenario that can't be run, Specify's output says why it fails or that it was tagged because it is expected to pass

    @ac-4
    Scenario: Specify's brief asks for a word on each scenario that can't be run
      When Specify's agent is briefed
      Then Specify's brief asks, for each new scenario that can't be run yet, why it fails before the change
      And Specify's brief says to tag such a scenario @regression, and to say so, when it is expected to pass
      And Specify's brief says a scenario that passes before any change is tagged @regression

    @ac-4 @regression
    Scenario: The agent's reason why a scenario fails is in the output
      Given Specify's agent writes the scenario "Totals include VAT", whose steps aren't defined
      And the agent says it fails before the change because "no total holds VAT today"
      When Specify runs its check and hands off
      Then Specify's output gives "no total holds VAT today" as the reason "Totals include VAT" fails before the change
      And "Totals include VAT" isn't tagged @regression in the scenarios put up for sign-off

    @ac-4
    Scenario: A scenario the agent expects to pass is tagged, even when the agent forgot the tag
      Given Specify's agent writes the scenario "Totals include VAT", whose steps aren't defined
      And the agent says it fails before the change because "no total holds VAT today"
      And Specify's agent writes the scenario "Old totals still round down", whose steps aren't defined
      And the agent says it is expected to pass before the change, but leaves it untagged
      When Specify runs its check and hands off
      Then "Old totals still round down" is tagged @regression in the scenarios put up for sign-off
      And Specify's output says "Old totals still round down" was tagged @regression because it is expected to pass

    @ac-4
    Scenario Outline: A scenario that can't be run and has no word from the agent fails the attempt, when <cause>
      Given Specify's agent writes the scenario "Totals include VAT" on every attempt, and says nothing of whether it fails before the change
      And "Totals include VAT" can't be run against the unchanged code, because <cause>
      When Specify runs its check until its retries are spent
      Then Specify fails with a finding that "Totals include VAT" needs a reason why it fails before the change
      And no scenarios are put up for sign-off

      Examples:
        | cause                                         |
        | its steps aren't defined                      |
        | it stops in a Given, before it reaches a Then |
        | the test run ends without writing a report    |

    @ac-4
    Scenario: The retry is told which scenario needs a reason, and passes once the agent gives it
      Given Specify's agent writes the scenario "Totals include VAT", whose steps aren't defined
      And the agent says nothing of it on its first attempt
      And on its retry the agent says it fails before the change because "no total holds VAT today"
      When Specify runs its check and hands off
      Then Specify's first attempt failed
      And the retry's brief says "Totals include VAT" needs a reason why it fails before the change
      And Specify's output gives "no total holds VAT today" as the reason "Totals include VAT" fails before the change

  Rule: An item with a new scenario that already passes goes through Specify and Red with no retag asked of the owner

    @ac-5
    Scenario: Red passes on its first attempt, and sign-off is the only thing the owner is asked
      Given Specify's agent writes these scenarios, none tagged @regression:
        | scenario                            | against the unchanged code      |
        | The standby takes over on every run | passes on each of 3 repetitions |
        | The takeover names the lost worker  | fails on its Then               |
      And the owner approves the scenarios Specify puts up for sign-off
      When item 482 goes through Specify and then Red
      Then Red passes on its first attempt
      And Red reports no finding about "The standby takes over on every run"
      And the owner was asked only for the sign-off, and for no feature change
