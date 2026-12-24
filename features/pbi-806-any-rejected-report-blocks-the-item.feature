@pbi-806
Feature: Any report the cell API turns down with a 4xx fails the attempt and blocks the item, not just a turned-down stage report
  A cell tells the cell API what it did through its reports: each attempt's stage reports, the ci_pending report
  of an attempt that ends its claim on running CI, Green's gate-run report, the Definition of Done verdicts, the
  item's transitions, the PR it opened, and the rest. PBI 784 made one of them safe: when the cell API turns an
  attempt's stage report down with 400, the cell reports the attempt failed and blocks the item, so the item stops
  holding its WIP slot. Any other report turned down, or any 4xx other than 400, still fails the attempt like any
  other error. The cell may then send the same report again and get the same answer, and the item can sit
  InProgress until its lease runs out.
  With this item, every report method in the cell API client hands a 4xx answer to one shared rejected-report
  handler. A 409 is still a lost lease: the cell stops and asks nothing. Any other 4xx means the report is wrong as
  sent. The cell sends it no second time, reports the attempt failed and blocks the item with a question. The
  question names the report, the status the cell API answered, and the cell API's reason, quoted in quotation
  marks. When the failed-attempt report or the block is turned down as well, the cell logs each refusal with its
  route, the run id, the status and the reason, and exits with a non-zero code instead of crashing. A 503 is still
  retried after 10, 20, 40 and 80 seconds, and opens no question.
  In every scenario the cell runs item 482's run. Scenarios tagged @db need Postgres, which each test starts for
  itself, so cells and CI both run them. In those the board, GitHub and the cells are fakes. The rest run the cell
  engine, or the cell API client, against a fake control plane, a fake agent, a fake repo host and a fake clock,
  so cells run them all.

  Rule: A stage report turned down with 400 fails the attempt, and the item moves to NeedsInput with a question quoting the reason

    Background:
      Given a run for item 482 whose scenarios were signed off

    @ac-1
    Scenario: Red's passed report turned down with 400 fails the attempt and asks a question quoting the reason
      Given the cell API answers Red's passed report with 400 and the reason "tokensIn must be a whole number of 0 or more"
      When the cell runs
      Then red attempt 1 is reported failed
      And the item moves to NeedsInput
      And the owner is asked exactly 1 question
      And the question names red attempt 1's passed report
      And the question names the status 400
      And the question quotes the reason "tokensIn must be a whole number of 0 or more"
      And the cell sent Red's passed report 1 time

    @ac-1
    Scenario: The failed attempt's report says why it failed, quoting the reason
      Given the cell API answers Red's passed report with 400 and the reason "tokensIn must be a whole number of 0 or more"
      When the cell runs
      Then red attempt 1's failure reason quotes the reason "tokensIn must be a whole number of 0 or more"

    @ac-1
    Scenario: A reason the cell API gives as plain text, not JSON, is quoted as it came
      Given the cell API answers Red's passed report with 400 and the plain-text body "bad stage report"
      When the cell runs
      Then the item moves to NeedsInput
      And the question quotes the reason "bad stage report"

    @ac-1 @db
    Scenario: The item gives up its WIP slot at the next scheduler tick, well before its lease would run out
      Given the control plane is running with a fake board
      And the factory has 1 WIP slot
      And item "A" is InProgress at red in a cell, leased until "2026-11-06T10:05:00Z", holding the only WIP slot
      And item "B" is Queued and next in line
      And the cell API turns down the cell's passed red report with 400 and the reason "tokensIn must be a whole number of 0 or more"
      When Red's attempt passes at "2026-11-06T10:00:00Z"
      And the scheduler ticks once at "2026-11-06T10:00:30Z"
      Then item "A" is "NeedsInput"
      And item "A"'s question quotes the reason "tokensIn must be a whole number of 0 or more"
      And item "B" is "InProgress"

  Rule: A ci_pending report turned down with 400 fails the attempt, and the question names the ci_pending report, the status and the reason

    Background:
      Given a run for item 482 whose scenarios were signed off
      And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's fix is at commit "c0ffee1"
      And the check "ci" is still running on "c0ffee1" when Green's gate reads CI on it

    @ac-2
    Scenario: The stopped attempt's ci_pending report is turned down with 400
      Given the cell API answers the green attempt's ci_pending report with 400 and the reason "ciPending.since must be an ISO time"
      When the cell runs
      Then the cell ended its claim while CI on "c0ffee1" was still running
      And green attempt 1 is reported failed
      And the item moves to NeedsInput
      And the owner is asked exactly 1 question
      And the question names the ci_pending report
      And the question names the status 400
      And the question quotes the reason "ciPending.since must be an ISO time"

    @ac-2 @regression
    Scenario: The turned-down ci_pending report is sent only once
      Given the cell API answers the green attempt's ci_pending report with 400 and the reason "ciPending.since must be an ISO time"
      When the cell runs
      Then the cell sent the green attempt's ci_pending report 1 time

  Rule: At the end of Green, a gate-run or Definition of Done verdicts report turned down with a 4xx other than 409 is sent once, fails the attempt and blocks the item

    Background:
      Given a run for item 482 whose scenarios were signed off
      And the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"
      And Green's gate passes on commit "c0ffee1"

    @ac-3
    Scenario Outline: Green's gate-run report answered with <status> blocks the item with a question naming the report and the status
      Given the cell API answers Green's gate-run report with <status> and the reason "<reason>"
      When the cell runs
      Then the cell sent Green's gate-run report 1 time
      And green attempt 1 is reported failed
      And the item moves to NeedsInput
      And the owner is asked exactly 1 question
      And the question names the gate-run report
      And the question names the status <status>
      And the question quotes the reason "<reason>"

      Examples:
        | status | reason                              |
        | 400    | gateRun.sha must be a commit        |
        | 403    | this run may not report a gate run  |
        | 404    | no open green attempt for this run  |
        | 422    | gateRun names no command            |

    @ac-3
    Scenario Outline: The Definition of Done verdicts report answered with <status> blocks the item with a question naming the report and the status
      Given the cell API answers the Definition of Done verdicts report with <status> and the reason "<reason>"
      When the cell runs
      Then the cell sent the Definition of Done verdicts report 1 time
      And green attempt 1 is reported failed
      And the item moves to NeedsInput
      And the owner is asked exactly 1 question
      And the question names the Definition of Done verdicts report
      And the question names the status <status>
      And the question quotes the reason "<reason>"

      Examples:
        | status | reason                                   |
        | 400    | verdicts must name each line of dod.md   |
        | 403    | this run may not report policy results   |
        | 404    | no open green attempt for this run       |
        | 422    | checkedSha is not on the run's branch    |

    @ac-3
    Scenario: A turned-down gate-run report starts no further Green try
      Given Green may try 3 times in this run
      And the cell API answers Green's gate-run report with 422 and the reason "gateRun names no command"
      When the cell runs
      Then the agent ran Green 1 time
      And no stage after Green ran

  Rule: A report answered with 409 is a lost lease, as before, and opens no question

    Background:
      Given a run for item 482 whose scenarios were signed off

    @ac-4 @regression
    Scenario Outline: The <report> answered with 409 stops the cell and asks nothing
      Given the cell API answers <report> with 409
      When the cell runs
      Then the cell stops as one that lost its lease
      And the cell makes no further call to the cell API
      And the owner is asked no question
      And the item is not blocked by the cell

      Examples:
        | report                                 |
        | Red's passed report                    |
        | the green attempt's ci_pending report  |
        | Green's gate-run report                |
        | the Definition of Done verdicts report |

  Rule: When the failed-attempt report or the block is turned down too, the cell logs each refusal and exits with a non-zero code, without an unhandled exception

    Background:
      Given a run for item 482 whose scenarios were signed off
      And the cell API answers Red's passed report with 400 and the reason "tokensIn must be a whole number of 0 or more"

    @ac-5
    Scenario: The failed-attempt report is turned down too
      Given the cell API answers red attempt 1's failed report with 400 and the reason "failureReason is too long"
      When the cell's process runs
      Then the cell's process exits with a non-zero code
      And the cell's process raised no unhandled exception
      And the log has a refusal line naming the route "POST /stage", item 482's run id, the status 400 and the reason "tokensIn must be a whole number of 0 or more"
      And the log has a refusal line naming the route "POST /stage", item 482's run id, the status 400 and the reason "failureReason is too long"

    @ac-5
    Scenario: The block is turned down too
      Given the cell API answers the cell's block with 400 and the reason "question body is too long"
      When the cell's process runs
      Then the cell's process exits with a non-zero code
      And the cell's process raised no unhandled exception
      And the log has a refusal line naming the route "POST /stage", item 482's run id, the status 400 and the reason "tokensIn must be a whole number of 0 or more"
      And the log has a refusal line naming the route "POST /transition", item 482's run id, the status 400 and the reason "question body is too long"

    @ac-5
    Scenario: Both the failed-attempt report and the block are turned down
      Given the cell API answers red attempt 1's failed report with 400 and the reason "failureReason is too long"
      And the cell API answers the cell's block with 422 and the reason "question body is too long"
      When the cell's process runs
      Then the cell's process exits with a non-zero code
      And the cell's process raised no unhandled exception
      And the log has exactly 3 refusal lines
      And the log has a refusal line naming the route "POST /stage", item 482's run id, the status 400 and the reason "failureReason is too long"
      And the log has a refusal line naming the route "POST /transition", item 482's run id, the status 422 and the reason "question body is too long"

  Rule: Every report method in the cell API client hands a 4xx answer to the shared rejected-report handler, and the unit suite catches one that doesn't

    @ac-6
    Scenario Outline: The client's <report> answered with <status> goes through the shared rejected-report handler
      Given the cell API answers "<route>" with <status> and the reason "not as sent"
      When the cell API client sends the <report>
      Then the client sent it 1 time
      And the shared rejected-report handler got the route "<route>", the status <status> and the reason "not as sent"

      Examples:
        | report                      | route                | status |
        | stage report                | POST /stage          | 400    |
        | stage report                | POST /stage          | 422    |
        | transition                  | POST /transition     | 403    |
        | Definition of Done verdicts | POST /policy-results | 422    |
        | PR it opened                | POST /pr             | 404    |
        | release of its claim        | POST /release        | 400    |
        | SOP move                    | POST /sop-move       | 422    |

    @ac-6
    Scenario: The unit suite fails when a report method turns its 4xx down on its own
      Given a copy of the cell API client whose transition handles a 4xx answer on its own, not through the shared rejected-report handler
      When the unit suite runs against that copy
      Then a test fails
      And the failing test names the transition

    @ac-6
    Scenario: The unit suite passes on the client as it is
      When the unit suite runs against the cell API client
      Then every test of the shared rejected-report handler passes
      And the suite has a test answering each report method with a 4xx

  Rule: A report answered with 503 is retried after 10, 20, 40 and 80 seconds, as before, and opens no question

    Background:
      Given a run for item 482 whose scenarios were signed off

    @ac-7 @regression
    Scenario Outline: The <report> answered 503 the first four times is retried, and the run goes on
      Given the cell API answers <report> with 503 the first 4 times
      When the cell runs
      Then the cell sent <report> 5 times
      And the cell waited 10, 20, 40 and 80 seconds between the tries
      And the owner is asked no question about <report>

      Examples:
        | report                                 |
        | Red's passed report                    |
        | Green's gate-run report                |
        | the Definition of Done verdicts report |
