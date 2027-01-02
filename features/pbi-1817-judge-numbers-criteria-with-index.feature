@pbi-1817 @db
Feature: Readiness reads a judge's answer on an acceptance criterion as that, even when it's numbered like a Definition of Ready line
  The readiness judge gives two kinds of numbered answers. An answer on a line of the repo's `dor.md`, the team's
  Definition of Ready, holds `index`, the line's number, and a `status`. An answer on one of the item's acceptance
  criteria holds `criterion`, its number, and `scenario`, which is true or false. The judge sometimes writes `index` in
  place of `criterion`. Today the factory then reads the answer on acceptance criterion 1 as a second answer on
  `dor.md` line 1, one with no status. So a good item fails with "invalid status undefined" and waits in NotReady.
  With this item, an answer that holds `scenario` as true or false is always about an acceptance criterion and never
  about a `dor.md` line. When it has no `criterion`, its `index` gives the acceptance criterion's number. The check
  stays as strict as it was: a `dor.md` line with no answer, or with a status the factory doesn't know, still fails.
  When a line gets an answer with no valid status, the worker's log keeps the judge's reply, with credentials removed.

  A readiness check is the poller checking the item, with a fake judge that answers as the scenario says. Where a
  scenario leaves part of the answer out, the judge passes every `dor.md` line, finds that every acceptance criterion
  can become a scenario, gives a reason for each, numbers each kind of answer as the factory asks, and raises no flag
  and no doubt. The board, GitHub and the judge are fakes. Every scenario needs Postgres, which each test starts for
  itself, so cells and CI both run them.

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
      | An empty search lists every item              |

  Rule: An answer on an acceptance criterion never counts as an answer on a Definition of Ready line

    @ac-1
    Scenario: Every line passes with the judge's reason when the acceptance criteria are numbered with index
      Given the judge will answer item 51's Definition of Ready lines with:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Each criterion names what a user sees. |
        | The item fits one Sprint                 | passed | It changes one page and one query.     |
      And the judge will number item 51's acceptance criteria with "index" in place of "criterion"
      When the poller runs a readiness check on item 51
      Then item 51's readiness record holds exactly these criteria entries:
        | line                                     | result | reason                                 |
        | Every acceptance criterion can be tested | passed | Each criterion names what a user sees. |
        | The item fits one Sprint                 | passed | It changes one page and one query.     |
      And item 51's readiness record has the verdict "passed"
      And item 51 has moved to Queued

    @ac-3
    Scenario: No line fails because an acceptance criterion numbered with index can't become a scenario
      Given the judge will answer item 51's acceptance criteria with:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
        | An empty search lists every item              | yes                   | A test can count the items.          |
      And the judge will number item 51's acceptance criteria with "index" in place of "criterion"
      When the poller runs a readiness check on item 51
      Then each criteria entry in item 51's readiness record is "passed"
      And item 51's readiness record has the verdict "passed"

    @ac-3
    Scenario: No line fails because an answer on an acceptance criterion also holds the status "failed"
      Given the judge will answer item 51's acceptance criteria with:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
        | An empty search lists every item              | yes                   | A test can count the items.          |
      And the judge will number item 51's acceptance criteria with "index" in place of "criterion"
      And the judge will add the status "failed" to its answer on the acceptance criterion "A search with no match says so" of item 51
      When the poller runs a readiness check on item 51
      Then each criteria entry in item 51's readiness record is "passed"
      And item 51's readiness record has the verdict "passed"

  Rule: The readiness record holds the judge's own answer on each acceptance criterion, whichever way it's numbered

    @ac-2
    Scenario: Acceptance criteria numbered with index are recorded with the judge's answers and reasons
      Given the judge will answer item 51's acceptance criteria with:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
        | An empty search lists every item              | yes                   | A test can count the items.          |
      And the judge will number item 51's acceptance criteria with "index" in place of "criterion"
      When the poller runs a readiness check on item 51
      Then item 51's readiness record lists exactly these acceptance criteria:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
        | An empty search lists every item              | yes                   | A test can count the items.          |

    @ac-1 @ac-2
    Scenario: An answer that holds both numbers is about the acceptance criterion that criterion names
      Given the judge will answer item 51's acceptance criteria with these numbers:
        | criterion | index | can become a scenario | reason                               |
        | 1         | 3     | yes                   | A test can search and read the list. |
        | 2         | 1     | no                    | It doesn't say what the page shows.  |
        | 3         | 2     | yes                   | A test can count the items.          |
      When the poller runs a readiness check on item 51
      Then each criteria entry in item 51's readiness record is "passed"
      And item 51's readiness record lists exactly these acceptance criteria:
        | acceptance criterion                          | can become a scenario | reason                               |
        | A search for a title lists the matching items | yes                   | A test can search and read the list. |
        | A search with no match says so                | no                    | It doesn't say what the page shows.  |
        | An empty search lists every item              | yes                   | A test can count the items.          |

  Rule: A Definition of Ready line whose answer has no valid status still fails

    @ac-4 @regression
    Scenario Outline: A line fails when its only answer has no valid status
      Given the judge's answer on the line "The item fits one Sprint" of item 51 <answer>
      When the poller runs a readiness check on item 51
      Then the criteria entry for "The item fits one Sprint" in item 51's readiness record is "failed"
      And the criteria entry for "Every acceptance criterion can be tested" in item 51's readiness record is "passed"
      And item 51's readiness record has the verdict "failed"
      And item 51 isn't Queued

      Examples:
        | answer                                                      |
        | has no status and no scenario                               |
        | has the status "maybe" and no scenario                      |
        | has no status and a scenario that is neither true nor false |

    @ac-4 @regression
    Scenario: A line fails when one answer passes it and another has no status and no scenario
      Given the judge will pass the line "The item fits one Sprint" on item 51 and then answer it again with no status and no scenario
      When the poller runs a readiness check on item 51
      Then the criteria entry for "The item fits one Sprint" in item 51's readiness record is "failed"
      And item 51's readiness record has the verdict "failed"
      And item 51 isn't Queued

  Rule: A Definition of Ready line with no answer still fails

    @ac-5 @regression
    Scenario: A line the judge leaves out fails when the acceptance criteria are numbered with criterion
      Given the judge will leave the line "The item fits one Sprint" out of its answer on item 51
      And the judge will number item 51's acceptance criteria with "criterion"
      When the poller runs a readiness check on item 51
      Then the criteria entry for "The item fits one Sprint" in item 51's readiness record is "failed" with a reason that says it wasn't judged
      And item 51's readiness record has the verdict "failed"
      And item 51 isn't Queued

    @ac-5
    Scenario: An acceptance criterion numbered with index doesn't stand in for the line the judge left out
      Given the judge will leave the line "The item fits one Sprint" out of its answer on item 51
      And the judge will number item 51's acceptance criteria with "index" in place of "criterion"
      When the poller runs a readiness check on item 51
      Then the criteria entry for "The item fits one Sprint" in item 51's readiness record is "failed" with a reason that says it wasn't judged
      And the criteria entry for "Every acceptance criterion can be tested" in item 51's readiness record is "passed"
      And item 51's readiness record has the verdict "failed"
      And item 51 isn't Queued

  Rule: The worker's log keeps the judge's reply when a Definition of Ready line's answer has no valid status

    @ac-6
    Scenario Outline: The log holds the judge's whole reply
      Given the judge's answer on the line "The item fits one Sprint" of item 51 <answer>
      When the poller runs a readiness check on item 51
      Then the worker's log holds the judge's whole reply on item 51 as the judge wrote it

      Examples:
        | answer                                 |
        | has no status and no scenario          |
        | has the status "maybe" and no scenario |

    @ac-6
    Scenario Outline: The log holds the reply with a credential in it removed
      Given the judge's answer on the line "The item fits one Sprint" of item 51 has no status and no scenario
      And the judge's reason for the line "Every acceptance criterion can be tested" of item 51 quotes <credential>
      When the poller runs a readiness check on item 51
      Then the worker's log holds the judge's reply on item 51 with "[removed]" in place of the credential
      And the credential appears nowhere in the worker's log

      Examples:
        | credential            |
        | a GitHub token        |
        | an Anthropic API key  |
        | a URL with a password |

    @ac-6 @regression
    Scenario Outline: The log doesn't hold the reply when every line's answer has a valid status
      Given the judge's answer on the line "The item fits one Sprint" of item 51 has the status <status>
      When the poller runs a readiness check on item 51
      Then item 51's readiness record holds exactly 2 criteria entries, one for each line of the Definition of Ready in order
      And the judge's reply on item 51 appears nowhere in the worker's log

      Examples:
        | status   |
        | "passed" |
        | "failed" |

  Rule: An item turned away before this change is checked again without an edit

    @ac-7
    Scenario: A NotReady item last checked before this change is checked again on the next poll
      Given item 51 is in NotReady, and its last readiness check ran at readiness version 10, the one before this change
      And neither item 51 nor the repo's readiness files changed since that check
      And the judge will number item 51's acceptance criteria with "index" in place of "criterion"
      When the factory next polls the board
      Then the judge was asked about item 51 once since that check
      And item 51 has moved to Queued
