@pbi-542
Feature: When only an approval changed since the last Red attempt, the factory re-checks Red without an agent before it starts a full attempt
  Red attempt 3 of #435 ran for about 47 minutes and used about 1.27M tokens, only to confirm that the branch already
  met the stage once the owner had approved a tag. With this item, the factory first asks whether only an approval has
  changed since the last Red attempt: the branch's head, the scenario files and the item's text are the same, that
  attempt's red proof is still recorded, and everything that happened since is an approval. If so, it runs a re-check.
  A re-check starts no agent session. It checks Red's gate against the recorded red proof and the current approvals:
  the proof holds the verdict Red needs for every scenario it expects, and the scenario files match the lock. When the
  gate holds, the item leaves Red as after a passing attempt. In every other case a full Red attempt runs, as today.
  In each scenario, item 482's last Red attempt is attempt 1. It asked the owner to approve the tag "@regression" on
  the scenario "Old totals still print", and it failed because the scenario file, which holds the tag, didn't match the
  lock. The branch's head already holds the file as the request proposes it, so approving the tag adds no commit and
  moves the lock to the head (#412). When the head doesn't hold it, the approval itself commits the file. The head and
  the scenario file have then changed, so a full Red attempt runs, and a scenario below says so.
  A "full Red attempt" is one that starts Red's agent. The agents, the board, the repo host and the clock are fakes.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.
  Those tagged @regression say what must stay as it is, so they pass before the build.

  Background:
    Given item 482 is at Red, and Red expects its scenarios "Totals add up", "Refunds show negative" and "Old totals still print"
    And item 482's Red attempt 1 recorded red proof with these verdicts:
      | scenario               | verdict |
      | Totals add up          | red     |
      | Refunds show negative  | red     |
      | Old totals still print | green   |
    And item 482 waits for the owner to approve the tag "@regression" on "Old totals still print", which the branch's head already holds

  Rule: When only an approval changed and Red's gate now holds, the item leaves Red without an agent session

    @ac-1 @db
    Scenario: The owner approves the tag, and the item goes on to Green with no Red agent session
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      When the factory schedules Red for item 482
      Then no agent session starts for Red
      And the scenarios aren't run again for Red
      And item 482 has left Red, and its next stage is Green

    @ac-1 @db
    Scenario: Several approvals since the last Red attempt are still an approval-only change
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      And the owner has also approved item 482's change to the factory's rules since Red attempt 1
      When the factory schedules Red for item 482
      Then no agent session starts for Red
      And item 482 has left Red, and its next stage is Green

  Rule: A re-check is in the attempt history as a Red attempt marked "recheck", with its duration and 0 tokens

    @ac-2 @db
    Scenario: The attempt history shows the re-check that moved the item on
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      And a re-check takes 2 seconds on the fake clock
      When the factory schedules Red for item 482
      And the owner reads item 482's attempt history
      Then the history holds exactly one Red attempt marked "recheck"
      And that re-check is recorded as passed, with a duration of 2 seconds and a token count of 0
      And Red attempt 1 is still in the history as it was, and isn't marked "recheck"

  Rule: When the branch's head has changed since the last Red attempt, a full Red attempt runs and no re-check is recorded

    @ac-3 @db @regression
    Scenario: A commit that changes no scenario file still calls for a full Red attempt
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      But a commit that changes only "src/totals.ts" has reached item 482's branch since Red attempt 1
      When the factory schedules Red for item 482
      Then a full Red attempt runs for item 482
      And item 482's attempt history holds no Red attempt marked "recheck"

    @ac-3 @ac-4 @db @regression
    Scenario: An approval that itself commits the scenario file to the branch calls for a full Red attempt
      Given the branch's head holds the scenario file as it was at sign-off, without the tag
      And the owner has approved the tag, and the factory has committed the scenario file with the tag to the branch
      When the factory schedules Red for item 482
      Then a full Red attempt runs for item 482
      And item 482's attempt history holds no Red attempt marked "recheck"

  Rule: When the scenario files or the item's text have changed since the last Red attempt, a full Red attempt runs

    @ac-4 @db @regression
    Scenario Outline: A change to <what> calls for a full Red attempt, even with the tag approved
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      But <what> has changed since Red attempt 1
      When the factory schedules Red for item 482
      Then a full Red attempt runs for item 482
      And item 482's attempt history holds no Red attempt marked "recheck"

      Examples:
        | what                                                                   |
        | a step in item 482's scenario file                                     |
        | one of item 482's acceptance criteria                                  |
        | a paragraph of item 482's body that is outside its acceptance criteria |

  Rule: When the last Red attempt's proof is gone, or anything but an approval happened since, a full Red attempt runs

    @ac-1 @db @regression
    Scenario: A last Red attempt with no red proof recorded calls for a full Red attempt
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      But no red proof is recorded for Red attempt 1
      When the factory schedules Red for item 482
      Then a full Red attempt runs for item 482
      And item 482's attempt history holds no Red attempt marked "recheck"

    @ac-1 @db @regression
    Scenario: An answer from the owner beside the approval calls for a full Red attempt that reads the answer
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      But the owner has also answered a question Red asked with "Use the fake clock." since Red attempt 1
      When the factory schedules Red for item 482
      Then a full Red attempt runs for item 482
      And the brief of that Red attempt holds the answer "Use the fake clock."
      And item 482's attempt history holds no Red attempt marked "recheck"

    @ac-1 @db @regression
    Scenario: A tag the owner turned down calls for a full Red attempt that reads the owner's note
      Given the owner has turned the tag down with the note "Make it fail first."
      When the factory schedules Red for item 482
      Then a full Red attempt runs for item 482
      And the brief of that Red attempt holds the note "Make it fail first."
      And item 482's attempt history holds no Red attempt marked "recheck"

  Rule: When Red's gate still doesn't hold, the re-check is recorded as failed and a full Red attempt runs

    @ac-5 @db
    Scenario Outline: The recorded proof gives "Totals add up" the verdict <verdict>, so the approval isn't enough
      Given Red attempt 1's red proof gives "Totals add up" the verdict "<verdict>"
      And the owner has approved the tag and nothing else has changed since Red attempt 1
      When the factory schedules Red for item 482
      Then item 482's attempt history holds exactly one Red attempt marked "recheck", recorded as failed with a token count of 0
      And the failed re-check's reason names "Totals add up"
      And a full Red attempt runs for item 482 after the re-check

      Examples:
        | verdict |
        | green   |
        | crash   |
        | not run |

    @ac-5 @db
    Scenario: The scenario file still doesn't match the lock after the approval
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      But item 482's lock is still the sign-off commit, where the scenario file doesn't hold the tag
      When the factory schedules Red for item 482
      Then item 482's attempt history holds exactly one Red attempt marked "recheck", recorded as failed with a token count of 0
      And the failed re-check's reason says the scenario file doesn't match the lock
      And a full Red attempt runs for item 482 after the re-check

    @ac-5 @db
    Scenario: A failed re-check uses up none of Red's retries
      Given Red allows 1 retry for item 482
      And Red attempt 1's red proof gives "Totals add up" the verdict "not run"
      And the owner has approved the tag and nothing else has changed since Red attempt 1
      When the factory schedules Red for item 482, and every full Red attempt fails
      Then item 482's attempt history holds exactly one Red attempt marked "recheck", recorded as failed with a token count of 0
      And 2 full Red attempts ran for item 482 after the re-check

  Rule: A re-check that errors never blocks the item, and a full Red attempt runs

    @ac-6 @db
    Scenario: The re-check errors while it checks the gate
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      And the re-check errors with "the lock can't be read" while it checks Red's gate
      When the factory schedules Red for item 482
      Then item 482's attempt history holds exactly one Red attempt marked "recheck", recorded as failed with a token count of 0
      And the failed re-check's reason names the error "the lock can't be read"
      And a full Red attempt runs for item 482 after the re-check
      And item 482 is not blocked and has no open question

    @ac-6 @db @regression
    Scenario Outline: An error while the factory <doing> leaves the item with a full Red attempt
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      And an error occurs while the factory <doing>
      When the factory schedules Red for item 482
      Then a full Red attempt runs for item 482
      And item 482 is not blocked and has no open question

      Examples:
        | doing                                          |
        | works out whether only an approval has changed |
        | records the re-check in the attempt history    |

  Rule: A re-check adds no commit to the branch and records no red proof, whatever its result

    @ac-7 @db
    Scenario Outline: A re-check that <result> leaves the branch and the red proof as they were
      Given the owner has approved the tag and nothing else has changed since Red attempt 1
      And the re-check of item 482 <result>
      When the factory schedules Red for item 482 and the re-check has finished, before anything else runs
      Then item 482's attempt history holds exactly one Red attempt marked "recheck"
      And item 482's branch on GitHub has the same head as before the re-check
      And the cell's checkout of the branch has no new commit
      And the only red proof recorded for item 482 is Red attempt 1's, unchanged

      Examples:
        | result                         |
        | finds Red's gate holds         |
        | finds Red's gate doesn't hold  |
        | errors while checking the gate |
