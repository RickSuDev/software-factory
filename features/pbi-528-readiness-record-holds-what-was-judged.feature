@pbi-528 @db
Feature: Each readiness check keeps a record of what it judged, and why
  A readiness check judges an item against each line of the repo's `dor.md`, the team's Definition of Ready. Today a
  check that passes keeps only the word "passed", and one that fails keeps only the lines it failed. Nobody can tell
  later what was judged, so the Retro has to work the reasoning out again.
  With this item, each readiness check writes a readiness record that makes sense on its own. It holds:
  - the verdict, "passed" or "failed", as today
  - one criteria entry for each `dor.md` line, with the line's text, its result and the reason
  - each of the item's acceptance criteria as it read when it was checked, with whether it can become a
    Given/When/Then scenario, and why
  - the open questions left when the check ended, which is an empty list when there are none
  A "passed" verdict with no criteria entries is invalid, so it's never saved and never queues the item. The item page
  and the Retro both get the whole record.

  Unless a scenario says otherwise, the repo is "acme/widgets" and its `dor.md` has the two lines in the Background.
  A readiness check is the poller checking the item, with a fake judge that answers as the scenario says. Where a
  scenario leaves part of the answer out, the judge passes every line, finds that every acceptance criterion can become
  a scenario, gives a reason for each, and has no doubts. The board, GitHub, the judge, the Retro agent and the clock
  are fakes. Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in
    And item 51 "Add search" is on the board for the repo "acme/widgets"
    And the Definition of Ready that item 51 is judged against has these lines:
      | line                                     |
      | Every acceptance criterion can be tested |
      | The item fits one Sprint                 |
    And item 51 has these acceptance criteria to judge:
      | acceptance criterion                          |
      | A search for a title lists the matching items |
      | A search with no match says so                |

  Rule: The readiness record holds exactly one criteria entry for each line of the Definition of Ready

    @ac-1
    Scenario: A check that passes every line records each line with its reason
      Given the judge will answer item 51's Definition of Ready lines with:
        | line                                     | result | reason                                  |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees.  |
        | The item fits one Sprint                 | passed | It changes one page and one query.      |
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "passed"
      And item 51's readiness record holds exactly these criteria entries:
        | line                                     | result | reason                                  |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees.  |
        | The item fits one Sprint                 | passed | It changes one page and one query.      |

    @ac-1
    Scenario: A check that fails one line records the line that passed as well
      Given the judge will answer item 51's Definition of Ready lines with:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees. |
        | The item fits one Sprint                 | failed | It also rebuilds the whole index.      |
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "failed"
      And item 51's readiness record holds exactly these criteria entries:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees. |
        | The item fits one Sprint                 | failed | It also rebuilds the whole index.      |

    @ac-1
    Scenario Outline: A Definition of Ready with <n> lines gives <n> criteria entries
      Given the Definition of Ready that item 51 is judged against has <n> lines
      When the poller runs a readiness check on item 51
      Then item 51's readiness record holds exactly <n> criteria entries, one for each line of the Definition of Ready in order
      And each criteria entry in item 51's readiness record has a result of "passed" or "failed" and a reason that isn't empty

      Examples:
        | n |
        | 1 |
        | 5 |

    @ac-1
    Scenario: A line the judge passes without a reason is recorded with a reason that says none was given
      Given the judge will pass the line "The item fits one Sprint" on item 51 and give no reason
      When the poller runs a readiness check on item 51
      Then item 51's readiness record holds exactly 2 criteria entries, one for each line of the Definition of Ready in order
      And the criteria entry for "The item fits one Sprint" in item 51's readiness record is "passed" with a reason that says the judge gave none

    @ac-1
    Scenario: A line the judge leaves out is recorded as failed, with a reason that says it wasn't judged
      Given the judge will leave the line "The item fits one Sprint" out of its answer on item 51
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "failed"
      And item 51's readiness record holds exactly 2 criteria entries, one for each line of the Definition of Ready in order
      And the criteria entry for "The item fits one Sprint" in item 51's readiness record is "failed" with a reason that says it wasn't judged

    @ac-1
    Scenario: A line the judge answers twice is recorded once
      Given the judge will answer the line "The item fits one Sprint" on item 51 twice
      When the poller runs a readiness check on item 51
      Then item 51's readiness record holds exactly 2 criteria entries, one for each line of the Definition of Ready in order

    @ac-1
    Scenario: A check whose answer can't be read records every line as failed for that reason
      Given the judge will answer "I am not sure" on item 51, with no result for any line
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "failed"
      And item 51's readiness record holds exactly 2 criteria entries, one for each line of the Definition of Ready in order
      And each criteria entry in item 51's readiness record is "failed" with a reason that says the judge's answer couldn't be read

    @ac-1
    Scenario: The bug item of a red main, which passes without the judge, still records each line with the reason
      Given item 51 is the bug item the factory filed for a red main, with its body unchanged
      When the poller runs a readiness check on item 51
      Then the judge isn't asked about item 51
      And item 51's readiness record has the verdict "passed"
      And item 51's readiness record holds exactly 2 criteria entries, one for each line of the Definition of Ready in order
      And each criteria entry in item 51's readiness record is "passed" with a reason that says the factory filed the item for a red main

    @ac-1
    Scenario: A second check writes its own record and leaves the first as it was
      Given the judge failed the line "The item fits one Sprint" in item 51's first readiness check because "It also rebuilds the whole index."
      And item 51 was edited after its first readiness check
      When the poller runs a readiness check on item 51
      Then item 51 has 2 readiness records
      And item 51's first readiness record has the verdict "failed" and exactly 2 criteria entries
      And item 51's second readiness record has the verdict "passed" and exactly 2 criteria entries

  Rule: The readiness record lists every acceptance criterion of the item, with whether it can become a scenario and why

    @ac-2
    Scenario: Each acceptance criterion is listed with whether it can become a scenario and the reason
      Given the judge will answer item 51's acceptance criteria with:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
      When the poller runs a readiness check on item 51
      Then item 51's readiness record lists exactly these acceptance criteria:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |

    @ac-2
    Scenario Outline: An item with <k> acceptance criteria has <k> of them in its record
      Given item 51 has <k> acceptance criteria to judge
      When the poller runs a readiness check on item 51
      Then item 51's readiness record lists exactly <k> acceptance criteria, each with the item's own words in order
      And each acceptance criterion in item 51's readiness record says whether it can become a scenario and has a reason that isn't empty

      Examples:
        | k |
        | 1 |
        | 6 |

    @ac-2
    Scenario: An acceptance criterion the judge leaves out is still listed, with a reason that says it wasn't judged
      Given the judge will leave the acceptance criterion "A search with no match says so" out of its answer on item 51
      When the poller runs a readiness check on item 51
      Then item 51's readiness record lists exactly 2 acceptance criteria, each with the item's own words in order
      And the acceptance criterion "A search with no match says so" in item 51's readiness record is marked "no" with a reason that says it wasn't judged

    @ac-2
    Scenario: A check whose answer can't be read still lists every acceptance criterion
      Given the judge will answer "I am not sure" on item 51, with no result for any line
      When the poller runs a readiness check on item 51
      Then item 51's readiness record lists exactly 2 acceptance criteria, each with the item's own words in order
      And each acceptance criterion in item 51's readiness record is marked "no" with a reason that says the judge's answer couldn't be read

    @ac-2
    Scenario: The bug item of a red main, which passes without the judge, still lists every acceptance criterion
      Given item 51 is the bug item the factory filed for a red main, with its body unchanged
      When the poller runs a readiness check on item 51
      Then item 51's readiness record lists every acceptance criterion of the bug item, each with the item's own words in order
      And each acceptance criterion in item 51's readiness record is marked "yes" with a reason that says the factory filed the item for a red main

    @ac-2
    Scenario: A record keeps the acceptance criteria as they read when they were checked
      Given the poller ran a readiness check on item 51 that failed the line "The item fits one Sprint"
      And the acceptance criterion "A search with no match says so" of item 51 was then edited to "A search with no match shows No results"
      When the poller runs a readiness check on item 51
      Then item 51's first readiness record lists the acceptance criterion "A search with no match says so"
      And item 51's second readiness record lists the acceptance criterion "A search with no match shows No results"
      And item 51's second readiness record doesn't list the acceptance criterion "A search with no match says so"

  Rule: A check that ends with no doubts records an explicit empty list of open questions

    @ac-3
    Scenario: A passed check with no doubts records an empty list
      Given the judge will have no doubts left about item 51
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "passed"
      And item 51's readiness record has an open questions field that is an empty list

    @ac-3
    Scenario: A failed check with no doubts records an empty list too
      Given the judge will fail the line "The item fits one Sprint" on item 51 because "It also rebuilds the whole index."
      And the judge will have no doubts left about item 51
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "failed"
      And item 51's readiness record has an open questions field that is an empty list

  Rule: Each doubt left when a check ends is an entry in the open questions

    @ac-4
    Scenario: A passed check records each doubt it ended with
      Given the judge will have these doubts left about item 51:
        | doubt                                  |
        | Should a search look at closed items?  |
        | How many matches fit on one page?      |
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "passed"
      And item 51's readiness record holds exactly these open questions:
        | doubt                                  |
        | Should a search look at closed items?  |
        | How many matches fit on one page?      |

    @ac-4
    Scenario: A failed check records its doubt beside the line it failed
      Given the judge will fail the line "The item fits one Sprint" on item 51 because "It also rebuilds the whole index."
      And the judge will have these doubts left about item 51:
        | doubt                                  |
        | Does the index have to be rebuilt now? |
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "failed"
      And item 51's readiness record holds exactly these open questions:
        | doubt                                  |
        | Does the index have to be rebuilt now? |

  Rule: A passed verdict with no criteria entries is never saved and never queues the item

    @ac-5
    Scenario: Saving a passed record with no criteria entries is rejected
      Given item 51 is waiting for its readiness check
      When the factory tries to save a readiness record for item 51 with the verdict "passed" and no criteria entries
      Then the save is rejected with a reason that says a passed record needs its criteria entries
      And item 51 has no readiness record
      And item 51 isn't Queued

    @ac-5
    Scenario: An item whose check passes with nothing judged isn't queued
      Given the Definition of Ready that item 51 is judged against has no lines
      When the poller runs a readiness check on item 51
      Then item 51 isn't Queued
      And item 51 has no readiness record with the verdict "passed"

    @ac-5
    Scenario: An item whose passed record holds its criteria entries is queued
      When the poller runs a readiness check on item 51
      Then item 51's readiness record has the verdict "passed"
      And item 51's readiness record holds exactly 2 criteria entries, one for each line of the Definition of Ready in order
      And item 51 has moved to Queued

  Rule: The item page shows the whole readiness record

    @ac-6
    Scenario: The item page shows the verdict, every criteria entry, every acceptance criterion and the open questions
      Given item 51 has a stored readiness record with the verdict "failed" and these criteria entries:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees. |
        | The item fits one Sprint                 | failed | It also rebuilds the whole index.      |
      And that readiness record lists these acceptance criteria:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
      And that readiness record holds these open questions:
        | doubt                                 |
        | Should a search look at closed items? |
      When the operator opens item 51's item page
      Then the item page shows that readiness record's verdict as "Failed"
      And the item page shows each criteria entry of that readiness record with its line, result and reason
      And the item page shows each acceptance criterion of that readiness record with whether it can become a scenario and the reason
      And the item page shows the open question "Should a search look at closed items?" in that readiness record

    @ac-6
    Scenario: The item page shows the lines a passed check judged, and says it left no open questions
      Given item 51 has a stored readiness record with the verdict "passed" and these criteria entries:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees. |
        | The item fits one Sprint                 | passed | It changes one page and one query.     |
      And that readiness record holds no open questions
      When the operator opens item 51's item page
      Then the item page shows that readiness record's verdict as "Passed"
      And the item page shows each criteria entry of that readiness record with its line, result and reason
      And the item page says that readiness record has no open questions

    @ac-6
    Scenario: The item page shows the record of each check apart from the others
      Given item 51 has a stored readiness record from "2026-12-20 09:00" UTC that failed "The item fits one Sprint" because "It also rebuilds the whole index."
      And item 51 has a stored readiness record from "2026-12-20 10:00" UTC that passed "The item fits one Sprint" because "It changes one page and one query."
      When the operator opens item 51's item page
      Then the readiness record from "2026-12-20 09:00" on the item page shows "The item fits one Sprint" as "failed" because "It also rebuilds the whole index."
      And the readiness record from "2026-12-20 10:00" on the item page shows "The item fits one Sprint" as "passed" because "It changes one page and one query."

    @ac-6
    Scenario: A check from before records were kept says on the item page that what it judged wasn't recorded
      Given item 51 has a passed readiness check from before the factory kept what a check judged
      When the operator opens item 51's item page
      Then the item page shows that older readiness check's verdict as "Passed"
      And the item page says that what the older readiness check judged wasn't recorded

  Rule: The Retro reads the whole readiness record

    @ac-7
    Scenario: The Retro's inputs hold the verdict, every criteria entry, every acceptance criterion and the open questions
      Given item 51 has a stored readiness record with the verdict "passed" and these criteria entries:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees. |
        | The item fits one Sprint                 | passed | It changes one page and one query.     |
      And that readiness record lists these acceptance criteria:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
      And that readiness record holds these open questions:
        | doubt                                 |
        | Should a search look at closed items? |
      When item 51 closes as Done and the factory runs its Retro
      Then the Retro's inputs hold that readiness record's verdict "passed"
      And the Retro's inputs hold each criteria entry of that readiness record with its line, result and reason
      And the Retro's inputs hold each acceptance criterion of that readiness record with whether it can become a scenario and the reason
      And the Retro's inputs hold the open question "Should a search look at closed items?"

    @ac-7
    Scenario: The Retro's inputs say when a readiness record has no open questions
      Given item 51 has a stored readiness record with the verdict "passed" and these criteria entries:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Both criteria name what the user sees. |
      And that readiness record holds no open questions
      When item 51 closes as Done and the factory runs its Retro
      Then the Retro's inputs say that readiness record has no open questions

    @ac-7
    Scenario: A long readiness record reaches the Retro without being cut
      Given item 51 has a stored readiness record with 8 criteria entries and 12 acceptance criteria, each with a reason of 300 characters
      When item 51 closes as Done and the factory runs its Retro
      Then the Retro's inputs hold each criteria entry of that readiness record with its line, result and reason
      And the Retro's inputs hold each acceptance criterion of that readiness record with whether it can become a scenario and the reason

    @ac-7
    Scenario: The Retro's inputs say when an older check didn't record what it judged
      Given item 51 has a passed readiness check from before the factory kept what a check judged
      When item 51 closes as Done and the factory runs its Retro
      Then the Retro's inputs say that what the older readiness check judged wasn't recorded
