@pbi-1217
Feature: An address attempt on carried findings records what its PR addresser spent, and a cost of zero beside used tokens is logged
  An address attempt that carries findings from an earlier attempt runs the PR addresser on them (#980). Attempt 2 of
  address for #980 used 58179 input tokens, and its cost was recorded as $0. An agent call normally ends with a result
  that gives its tokens and its cost. A call that ends before that result, because its time limit passed, its process
  died, the cell cut it off or the factory stopped it, still counts the tokens its messages reported, but today counts
  no cost for them.
  With this item, such a call is charged a cost worked out from the tokens it reported, at its model's prices, whether
  the attempt passes, fails or is stopped. A call that gives its result is charged the cost in that result, as today.
  The cell API also logs a line when a finished attempt is reported with tokens used and a cost of zero, so a mistake
  of this kind shows.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. The others run
  the cell against a fake control plane, a fake agent, a fake judge and a fake repo host. In those, what an attempt
  records is what the cell reports for it, and "no final result" means the call's messages give its tokens and no
  message gives its cost.

  Rule: An address attempt on carried findings, with no trusted comment waiting, records its PR addresser's tokens and their cost

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And CI passes on every commit unless a scenario says otherwise
      And the repo's Definition of Done has these lines:
        | line | text                                               |
        | 1    | Tests pass. `run: npm test`                        |
        | 3    | The spec describes any behaviour this change adds. |
      And line 1's command passes in the checkout
      And address may retry 2 times
      And the judge's calls use no tokens and cost nothing
      And address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And no trusted review text waits on the run's PR 57
      And the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review

    @ac-1 @regression
    Scenario: A call that gives its final result is charged the tokens and the cost in that result
      Given the PR addresser's call in address's second attempt gives its final result, with 58179 tokens in, 1200 tokens out and a cost of $0.42
      When the cell runs
      Then address's second attempt ends passed
      And address's second attempt records 58179 tokens in and 1200 tokens out
      And address's second attempt records a cost of $0.42

    @ac-1
    Scenario Outline: A call that ends with no final result because <reason> is charged for the tokens it reported
      Given the PR addresser's call in address's second attempt reports 58179 tokens in and 1200 tokens out, then ends with no final result because <reason>
      When the cell runs
      Then address's second attempt ends failed
      And address's second attempt records 58179 tokens in and 1200 tokens out
      And address's second attempt records a cost above zero

      Examples:
        | reason                          |
        | the stage's time limit passed   |
        | the agent's process ended early |

    @ac-1
    Scenario: An attempt the factory stops while its PR addresser works is charged for the tokens used so far
      Given the PR addresser's call in address's second attempt reports 58179 tokens in and 1200 tokens out, then is still working when the factory tells the cell to stop
      When the cell runs
      Then address's second attempt ends stopped
      And address's second attempt records 58179 tokens in and 1200 tokens out
      And address's second attempt records a cost above zero

    @ac-1
    Scenario: Twice the tokens cost twice as much
      Given the PR addresser's call in address's second attempt reports 10000 tokens in and 500 tokens out, then ends with no final result because the agent's process ended early
      And the PR addresser's call in address's third attempt reports 20000 tokens in and 1000 tokens out, then ends with no final result because the agent's process ended early
      When the cell runs
      Then address's second attempt records a cost above zero
      And address's third attempt records twice the cost of address's second attempt

    @ac-1
    Scenario: Tokens read from the prompt cache cost less than the same number of new tokens
      Given the PR addresser's call in address's second attempt reports 20000 tokens in, none of them from the prompt cache, and 500 tokens out, then ends with no final result because the agent's process ended early
      And the PR addresser's call in address's third attempt reports 20000 tokens in, all of them from the prompt cache, and 500 tokens out, then ends with no final result because the agent's process ended early
      When the cell runs
      Then address's third attempt records a cost above zero
      And address's third attempt records a lower cost than address's second attempt

  Rule: An address attempt that carries findings and also answers open review threads records its cost the same way

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And CI passes on every commit unless a scenario says otherwise
      And the repo's Definition of Done has these lines:
        | line | text                                               |
        | 1    | Tests pass. `run: npm test`                        |
        | 3    | The spec describes any behaviour this change adds. |
      And line 1's command passes in the checkout
      And address may retry 2 times
      And the judge's calls use no tokens and cost nothing
      And address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread and the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review

    @ac-2 @regression
    Scenario: With a thread to answer, a call that gives its final result is charged the cost in that result
      Given the PR addresser's call in address's second attempt gives its final result, with 58179 tokens in, 1200 tokens out and a cost of $0.42
      When the cell runs
      Then address's second attempt ends passed
      And address's second attempt records a cost of $0.42

    @ac-2
    Scenario: With a thread to answer, a call that ends with no final result is charged for the tokens it reported
      Given the PR addresser's call in address's second attempt reports 58179 tokens in and 1200 tokens out, then ends with no final result because the agent's process ended early
      When the cell runs
      Then the PR addresser's brief in address's second attempt holds "Why not use the tax table?"
      And address's second attempt records 58179 tokens in and 1200 tokens out
      And address's second attempt records a cost above zero

  Rule: An address attempt that fails because its Definition of Done line still fails at its head records all its PR addresser spent

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And CI passes on every commit unless a scenario says otherwise
      And the repo's Definition of Done has these lines:
        | line | text                                               |
        | 1    | Tests pass. `run: npm test`                        |
        | 3    | The spec describes any behaviour this change adds. |
      And line 1's command passes in the checkout
      And address may retry 2 times
      And the judge's calls use no tokens and cost nothing
      And address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And no trusted review text waits on the run's PR 57
      And the PR addresser commits a change that leaves the spec as it was
      And on every ask about line 3 the judge answers "failed" with the reason "the spec still doesn't mention the retry"

    @ac-3 @regression
    Scenario: The line still fails after a call that gave its final result
      Given the PR addresser's call in address's second attempt gives its final result, with 58179 tokens in, 1200 tokens out and a cost of $0.42
      When the cell runs
      Then address's second attempt ends failed
      And address's second attempt's findings name Definition of Done line 3
      And address's second attempt records 58179 tokens in and 1200 tokens out
      And address's second attempt records a cost of $0.42

    # The cell runs a test run the agent sends to the background, and hands the agent its result in a second call. When
    # the first call is still going well after the test run ended, the cell cuts it off.
    @ac-3
    Scenario: The line still fails after a call the cell cut off and a second call that gave its final result
      Given the PR addresser's first call in address's second attempt reports 40000 tokens in and 900 tokens out, and the cell cuts it off with no final result after its background test run ended
      And the PR addresser's next call in address's second attempt gives its final result, with 12000 tokens in, 300 tokens out and a cost of $0.10
      When the cell runs
      Then address's second attempt ends failed
      And address's second attempt's findings name Definition of Done line 3
      And address's second attempt records 52000 tokens in and 1200 tokens out
      And address's second attempt records a cost above $0.10

  Rule: The cell API logs one line for a finished attempt that used tokens and is reported with a cost of zero

    Background:
      Given item 482's run is in progress in a cell that reports to the cell API

    @ac-4 @db
    Scenario Outline: A <status> attempt with tokens used and a cost of zero is logged once, and still recorded
      When the cell reports address attempt 2 as "<status>" with 58179 tokens in, 1200 tokens out and a cost of $0
      Then the cell API logs exactly 1 line about an attempt with tokens and no cost
      And that line about tokens and no cost names item 482's run id, the stage "address" and attempt 2
      And the stage run of address attempt 2 holds 58179 tokens in, 1200 tokens out and a cost of $0

      Examples:
        | status  |
        | passed  |
        | failed  |
        | stopped |

    @ac-4 @db
    Scenario: An attempt of another stage is logged under its own name
      When the cell reports green attempt 1 as "failed" with 900 tokens in, 40 tokens out and a cost of $0
      Then the cell API logs exactly 1 line about an attempt with tokens and no cost
      And that line about tokens and no cost names item 482's run id, the stage "green" and attempt 1

    @ac-4 @db
    Scenario: An attempt with only output tokens and a cost of zero is logged too
      When the cell reports address attempt 2 as "failed" with 0 tokens in, 40 tokens out and a cost of $0
      Then the cell API logs exactly 1 line about an attempt with tokens and no cost

    @ac-4 @db @regression
    Scenario: An attempt reported with tokens and a cost above zero is not logged
      When the cell reports address attempt 2 as "failed" with 58179 tokens in, 1200 tokens out and a cost of $0.42
      Then the cell API logs no line about an attempt with tokens and no cost
      And the stage run of address attempt 2 holds 58179 tokens in, 1200 tokens out and a cost of $0.42

  Rule: An address attempt that runs no agent records no tokens and no cost, and nothing is logged about it

    @ac-5 @regression
    Scenario: With nothing carried and no trusted comment, the attempt records zero tokens and a cost of zero
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And CI passes on every commit unless a scenario says otherwise
      And the repo's Definition of Done has these lines:
        | line | text                        |
        | 1    | Tests pass. `run: npm test` |
      And line 1's command passes in the checkout
      And no trusted review text waits on the run's PR 57
      And address's attempt carries no finding from an earlier attempt
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser never ran
      And address's first attempt ends passed
      And address's first attempt records 0 tokens in and 0 tokens out
      And address's first attempt records a cost of $0

    @ac-5 @db @regression
    Scenario: The cell API logs nothing about a finished attempt with no tokens and no cost
      Given item 482's run is in progress in a cell that reports to the cell API
      When the cell reports address attempt 1 as "passed" with 0 tokens in, 0 tokens out and a cost of $0
      Then the cell API logs no line about an attempt with tokens and no cost
      And the stage run of address attempt 1 holds 0 tokens in, 0 tokens out and a cost of $0

  Rule: The worker says as it starts that a finished attempt with tokens and no cost is logged

    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that the cell API logs a finished attempt that used tokens and has a cost of zero
      And that line ends with "(#1217)"
