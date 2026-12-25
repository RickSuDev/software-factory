@pbi-1248 @db
Feature: main is green again after f4ae912: the walking skeleton reaches Done whatever WIP settings an earlier scenario left
  Commit f4ae912 merged #1240, for #1207. On that merge commit the walking-skeleton scenario "One item goes from
  Eligible to Done through sign-off, requested changes and a merge" failed in the `tests (5)` machine, so the
  required `ci` check failed too.
  The scenarios on one CI machine run one after another on one test database. The walking skeleton clears the items,
  repos and overrides an earlier scenario left there, and lifts a usage pause. The WIP settings stay as the earlier
  scenario left them. Some scenarios leave the factory with no free WIP slot, for example "the factory has no free WIP
  slot" in #320's feature. After one of those, no scheduler tick can claim the walking skeleton's item. Since #1207
  the step that takes the item further keeps ticking for 60 seconds, then fails with the item still Queued. #1240 added
  a feature file, so the suite split across the machines differently, and the walking skeleton ran on a machine after
  such a scenario.
  "Takes the item from readiness to a merge" is the walking skeleton's whole path: readiness and Specify, the product
  owner's approval in Run detail, Red, Green and the pull request, a trusted reviewer's requested changes, their
  address, and a person's merge. It records how far the item got, so the Thens say what went wrong.
  "An earlier scenario" is one that ran before the walking skeleton on the same test database and left the WIP
  settings as this feature says.

  Background:
    Given a fake backlog, and a fake repo whose only policy files are .factory/config.yml and .factory/dod.md
    And a scripted agent that writes the scenarios, step definitions and code each stage asks for
    And CI on the fake repo goes green for every commit unless a scenario says otherwise

  Rule: The walking skeleton's item reaches Done whatever WIP settings an earlier scenario left

    @ac-1 @ac-2
    Scenario Outline: After an earlier scenario left <left>, one item still goes from Eligible to Done
      Given an earlier scenario left the factory with <left>
      And a labelled item "Export to CSV" with two acceptance criteria
      When the factory takes the item from readiness to a merge, through sign-off in Run detail and a round of requested changes
      Then the item "Export to CSV" is Done
      And the board shows "Export to CSV" with the status "Done" and closed
      And "Export to CSV" passed through these states in order:
        | state      |
        | Eligible   |
        | Queued     |
        | InProgress |
        | SignOff    |
        | InProgress |
        | InReview   |
        | Queued     |
        | InProgress |
        | InReview   |
        | Accepted   |
        | Done       |

      Examples:
        | left                                             |
        | no free WIP slot                                 |
        | a review capacity of 0                           |
        | no free WIP slot and a review capacity of 0      |
