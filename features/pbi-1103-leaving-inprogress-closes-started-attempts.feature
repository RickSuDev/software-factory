@pbi-1103 @db
Feature: A criteria change, a rules edit, an operator's stop or a merge closes the running stage attempt
  When an InProgress item is withdrawn or taken off the board, the factory stops the stage attempt that was running
  (#574, #583). Four other ways out of InProgress leave that attempt marked as started, though its cell is gone: the
  item's acceptance criteria change, its "Changes the factory's rules" section is edited, an operator stops the run, or
  a person merges its PR. Run detail then shows an attempt that never ends.
  With this item, each of the four closes every attempt of the item's run that is still started. The first three stop
  it at the moment the item leaves InProgress, with a message that says why. An attempt the cell had already reported
  as passed or failed keeps its status and message.
  "The item's run" is always the run the attempt belongs to, even once the factory has started a new one.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, the repo
  host, the readiness judge and the cells are fakes.

  Rule: A change to the item's acceptance criteria stops its started attempts, saying the criteria changed

    @ac-1
    Scenario: The started attempt is stopped when the acceptance criteria change
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      When a person changes the item's acceptance criteria on the board
      And the poller runs once
      Then the factory holds the item in state "Queued"
      And the factory has started a new run for the item
      And green's attempt 1 is recorded as stopped
      And green's attempt 1 ended at the moment the item left "InProgress"
      And green's attempt 1 has a message saying the acceptance criteria changed while the attempt ran

    @ac-1
    Scenario: A criteria change stops every started attempt of the run, not only the newest
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has address attempt 1 started and never reported, by a cell that died
      And the item's run has pr-review attempt 1 started and not yet reported
      When a person changes the item's acceptance criteria on the board
      And the poller runs once
      Then address's attempt 1 has a message saying the acceptance criteria changed while the attempt ran
      And pr-review's attempt 1 has a message saying the acceptance criteria changed while the attempt ran
      And no attempt of the item's run is still started

    @ac-1
    Scenario: A criteria change to one item leaves another item's attempt running
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And another item in state "InProgress", whose run has green attempt 1 started and not yet reported
      When a person changes the other item's acceptance criteria on the board
      And the poller runs once
      Then the other item's green attempt 1 is recorded as stopped, with a message saying the acceptance criteria changed while the attempt ran
      And the factory holds the item in state "InProgress"
      And the item's green attempt 1 is still recorded as started, with no end time and no message

  Rule: An edit to the item's rules section stops its started attempts, saying the rules section changed

    @ac-2
    Scenario Outline: The started attempt is stopped when a person <edit>
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item, as it last passed readiness, has <section>
      And the item's run has green attempt 1 started and not yet reported
      When a person <edit>
      And the poller runs once
      Then the factory has sent the item back through the readiness check
      And green's attempt 1 is recorded as stopped
      And green's attempt 1 ended at the moment the item left "InProgress"
      And green's attempt 1 has a message saying the rules section changed while the attempt ran

      Examples:
        | section                             | edit                                   |
        | a rules section the owner approved  | rewords the item's rules section       |
        | a rules section the owner approved  | deletes the item's rules section       |
        | no rules section                    | adds a rules section to the item       |

    @ac-2
    Scenario: A rules edit stops every started attempt of the run, not only the newest
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item, as it last passed readiness, has a rules section the owner approved
      And the item's run has address attempt 1 started and never reported, by a cell that died
      And the item's run has pr-review attempt 1 started and not yet reported
      When a person rewords the item's rules section
      And the poller runs once
      Then address's attempt 1 has a message saying the rules section changed while the attempt ran
      And pr-review's attempt 1 has a message saying the rules section changed while the attempt ran
      And no attempt of the item's run is still started

  Rule: An operator's stop stops the run's started attempts, saying an operator stopped it

    @ac-3
    Scenario: The started attempt is stopped when an operator stops the run
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      When an operator stops the item's run
      And the scheduler acts on the operator's stop
      Then the factory holds the item in state "Failed"
      And green's attempt 1 is recorded as stopped
      And green's attempt 1 ended at the moment the item left "InProgress"
      And green's attempt 1 has a message saying an operator stopped it

    @ac-3
    Scenario: An operator's stop stops every started attempt of the run, not only the newest
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has address attempt 1 started and never reported, by a cell that died
      And the item's run has pr-review attempt 1 started and not yet reported
      When an operator stops the item's run
      And the scheduler acts on the operator's stop
      Then address's attempt 1 has a message saying an operator stopped it
      And pr-review's attempt 1 has a message saying an operator stopped it
      And no attempt of the item's run is still started

    @ac-3
    Scenario: A stop that couldn't reach the cell at first still stops the attempt once it goes through
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the first try to stop the item's cell fails
      When an operator stops the item's run
      And the scheduler acts on the operator's stop, and tries again after the failure
      Then the factory holds the item in state "Failed"
      And green's attempt 1 is recorded as stopped
      And green's attempt 1 ended at the moment the item left "InProgress"
      And green's attempt 1 has a message saying an operator stopped it

  Rule: A merge of the item's PR leaves no attempt of its run started

    @ac-4
    Scenario Outline: No attempt is still started once the factory learns of the merge from <source>
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has an open PR
      And the item's run has address attempt 1 started and never reported, by a cell that died
      And the item's run has pr-review attempt 1 started and not yet reported
      When a person merges the item's PR, and the factory learns of it from <source>
      Then the factory holds the item in state "Accepted"
      And no attempt of the item's run is still started

      Examples:
        | source                  |
        | GitHub's merge delivery |
        | the next poll           |

  Rule: An attempt the cell already reported keeps its status and message when the item leaves InProgress

    # Each row also has a started attempt that must be closed, so the scenario shows that closing it touches nothing else.
    @ac-5
    Scenario Outline: Passed and failed attempts keep what the cell reported when <way out>
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has an open PR
      And the item, as it last passed readiness, has a rules section the owner approved
      And the item's run has green attempt 1 that passed at "2026-12-10T09:10:00Z" with the message "All scenarios pass"
      And the item's run has pr-review attempt 1 that failed at "2026-12-10T09:40:00Z" with the message "2 findings"
      And the item's run has pr-review attempt 2 started and not yet reported
      When the item leaves "InProgress" because <way out>
      Then no attempt of the item's run is still started
      And green's attempt 1 is still recorded as passed, ended at "2026-12-10T09:10:00Z", with the message "All scenarios pass"
      And pr-review's attempt 1 is still recorded as failed, ended at "2026-12-10T09:40:00Z", with the message "2 findings"

      Examples:
        | way out                          |
        | its acceptance criteria changed  |
        | its rules section was edited     |
        | an operator stopped its run      |
        | its PR merged                    |
