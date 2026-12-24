@pbi-964
Feature: The factory answers the pending-CI question itself once CI on the commit it names finishes
  When CI on a commit a stage pushed stays pending past the repo's cap, the item moves to Needs input with the
  pending-CI question of #234, which names the commit. Since #941, the claim after the answer reads CI on that
  commit and goes on as after a pass, or back to Green after a failure. But the claim waits for a person to answer,
  even when CI on the commit has long since finished, so the item sits under "Waiting on you" for nothing.
  With this item, the poller reads CI on the commit each unanswered pending-CI question names. Once CI there has
  passed or failed, the factory answers the question itself, naming the commit and how CI ended, and re-queues the
  item as a system event. A question CI hasn't settled stays open, a person's answer stands, a held item waits for
  its Hold to be released, and a question that isn't the pending-CI question is never answered by the factory.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. In those,
  the board, GitHub and the cells are fakes. The rest run the cell engine against a fake control plane, a fake agent,
  a fake repo host and a fake clock, so no scenario waits an hour. In every scenario the item is 964 and its run has
  open PR 64.

  Rule: CI that passed on the commit the question names gets the question answered by the factory, and the item goes on as after a pass

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-1 @db
    Scenario: The factory answers the question, naming the commit and that CI passed
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And CI then passed on "c0ffee1"
      When the poller runs once
      Then item 964's pending-CI question is answered
      And the answer names "c0ffee1"
      And the answer says CI passed
      And the answer names nobody as the one who answered

    @ac-1 @db
    Scenario: The re-queue is logged as a system event
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And CI then passed on "c0ffee1"
      When the poller runs once
      Then item 964 is Queued
      And item 964 has a system event recording its move from Needs input to Queued
      And no person is recorded as the actor of that move

    @ac-1
    Scenario Outline: The next claim goes on past <stage> without <stage>'s agent running again
      Given the <stage> stage pushed the commit "c0ffee1"
      And CI on "c0ffee1" stayed pending past the cap, and the item moved to Needs input at <stage> with the pending-CI question about "c0ffee1"
      And CI then passed on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the factory answers the item's question because CI passed on "c0ffee1"
      And the next claim's cell runs from <stage>
      Then in the next claim the first commit the factory read CI on was "c0ffee1"
      And in the next claim <stage>'s agent ran 0 times
      And the next claim ran <next stage> after <stage>
      And the branch's head was "c0ffee1" when <next stage> began

      Examples:
        | stage   | next stage  |
        | open-pr | pr-review   |
        | green   | self-review |

  Rule: CI that failed on the commit the question names gets the question answered by the factory, and the item goes back to Green with that commit's failed checks

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-2 @db
    Scenario: The factory answers the question, naming the commit and that CI failed
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And CI then reported the check "ci" failed on "c0ffee1"
      When the poller runs once
      Then item 964's pending-CI question is answered
      And the answer names "c0ffee1"
      And the answer says CI failed
      And item 964 is Queued

    @ac-2
    Scenario: The next claim goes back to Green with the failed checks as findings
      Given the open-pr stage pushed the commit "c0ffee1"
      And CI on "c0ffee1" stayed pending past the cap, and the item moved to Needs input at open-pr with the pending-CI question about "c0ffee1"
      And CI then reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/9641", failing the test "parses the config"
      And CI passes after Green's fix
      When the factory answers the item's question because CI failed on "c0ffee1"
      And the next claim's cell runs from open-pr
      Then the next claim's first stage after open-pr was green
      And Green's brief says CI failed on "c0ffee1"
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/9641"
      And Green's brief names the test "parses the config"

    @ac-2
    Scenario: The wait on CI charges no retry
      Given the open-pr stage pushed the commit "c0ffee1"
      And the run has used 1 of its Green retries
      And CI on "c0ffee1" stayed pending past the cap, and the item moved to Needs input at open-pr with the pending-CI question about "c0ffee1"
      And CI then reported the check "ci" failed on "c0ffee1"
      When the factory answers the item's question because CI failed on "c0ffee1"
      And the next claim's cell runs from open-pr until Green begins
      Then the run has still used 1 of its Green retries when Green begins
      And no attempt is recorded as failed for the time the item waited in Needs input

  Rule: A question CI hasn't settled stays open

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-3 @db
    Scenario Outline: CI on the commit <ci state>, so the question stays open
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And CI on "c0ffee1" <ci state>
      When the poller runs once
      Then item 964's pending-CI question is still unanswered
      And item 964 is still in Needs input

      Examples:
        | ci state                                                                  |
        | is still running                                                          |
        | has the check "ci" passed and the check "lint" cancelled                   |
        | has only the check "ci", which was cancelled                              |
        | has the check "lint" failed and the check "ci" still running              |
        | can't be read, because the repo host answers with an error                |

    @ac-3 @db
    Scenario: CI still running on one poll and passed on the next gets the question answered only on the second poll
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And CI on "c0ffee1" is still running
      When the poller runs once
      Then item 964's pending-CI question is still unanswered
      When CI then passes on "c0ffee1"
      And the poller runs once
      Then item 964's pending-CI question is answered
      And item 964 is Queued

  Rule: A person's answer stands, and the factory adds none of its own

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-4 @db
    Scenario: A person answered before CI finished, so the factory doesn't answer when CI then passes
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And CI on "c0ffee1" is still running
      And the owner answers the item's question with "Rerun the flaky check and carry on."
      And CI then passed on "c0ffee1"
      When the poller runs once
      Then item 964's question has exactly 1 answer
      And that answer is the owner's "Rerun the flaky check and carry on."
      And the factory posted no answer naming "c0ffee1" on item 964

  Rule: A held item isn't re-queued until its Hold is released

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-5 @db
    Scenario: CI passes while the item is on Hold, so it stays in Needs input
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And item 964 is on Hold
      And CI then passed on "c0ffee1"
      When the poller runs once
      Then item 964 is still in Needs input
      And item 964 is still on Hold

    @ac-5 @db
    Scenario: The held item is re-queued on the first poll after its Hold is released
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And item 964 is on Hold
      And CI then passed on "c0ffee1"
      And the poller runs once
      When the operator releases the hold on item 964
      And the poller runs once
      Then item 964's pending-CI question is answered
      And the answer names "c0ffee1"
      And item 964 is Queued

  Rule: A pending-CI question asked before this change is answered the same way

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-6 @db
    Scenario Outline: A question asked before the change, <asked how>, is answered once CI <ci outcome> on its commit
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr before this change by a factory <asked how>
      And CI then <ci outcome> on "c0ffee1"
      When the poller runs once
      Then item 964's pending-CI question is answered
      And the answer names "c0ffee1"
      And the answer says CI <ci outcome>
      And item 964 is Queued

      Examples:
        | asked how                                   | ci outcome |
        | that ran with the flat 60-minute cap        | passed     |
        | that ran with the flat 60-minute cap        | failed     |
        | that ran with `ci_pending_minutes` set to 90 | passed     |
        | that ran with `ci_pending_minutes` set to 90 | failed     |

    @ac-6
    Scenario: The claim after the factory answers a question asked under the flat 60-minute cap goes on as after a pass
      Given the open-pr stage pushed the commit "c0ffee1"
      And CI on "c0ffee1" stayed pending for 60 minutes under the flat 60-minute cap, and the item moved to Needs input at open-pr with the pending-CI question about "c0ffee1"
      And CI then passed on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the factory answers the item's question because CI passed on "c0ffee1"
      And the next claim's cell runs from open-pr
      Then in the next claim open-pr's agent ran 0 times
      And the next claim ran pr-review after open-pr

  Rule: The factory answers only the pending-CI question

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-7 @db
    Scenario: A question that isn't the pending-CI question stays open when CI on the branch's head passes
      Given item 964 is in Needs input with an unanswered question "Which currency should totals round in?", asked at green
      And the head of item 964's branch is "c0ffee1"
      And CI then passed on "c0ffee1"
      When the poller runs once
      Then item 964's question is still unanswered
      And item 964 is still in Needs input

    @ac-7 @db
    Scenario: The cancelled-CI question stays open when CI on the branch's head then passes
      Given item 964 is in Needs input with an unanswered question that CI on "c0ffee1" was cancelled and nothing was pushed after it
      And the head of item 964's branch is "c0ffee1"
      And CI then passed on "c0ffee1"
      When the poller runs once
      Then item 964's question is still unanswered
      And item 964 is still in Needs input

  Rule: An item whose question the factory answered leaves "Waiting on you"

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-8 @db
    Scenario: Floor no longer lists the item under "Waiting on you" once the factory answered its question
      Given item 964 is in Needs input with an unanswered pending-CI question about commit "c0ffee1", asked at open-pr
      And Floor lists item 964 under Waiting on you
      And CI then passed on "c0ffee1"
      When the poller runs once
      And Floor is read
      Then Floor doesn't list item 964 under Waiting on you
