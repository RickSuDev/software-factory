@pbi-907
Feature: A red CI whose failed checks name 3 or more failing tests is charged at once, with no re-run
  Since #233 the factory re-runs the failed checks of every red CI once before it charges the failure, so a flaky
  check costs no attempt. When the failure is real, the re-run fails the same way and the fix waits for it. Of the
  101 re-runs that proved a failure flaky, none had named more than 2 failing tests.
  With this item, the factory counts the failing tests the failed checks' logs name on the commit, each test once
  however many checks name it. At 3 or more it re-runs nothing, records no re-run, and charges the attempt at once
  with every failed check's findings. The stage's message says the checks weren't re-run and how many tests failed.
  Below 3, the failed checks are re-run once, as before. A log that names no test, or can't be read, adds none.
  Some things stay as they are. The factory decides only once every check on the commit has finished. A cancelled
  check is never charged. A failure the base shares is still the base's (#215, #292).
  In these scenarios GitHub accepts every re-run it is asked for. Unless a scenario says how a re-run ends, it is
  still running whenever the factory reads CI again, so a stage that asks for one ends its claim and charges nothing.
  "The next claim's cell" is a second cell run for the same item, resuming where the first claim ended.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host and a fake clock,
  so cells and CI both run them. The PR in review has a feature file of its own.

  Rule: When one failed check names 3 or more failing tests, the stage re-runs nothing and charges the attempt at once

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise

    @ac-1
    Scenario: A failure of 3 tests on the PR's head goes back to Green in the same claim, with no re-run asked for or recorded
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory asked for no re-run on "c0ffee1"
      And the factory has no re-run on record for "c0ffee1"
      And the item's event log holds no "ci_pending" transition for "c0ffee1"
      And exactly 1 attempt in the run says CI failed on "c0ffee1"
      And Green's second brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"
      And Green's second brief names the tests "totals include VAT", "rounds to cents" and "signs in"
      And the item moves to InReview

    @ac-1
    Scenario: A failure of 3 tests that open-pr finds before its agent session starts no session and no re-run
      Given the run is at open-pr with the item's branch at commit "c0ffee1"
      And CI has already reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      When the cell runs
      Then the factory asked for no re-run on "c0ffee1"
      And no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the findings Green gets name the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"

    @ac-1
    Scenario: A failure of 3 tests on the commit address pushed is charged with no re-run
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser answers the person's thread with a reply and no new commit
      And address pushes the commit "m3rge01"
      And CI reports the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory asked for no re-run on "m3rge01"
      And the item's event log holds no "ci_pending" transition for "m3rge01"
      And exactly 1 attempt in the run says CI failed on "m3rge01"
      And Green's brief names the tests "totals include VAT", "rounds to cents" and "signs in"

    @ac-1
    Scenario: A failure of 3 tests on a fix pushed during PR review is charged with no re-run
      Given the PR reviewer asks for one change on its first review
      And the PR addresser fixes it during PR review with the commit "f1x0001"
      And CI reports the check "ci" failed on the PR addresser's fix "f1x0001" at "https://github.com/acme/widgets/actions/runs/7301", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      When the cell runs
      Then the factory asked for no re-run on "f1x0001"
      And the item's event log holds no "ci_pending" transition for "f1x0001"
      And exactly 1 attempt in the run says CI failed on "f1x0001"

    @ac-1
    Scenario: A second failed check whose log can't be read goes back too, and neither check is re-run
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests                                 |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT, rounds to cents, signs in |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7202 |                                               |
      And the log of the check "e2e" on "c0ffee1" can't be read
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory asked for no re-run on "c0ffee1"
      And exactly 1 attempt in the run says CI failed on "c0ffee1"
      And Green's second brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"
      And Green's second brief names the check "e2e" and "https://github.com/acme/widgets/actions/runs/7202"

    @ac-1
    Scenario: A cancelled check beside a failure of 3 tests isn't charged
      Given these checks report on the PR's first head "c0ffee1":
        | check | status    | url                                               | failing tests                                 |
        | ci    | failed    | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT, rounds to cents, signs in |
        | e2e   | cancelled | https://github.com/acme/widgets/actions/runs/7202 |                                               |
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory asked for no re-run on "c0ffee1"
      And exactly 1 attempt in the run says CI failed on "c0ffee1"
      And Green's second brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"
      And Green's second brief doesn't name the check "e2e"

    @ac-1
    Scenario: While another check still runs the factory charges nothing, and once it has finished every failed check goes back
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      And the check "e2e" is still running on "c0ffee1" when the first claim reads CI on it
      And by the next claim the check "e2e" has failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7202", failing the test "exports split columns"
      When the cell runs
      Then the cell ended its claim while CI on "c0ffee1" was still running
      And no attempt in the run says CI failed on "c0ffee1"
      When the next claim's cell runs from open-pr
      Then the factory asked for no re-run on "c0ffee1" in either claim
      And exactly 1 attempt in the run says CI failed on "c0ffee1"
      And in the next claim Green's first brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"
      And in the next claim Green's first brief names the check "e2e" and "https://github.com/acme/widgets/actions/runs/7202"

  Rule: The tests are counted over all the failed checks on the commit, each test once

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise

    @ac-2
    Scenario Outline: Two failed checks that name 3 different tests between them are both sent back with no re-run, <how>
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | <ci tests>    |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7202 | <e2e tests>   |
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory asked for no re-run on "c0ffee1"
      And exactly 1 attempt in the run says CI failed on "c0ffee1"
      And Green's second brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"
      And Green's second brief names the check "e2e" and "https://github.com/acme/widgets/actions/runs/7202"
      And Green's second brief names the tests "totals include VAT", "rounds to cents" and "signs in"

      Examples:
        | how                  | ci tests                            | e2e tests                 |
        | 2 in one, 1 in other | totals include VAT, rounds to cents | signs in                  |
        | 2 in each, 1 shared  | totals include VAT, rounds to cents | rounds to cents, signs in |

    @ac-3 @regression
    Scenario: Two failed checks that name the same 2 tests are re-run once, and a pass on the re-run counts as green
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests                       |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT, rounds to cents |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7202 | totals include VAT, rounds to cents |
      And the checks "ci" and "e2e" pass when they are re-run on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And the factory re-ran the check "e2e" on "c0ffee1" 1 time
      And no attempt in the run says CI failed on "c0ffee1"
      And the item moves to InReview

  Rule: Below 3 failing tests, the failed checks are still re-run once before anything is charged

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise

    @ac-4 @regression
    Scenario Outline: A lone failed check that names <count> is re-run once, and a pass on the re-run counts as green
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests |
        | lint  | passed | https://github.com/acme/widgets/actions/runs/7200 |               |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | <tests>       |
      And the check "ci" passes when it is re-run on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And no attempt in the run says CI failed on "c0ffee1"
      And Green ran 1 time
      And the item moves to InReview

      Examples:
        | count   | tests                               |
        | 1 test  | totals include VAT                  |
        | 2 tests | totals include VAT, rounds to cents |

    @ac-5 @regression
    Scenario Outline: A failed check whose log <log> adds no test to the 2 another check names, so both are re-run once
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests                       |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT, rounds to cents |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7202 |                                     |
      And the log of the check "e2e" on "c0ffee1" <log>
      And the checks "ci" and "e2e" pass when they are re-run on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And the factory re-ran the check "e2e" on "c0ffee1" 1 time
      And no attempt in the run says CI failed on "c0ffee1"

      Examples:
        | log                   |
        | names no failing test |
        | can't be read         |

    @ac-5 @regression
    Scenario Outline: A lone failed check whose log <log> is re-run once
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", naming no failing test
      And the log of the check "ci" on "c0ffee1" <log>
      And the check "ci" passes when it is re-run on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And no attempt in the run says CI failed on "c0ffee1"

      Examples:
        | log                   |
        | names no failing test |
        | can't be read         |

  Rule: The message of a stage charged with no re-run says the checks weren't re-run and how many tests failed

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise

    @ac-6
    Scenario: The open-pr attempt's message gives the number of tests one check failed
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly 1 attempt in the run says CI failed on "c0ffee1"
      And that attempt's message says the failed checks weren't re-run on "c0ffee1"
      And that attempt's message says 3 tests failed

    @ac-6
    Scenario: The number in the message counts a test that two checks name once
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests                                 |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT, rounds to cents, signs in |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7202 | signs in, exports split columns               |
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly 1 attempt in the run says CI failed on "c0ffee1"
      And that attempt's message says the failed checks weren't re-run on "c0ffee1"
      And that attempt's message says 4 tests failed

  Rule: Green's CI gate re-runs nothing either when its check names 3 or more failing tests, and Green's next attempt gets those tests

    Background:
      Given a run for item 482 whose scenarios were signed off
      And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green pushed "c0ffee1" and ended its claim while CI on it was still running

    @ac-7
    Scenario: The next claim briefs Green with the 3 failing tests and asks for no re-run
      Given CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201"
      And the job log of that run reports the scenarios "Totals include VAT", "Refunds show negative" and "Exports split columns" failing
      When the next claim's cell runs from green
      Then the factory asked for no re-run on "c0ffee1"
      And in the next claim Green's agent ran 1 time
      And Green's brief names the scenarios "Totals include VAT", "Refunds show negative" and "Exports split columns"
      And Green's brief links "https://github.com/acme/widgets/actions/runs/7201"

  Rule: A failure of 3 or more tests is still checked against the base before the item goes back to Green

    Background:
      Given a run for item 482 on base "main" whose scenarios were signed off
      And "origin/main" is at commit "b4se001"
      And CI passes on every commit unless a scenario says otherwise
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT", "rounds to cents" and "signs in"

    @ac-9
    Scenario: 3 tests the base fails too ask the base question, with no re-run and no second Green
      Given CI reports the check "ci" failed on "b4se001" at "https://github.com/acme/widgets/actions/runs/7001", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      When the cell runs
      Then the factory asked for no re-run on "c0ffee1"
      And Green ran 1 time
      And the item moves to NeedsInput
      And the owner is asked exactly 1 question
      And the question says the base fails in the cell
      And the question names the base commit "b4se001"

    @ac-9
    Scenario: 3 tests of which the base fails only 2 are the item's own, and go back to Green with no re-run
      Given CI reports the check "ci" failed on "b4se001" at "https://github.com/acme/widgets/actions/runs/7001", failing the tests "totals include VAT" and "rounds to cents"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory asked for no re-run on "c0ffee1"
      And Green ran 2 times
      And Green's second brief names the test "signs in"
      And the owner is asked no question

  Rule: The worker says at startup that it charges a red CI of 3 or more failing tests with no re-run

    @ac-1
    Scenario: The worker prints one line at startup saying a red CI of 3 or more failing tests is charged with no re-run
      Given the worker's environment sets every setting it needs
      When the worker starts
      Then the worker's output since it started has exactly one line saying a red CI whose failed checks name 3 or more failing tests is charged with no re-run
