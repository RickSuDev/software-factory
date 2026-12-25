@pbi-1210
Feature: Tests that compare real elapsed time with a limit check what the code did instead, so a busy machine can't fail them
  Some scenarios and unit tests show that something happened by checking that it happened within a number of real
  seconds. On a busy machine the code can be slower with nothing wrong in it, so those checks fail now and then and
  turn main red. #783's scenarios did this, and #783 fixed them and added a guard that finds such checks.
  With this item, the other checks the guard finds show the same behaviour without an upper limit on real time.
  When the code sets the limit itself, the test moves a fake clock and checks that the code gave up when that clock
  reached the limit. When things must run at the same time, the test holds each one open and checks that all of
  them started before any was let go. When something must not wait for a thing left behind, the test keeps that
  thing open until after the check. When something must not cost much real time, the test counts the clock moves or
  the timers fired. A wait for an outcome ends as soon as the outcome happens, and gives up only after 60 seconds or
  more.
  "The guard" is #783's elapsed-time guard in `src/bdd/elapsed-guard.ts`, with its allowlist
  `src/bdd/elapsed-guard-allowlist.json`. "The guard reads a file" means it reads a feature file's steps, or a step
  definition's or unit test's code, as it reads them for #783. A comparison with an upper limit says something took
  no more than a time. A lower limit, such as "it waited at least 200 ms", isn't one.
  A nested run runs scenarios of this repo with the suite's own hooks and step definitions, and reports each
  scenario's result and the step it failed on. A stand-in replaces one part of the factory in a nested run or a
  unit test, as each scenario says, and the rest of the code runs as it is.

  Rule: The guard finds no upper limit on real elapsed time in the files this item changes, and none of them is on its allowlist

    @ac-1
    Scenario: The guard finds no comparison of real elapsed time with an upper limit in the files this item changes
      When the guard reads each of these files:
        | file                                                               |
        | features/steps/pbi-503.steps.ts                                    |
        | features/steps/pbi-634.steps.ts                                    |
        | features/steps/pbi-290.steps.ts                                    |
        | features/steps/pbi-280.steps.ts                                    |
        | features/steps/pbi-334.steps.ts                                    |
        | features/steps/pbi-649.steps.ts                                    |
        | features/steps/pbi-1073.steps.ts                                   |
        | features/steps/pbi-1073-scratch.steps.ts                           |
        | features/steps/pbi-396.steps.ts                                    |
        | features/steps/pbi-944.steps.ts                                    |
        | features/steps/pbi-993.steps.ts                                    |
        | features/pbi-503-cell-exits-when-claim-ends.feature                |
        | features/pbi-634-push-failure-ends-claim.feature                   |
        | features/pbi-290-bff-webhooks-and-events.feature                   |
        | features/pbi-280-live-floor-events-heartbeat-outbox.feature        |
        | features/pbi-334-github-body-stall-is-github-failing.feature       |
        | features/pbi-649-bdd-run-never-hangs.feature                       |
        | features/pbi-1073-merge-check-names-ambiguous-steps.feature        |
        | features/pbi-396-worker-fake-clock.feature                         |
        | features/pbi-944-fake-clock-moves-cost-per-timer.feature           |
        | features/pbi-993-liveness-checks-wait-for-a-killed-process.feature |
        | src/store/ci-wait.test.ts                                          |
        | src/adapters/github/timed.test.ts                                  |
        | src/bdd/scenario-processes.test.ts                                 |
        | src/bdd/run.test.ts                                                |
        | src/cell/engine.test.ts                                            |
        | src/bff/app.test.ts                                                |
      Then it finds no comparison of real elapsed time with an upper limit in any of them
      And the guard's allowlist names none of them

    @ac-1
    Scenario: A lower limit on real elapsed time is still allowed in the files this item changes
      Given a copy of "src/bdd/scenario-processes.test.ts" with one more test that checks a kept process was killed no sooner than its 200 ms grace
      When the guard reads the copy
      Then it finds no comparison of real elapsed time with an upper limit in it

  Rule: A scenario that waits for an outcome passes however long the outcome takes, short of the wait's own limit

    @ac-2 @db
    Scenario: The #634 scenarios pass when the claim ends 20 real seconds after the cell's failed report
      Given a stand-in for the worker that ends an item's claim 20 real seconds after the cell reports a failed attempt
      When a nested run runs every #634 scenario that waits for the item's claim to end after the failed report
      Then the nested run ran at least one such scenario
      And each of them passed
      And in each of them the stand-in held the claim's end back for 20 real seconds

    @ac-2 @db
    Scenario: The #290 scenario passes when the API's stream closes 20 real seconds after the browser closes its own
      Given a stand-in for the BFF that closes the API's stream 20 real seconds after the browser closes its own
      When a nested run runs every #290 scenario that waits for the API's stream to the BFF to close
      Then the nested run ran at least one such scenario
      And each of them passed
      And in each of them the stand-in held the stream's close back for 20 real seconds

    @ac-2
    Scenario: The #280 scenarios pass when a new event stream opens 20 real seconds after the old one ends
      Given a stand-in for the BFF that answers the SPA's request for a new event stream 20 real seconds after it is made
      When a nested run runs every #280 scenario that waits for the SPA to open the event stream again
      Then the nested run ran at least one such scenario
      And each of them passed
      And in each of them the stand-in held the new stream back for 20 real seconds

  Rule: Code that breaks the behaviour a changed scenario or test checks still makes it fail, on the check of that behaviour

    @ac-3
    Scenario Outline: A #<item> scenario fails when <broken>
      Given a stand-in in which <broken>
      When a nested run runs the #<item> scenarios that check <behaviour>
      Then the nested run ran at least one such scenario
      And each of them failed, on the step that checks <behaviour>

      Examples:
        | item | broken                                                                                                       | behaviour                                                        |
        | 503  | the cell waits, before it exits, for a process its run left running, which ends by itself 3 seconds later   | that the cell's process exits once it prints its outcome         |
        | 634  | the worker leaves the item's claim in place after the cell's failed report, until the lease runs out          | that the item is no longer InProgress after the failed report    |
        | 290  | the BFF keeps the API's stream open after the browser closes its own                                          | that the API's stream to the BFF closes once the browser's does  |
        | 280  | Floor opens no new event stream when the old one ends                                                         | that the SPA opens the event stream again                        |
        | 334  | the factory sets no limit of its own on a GitHub answer whose body stalls                                     | that the question fails once GitHub's limit is reached           |
        | 649  | the BDD command never stops a run whose workers have all gone quiet                                           | that the command ends once the idle window passes                |
        | 944  | a move of the fake clock pauses for real once for each fake second it moves, not once for each timer          | the real pauses a move of the fake clock makes                   |
        | 993  | the liveness check waits out its whole deadline before it passes, even once the process is gone              | that the liveness check passes as soon as the process is gone    |

    @ac-3
    Scenario Outline: A unit test in <file> fails when <broken>
      Given a stand-in in which <broken>
      When the unit tests in "<file>" run against it
      Then at least one of them fails
      And a test that fails is one that checks <behaviour>

      Examples:
        | file                               | broken                                                                                          | behaviour                                                        |
        | src/store/ci-wait.test.ts          | the factory reads the CI of the commits items wait on one at a time                             | that every commit's CI is read at once                           |
        | src/adapters/github/timed.test.ts  | a GitHub request never gives up on a GitHub that doesn't answer                                 | that a GitHub that hangs fails at the request's limit            |
        | src/adapters/github/timed.test.ts  | a GitHub request never gives up on a body that stalls after the headers                         | that a body that stalls fails at the request's limit             |
        | src/bdd/scenario-processes.test.ts | the liveness check waits out its whole deadline before it passes, even once the process is gone | that the liveness check passes as soon as the process is gone    |
        | src/bdd/run.test.ts                | the BDD command never stops a run that has gone quiet for the idle window                       | that a quiet run is stopped with every process under it          |
        | src/cell/engine.test.ts            | a command the cell runs is reported ended only once a process it left running ends too          | that a command ends when its shell exits                         |
        | src/cell/engine.test.ts            | a command still running at its limit is left to end by itself                                   | that a command still running at its limit is stopped             |
        | src/cell/engine.test.ts            | a command stopped at its limit is reported only once the children it started end by themselves  | that the stop reaches what the command started                   |
        | src/cell/engine.test.ts            | a command whose signal aborts keeps running until it ends by itself                             | that a command whose signal aborts is stopped                    |
