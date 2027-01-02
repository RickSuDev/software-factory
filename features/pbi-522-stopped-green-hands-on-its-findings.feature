@pbi-522
Feature: A Green attempt that is stopped or fails hands its findings on to the next Green attempt
  A Green attempt often starts a long test run in the background. When the factory stops the attempt before its agent
  reads the run's results, those results are lost, and the next attempt spends time and money finding them again. An
  attempt that fails loses what it learned too, such as which scenarios pass and which fail.
  With this item, the cell builds a handoff when a Green attempt is stopped or fails, and saves it on the item. The next
  Green attempt's brief carries it.
  The "handoff" holds the output of each test run the attempt started in the background, marked finished or cut off, the
  scenarios that output says passed and failed, and the attempt's last progress notes. "Last progress notes" are the last
  message the attempt's agent wrote. A run is "finished" when it ended by itself, whatever its exit status, and "cut off"
  when the cell stopped it. The "size limit" is the most characters of one run's output, its scenario summary included,
  that a handoff holds.
  The scenarios run the cell engine against a fake control plane, a fake agent and a fake clock. The test runs are
  stand-ins, and each scenario sets what a run has printed and whether it has ended before the factory stops the attempt.

  Background:
    Given a run for item 482 whose scenarios were signed off

  Rule: A stopped attempt's handoff holds the output of a run that finished, even when the agent never read it

    @ac-1
    Scenario: The results of a full run that finished just before the stop are in the handoff
      Given Green attempt 1's agent started a full-scenario run in the background that writes its output to a file outside the checkout
      And that run wrote these lines to its file and finished:
        | line                       |
        | Totals add up ✔            |
        | Refunds show negative ✔    |
        | 2 scenarios (2 passed)     |
      And the agent had not read that file
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds every line of that run's output
      And that handoff marks the run as finished

    @ac-1
    Scenario: A run that printed its output to the cell and wrote no file is in the handoff too
      Given Green attempt 1's agent started a full-scenario run in the background that writes no file
      And that run printed "2 scenarios (2 passed)" and finished
      And the agent had not read that output
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds the output line "2 scenarios (2 passed)"
      And that handoff marks the run as finished

    @ac-1
    Scenario: A run that finished with failing scenarios is marked finished, not cut off
      Given Green attempt 1's agent started a full-scenario run in the background that writes its output to a file outside the checkout
      And that run wrote "2 scenarios (1 failed, 1 passed)" to its file and finished with exit status 1
      And the agent had not read that file
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds the output line "2 scenarios (1 failed, 1 passed)"
      And that handoff marks the run as finished

    @ac-1
    Scenario Outline: The handoff is saved when Green is cut short by <cause>
      Given Green attempt 1's agent started a full-scenario run in the background that writes its output to a file outside the checkout
      And that run wrote "2 scenarios (2 passed)" to its file and finished
      And the agent had not read that file
      When Green attempt 1 is cut short by <cause>
      Then the handoff saved on the item for Green attempt 1 holds the output line "2 scenarios (2 passed)"
      And that handoff marks the run as finished

      Examples:
        | cause                      |
        | an operator's stop         |
        | the stage's time limit     |
        | a usage limit              |
        | a failed call to its agent |

  Rule: A run still going at the stop is in the handoff with the output it had written, marked cut off

    @ac-2
    Scenario: A run stopped halfway leaves the output it had written so far
      Given Green attempt 1's agent started a full-scenario run in the background that writes its output to a file outside the checkout
      And that run has written "Totals add up ✔" to its file and is still going
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds the output line "Totals add up ✔"
      And that handoff marks the run as cut off

    @ac-2
    Scenario: A run that had written nothing yet is still listed as cut off
      Given Green attempt 1's agent started a full-scenario run in the background that writes its output to a file outside the checkout
      And that run has written nothing and is still going
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 says that run had written no output
      And that handoff marks the run as cut off

    @ac-2
    Scenario: Each of two runs has its own output and its own mark
      Given Green attempt 1's agent started the run "npm test" in the background, which printed "41 tests passed" and finished
      And Green attempt 1's agent started the run "npm run bdd" in the background, which has printed "Totals add up ✔" and is still going
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds "41 tests passed" as the output of "npm test", marked finished
      And that handoff holds "Totals add up ✔" as the output of "npm run bdd", marked cut off

  Rule: The next Green attempt on the item starts with the handoff of the attempt before it

    @ac-3
    Scenario Outline: The next attempt's brief holds a failed attempt's handoff when it starts in <claim>
      Given Green attempt 1's agent started a full-scenario run in the background that printed "2 scenarios (1 failed, 1 passed)" and finished
      And the last message Green attempt 1's agent wrote was "The refund total is still wrong in src/totals.ts"
      And Green attempt 1 ended with status failed
      When Green attempt 2 starts on the item in <claim>
      Then Green attempt 2's brief holds Green attempt 1's handoff
      And the handoff in that brief holds the output line "2 scenarios (1 failed, 1 passed)"
      And the handoff in that brief holds the progress notes "The refund total is still wrong in src/totals.ts"

      Examples:
        | claim          |
        | the same claim |
        | a later claim  |

    @ac-3
    Scenario: The next attempt's brief holds a stopped attempt's handoff
      Given Green attempt 1's agent started a full-scenario run in the background that printed "2 scenarios (2 passed)" and finished
      And an operator stopped Green attempt 1 before its agent read that output
      When Green attempt 2 starts on the item in a later claim
      Then Green attempt 2's brief holds Green attempt 1's handoff
      And the handoff in that brief holds the output line "2 scenarios (2 passed)"

  Rule: The handoff lists the scenarios a run's output says passed and failed

    @ac-4
    Scenario: A summary with passing and failing scenarios is listed by name
      Given Green attempt 1's agent started a full-scenario run in the background that printed these lines and finished:
        | line                             |
        | Totals add up ✔                  |
        | Refunds show negative ✖          |
        | Rounding keeps two decimals ✔    |
        | 3 scenarios (1 failed, 2 passed) |
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 lists these scenarios as passed:
        | scenario                    |
        | Totals add up               |
        | Rounding keeps two decimals |
      And that handoff lists these scenarios as failed:
        | scenario              |
        | Refunds show negative |

    @ac-4
    Scenario: Output with no scenario summary is handed on with no scenario listed
      Given Green attempt 1's agent started a test run in the background that printed "Cannot find module totals" and finished
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds the output line "Cannot find module totals"
      And that handoff lists no scenario as passed or failed

  Rule: Output over the size limit is cut to it, and the handoff links to the whole output

    @ac-5
    Scenario: A very large output keeps its scenario summary and its end, with a link to the rest
      Given Green attempt 1's agent started a full-scenario run in the background whose output is twice the handoff's size limit
      And that output starts with "Run started", then says the scenario "Totals add up" passed and "Refunds show negative" failed, and ends with "Reports written"
      And that run finished
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds no more of that run's output than the size limit
      And that handoff lists "Totals add up" as passed and "Refunds show negative" as failed
      And the output that handoff holds ends with the line "Reports written"
      And that handoff links to an artifact stored on the item
      And that artifact holds the whole of that run's output, from "Run started" to "Reports written"

    @ac-5
    Scenario: An output exactly at the size limit is kept whole
      Given Green attempt 1's agent started a test run in the background whose output, with no scenario summary, is exactly as long as the handoff's size limit
      And that run finished
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds the whole of that run's output

  Rule: An attempt that started no background run still hands on its last progress notes

    @ac-6
    Scenario: The handoff holds the last notes the agent wrote before the stop
      Given Green attempt 1's agent started no background run
      And Green attempt 1's agent wrote "Reading src/totals.ts" and then "The VAT is added, the refund total is left"
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 holds the progress notes "The VAT is added, the refund total is left"
      And that handoff holds no run's output
      And Green attempt 1 ended with status stopped
      And the cell ended without an error

    @ac-6
    Scenario: An attempt stopped before its agent wrote anything still stops cleanly
      Given Green attempt 1's agent started no background run
      And Green attempt 1's agent had written nothing
      When an operator stops Green attempt 1
      Then the handoff saved on the item for Green attempt 1 says the attempt left no progress notes
      And Green attempt 1 ended with status stopped
      And the cell ended without an error
