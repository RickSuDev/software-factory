@pbi-1072
Feature: main is green again after c9e3a9f, and both items' spec-row scenarios run against one step each
  Commit c9e3a9f merged #578, whose feature reads the spec's §4 Backlog watcher row with the step
  "When the owner reads the Backlog watcher row of the spec's §4". #579 merged one commit earlier, in c565d6d,
  and its feature reads the same row with a step of the same words. Each item defined that step in its own steps
  file. Each branch passed CI by itself, but on main both definitions exist, so cucumber finds two step
  definitions for the one step and reports every scenario that uses it as ambiguous. That is three of #578's
  scenarios and two of #579's. CI's `ci` check fails on main on those five scenarios. The type check, the build,
  the unit tests, the prose lint and every other scenario pass.
  The fix keeps what each scenario checks: #578's still checks the row's rule on listing after a short read, and
  #579's still checks the row's rule on deleted issues.

  Rule: Each scenario that reads the spec's Backlog watcher row runs against exactly one step definition and passes

    @ac-1
    Scenario Outline: The spec-row scenario "<scenario>" passes on main
      Given the code as main holds it now, with #578 and #579 both merged
      When the suite runs the scenario "<scenario>" from <feature>
      Then that scenario passes
      And no step in it matched more than one step definition

      Examples:
        | feature                                                 | scenario                                                                                                |
        | features/pbi-578-short-reads-miss-no-change.feature     | The row says an item changed on a page that short reads missed is listed once the board reads in full again |
        | features/pbi-578-short-reads-miss-no-change.feature     | The row says a board that really shrank, or a read within 10% of the last, still lists from the cursor  |
        | features/pbi-578-short-reads-miss-no-change.feature     | The row cites this item for its rule on listing after a short read                                      |
        | features/pbi-579-deleted-issue-withdrawn-frees-slot.feature | The Backlog watcher row in the spec's §4 says a deleted issue counts as closed                      |
        | features/pbi-579-deleted-issue-withdrawn-frees-slot.feature | The Backlog watcher row says when an issue that answers 404 counts as deleted                       |

    @ac-1
    Scenario: Running #578's and #579's features together reports no ambiguous scenario
      Given the code as main holds it now, with #578 and #579 both merged
      When the suite runs features/pbi-578-short-reads-miss-no-change.feature and features/pbi-579-deleted-issue-withdrawn-frees-slot.feature together
      Then the run exits 0
      And no scenario in it is reported ambiguous

  Rule: Each item's spec-row scenarios still fail when the row leaves out what that item asks it to say

    @ac-1
    Scenario: #579's scenario fails, and #578's pass, when the row leaves out that a deleted issue counts as closed
      Given the code as main holds it now, with #578 and #579 both merged
      And a copy of the spec whose Backlog watcher row has no sentence saying a deleted issue counts as closed
      When the suite runs the spec-row scenarios of #578's and #579's features against that copy
      Then #579's scenario "The Backlog watcher row in the spec's §4 says a deleted issue counts as closed" fails
      And its failure says the row doesn't say a deleted issue counts as closed
      And each of #578's three spec-row scenarios passes

    @ac-1
    Scenario: #578's scenario fails, and #579's pass, when the row leaves out the rule on listing after a short read
      Given the code as main holds it now, with #578 and #579 both merged
      And a copy of the spec whose Backlog watcher row has no sentence citing #578 for listing after a short read
      When the suite runs the spec-row scenarios of #578's and #579's features against that copy
      Then #578's scenario "The row cites this item for its rule on listing after a short read" fails
      And its failure says the row doesn't cite item 578
      And each of #579's two spec-row scenarios passes

  Rule: No step in the suite matches more than one step definition

    @ac-1 @local
    Scenario: A dry run of every scenario CI runs finds no step that matches more than one step definition
      Given the code as main holds it now
      When the owner dry-runs every scenario CI runs, with `npm run bdd -- --dry-run --tags "not @local"`
      Then no scenario is reported ambiguous

  Rule: CI passes every check on main

    @ac-1 @db @local
    Scenario: Every scenario CI runs passes on main's code
      Given the code as main holds it now
      When the owner runs `npm run bdd -- --tags "not @local"`, as CI runs it
      Then the run exits 0, with no scenario failed, ambiguous, undefined or pending
      And the owner is told how many scenarios passed, failed and were skipped

    @ac-1 @local @regression
    Scenario: The type check, the build, the unit tests and the prose lint pass on main's code
      Given the code as main holds it now
      When the type check, the build, the unit tests and the prose lint each run, as CI runs them
      Then each of them passes

