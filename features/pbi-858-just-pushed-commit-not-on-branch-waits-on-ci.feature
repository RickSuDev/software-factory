@pbi-858
Feature: Green that gets the "commit isn't on the run's branch" 400 for a commit it just pushed waits on CI instead of failing
  Green's CI gate pushes Green's commit to the run's branch and then asks the cell API, through `GET /checks`, for
  CI on that commit. GitHub can take a while to show a commit that was just pushed. The cell API asks GitHub again
  for about 30 seconds before it answers 400, saying the branch doesn't hold the commit (#617). A 400 is never
  retried, so today the Green attempt ends failed and spends one of Green's retries, even though the cell's own
  push of that commit succeeded and the code may be fine.
  With this item, when the cell pushed the commit in its own claim and the push succeeded, that 400 counts as CI
  still running on the commit. The attempt is recorded as stopped and spends no retry. The claim ends through
  `ci_pending`, and the item goes back to Queued at Green, as for a first CI wait. The attempt's message names the
  commit and the branch, and says GitHub didn't yet show the commit on the branch. The next claim reads CI on that
  commit again without running Green's agent. Once the repo's `ci_pending_minutes` have passed since Green began
  waiting on the commit, a claim that still finds the commit missing from the branch asks the pending-CI question.
  Nothing else changes. When the cell didn't push the commit in its own claim, or its push of it failed, the 400
  fails the attempt as today.
  An attempt "charged" is one that counts against its stage's retries. Item 482 is an issue in the repo
  "acme/widgets", whose `ci_pending_minutes` is 60, and its run's branch is "factory/pbi-482-r1". These scenarios
  run the cell engine against a fake control plane, a fake cell API, a fake agent, a fake repo host and a fake
  clock, so waiting minutes takes none and cells run them all. "The next claim's cell" is a second cell run for the
  same item, resuming where the first claim ended.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
    And Green's implementation is at commit "c0ffee1"

  Rule: A 400 for a commit Green's gate just pushed, with a push that succeeded, stops the attempt and sends the item back to Queued at Green through ci_pending

    @ac-1
    Scenario: Green whose pushed commit isn't on the branch yet ends its claim through ci_pending at Green
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", when the cell asks for checks on it
      When the cell runs
      Then Green's gate pushed "c0ffee1" to the item's branch, and the push succeeded
      And the green attempt is recorded as stopped
      And the item's event log holds a "ci_pending" transition for "c0ffee1"
      And the item moves to Queued
      And the item's run resumes from "green"

    @ac-1
    Scenario: The stopped Green attempt doesn't fail the attempt or the item, and asks nobody anything
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", when the cell asks for checks on it
      When the cell runs
      Then the green attempt doesn't end as failed
      And no attempt in the run says CI failed on "c0ffee1"
      And the item doesn't move to Failed
      And the owner is asked no question
      And the item doesn't move to NeedsInput
      And open-pr didn't run

  Rule: An attempt that ended its claim this way counts against none of the stage's retries

    @ac-2
    Scenario: The Green attempt that ended on the 400 isn't charged
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", when the cell asks for checks on it
      When the cell runs
      Then the green attempt doesn't count against the stage's retries
      And the item's retries show 0 of Green's retries spent

    @ac-2
    Scenario: Claims that end this way again and again still spend none of Green's retries
      Given Green's retries are 1
      And the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", whenever the cell asks for checks on it, in every claim
      When the cell runs
      And the next claim's cell runs from green, 20 minutes after Green began waiting on "c0ffee1"
      And a third claim's cell runs from green, 40 minutes after Green began waiting on "c0ffee1"
      Then the item's event log holds 3 "ci_pending" transitions for "c0ffee1"
      And no attempt in the run counts against a stage's retries
      And the item's retries show 0 of Green's retries spent
      And the item doesn't move to Failed

  Rule: The next claim reads CI on the same commit, without running Green's agent again

    @ac-3
    Scenario: The next claim finds the commit on the branch with CI passed and goes on without Green's agent
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", to the first claim's request for checks on it
      And the repo host shows "c0ffee1" on "factory/pbi-482-r1" by the next claim
      And CI has passed on "c0ffee1" by the next claim
      When the cell runs
      And the next claim's cell runs from green
      Then the first claim ended through ci_pending on "c0ffee1"
      And in the next claim the cell asked for checks on "c0ffee1"
      And in the next claim the green agent ran 0 times
      And in the next claim Green pushed no commit
      And line 1 of Green's gate passed at "c0ffee1", with the check "ci" as its reason
      And no attempt in the run counts against a stage's retries

    @ac-3
    Scenario: The next claim finds the commit on the branch with CI still running and ends through ci_pending again
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", to the first claim's request for checks on it
      And the repo host shows "c0ffee1" on "factory/pbi-482-r1" by the next claim
      And the check "ci" is still running on "c0ffee1" when the next claim reads CI on it
      When the cell runs
      And the next claim's cell runs from green, 20 minutes after Green began waiting on "c0ffee1"
      Then the item's event log holds 2 "ci_pending" transitions for "c0ffee1"
      And in the next claim the green agent ran 0 times
      And no attempt in the run counts against a stage's retries
      And the item moves to Queued
      And the item's run resumes from "green"

    @ac-3
    Scenario: The next claim finds the commit on the branch with CI failed and sends Green CI's findings
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", to the first claim's request for checks on it
      And the repo host shows "c0ffee1" on "factory/pbi-482-r1" by the next claim
      And CI has failed on "c0ffee1" by the next claim, with the check "ci" failing
      When the cell runs
      And the next claim's cell runs from green
      Then the first claim ended through ci_pending on "c0ffee1"
      And in the next claim the first green attempt ran no agent
      And that attempt's findings say CI failed on "c0ffee1"

  Rule: Once 60 minutes have passed since Green began waiting on the commit, a claim that still doesn't find it on the branch asks the pending-CI question

    @ac-4
    Scenario: A claim 60 minutes after Green began waiting that still gets the 400 asks the pending-CI question
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", whenever the cell asks for checks on it, in every claim
      When the cell runs
      And the next claim's cell runs from green, 60 minutes after Green began waiting on "c0ffee1"
      Then the first claim ended through ci_pending on "c0ffee1"
      And the item moves to NeedsInput, with the pending-CI question about "c0ffee1"
      And the next claim's green attempt is recorded as stopped
      And no attempt in the run ends as failed
      And no attempt in the run counts against a stage's retries
      And in the next claim the green agent ran 0 times

    @ac-4
    Scenario: A claim before 60 minutes have passed that still gets the 400 ends through ci_pending again, with no question
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", whenever the cell asks for checks on it, in every claim
      When the cell runs
      And the next claim's cell runs from green, 40 minutes after Green began waiting on "c0ffee1"
      Then the item's event log holds 2 "ci_pending" transitions for "c0ffee1"
      And the owner is asked no question
      And the item doesn't move to NeedsInput
      And the item moves to Queued
      And the item's run resumes from "green"

    @ac-4
    Scenario: The 60 minutes count from when Green began waiting on the commit, not from the latest claim
      Given Green's gate pushes "c0ffee1" at "2026-12-06 09:00" UTC
      And the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", whenever the cell asks for checks on it, in every claim
      When the cell runs
      And the next claim's cell runs from green at "2026-12-06 09:45" UTC
      And a third claim's cell runs from green at "2026-12-06 10:00" UTC
      Then the second claim ended through ci_pending on "c0ffee1"
      And the item moves to NeedsInput, with the pending-CI question about "c0ffee1"
      And no attempt in the run ends as failed

  Rule: A 400 for a commit the cell didn't push in its own claim, or whose push failed, fails the attempt as before

    @ac-5 @regression
    Scenario: A 400 for a commit an earlier claim pushed, read after an ordinary CI wait, fails the Green attempt as before
      Given an earlier claim's Green pushed "c0ffee1" and ended through ci_pending while the check "ci" was still running on it
      And the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", when the cell asks for checks on it
      When the cell runs from green
      Then the cell pushed no commit in this claim
      And the green attempt ends failed
      And the green attempt counts against the stage's retries
      And the attempt's message says the commit isn't on the run's branch
      And the item's event log holds just the earlier claim's "ci_pending" transition for "c0ffee1"

    @ac-5 @regression
    Scenario: A Green whose push of its commit failed fails the attempt as before, with no ci_pending
      Given Green's gate's push of "c0ffee1" to "factory/pbi-482-r1" is rejected
      And the cell API would answer 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", if the cell asked for checks on it
      When the cell runs
      Then the green attempt ends failed
      And the green attempt counts against the stage's retries
      And the item's event log holds no "ci_pending" transition for "c0ffee1"

  Rule: Run detail's message for the stopped attempt names the commit and the branch and says GitHub didn't yet show the commit there

    @ac-6
    Scenario: Run detail shows the stopped attempt's message naming the commit and the branch
      Given the cell API answers 400, saying "factory/pbi-482-r1" doesn't hold "c0ffee1", when the cell asks for checks on it
      And the cell has run
      When the owner opens Run detail for item 482's run
      Then the green attempt shows as stopped
      And the green attempt's message names the commit "c0ffee1"
      And the green attempt's message names the branch "factory/pbi-482-r1"
      And the green attempt's message says GitHub didn't yet show the commit on the branch
      And the green attempt's message doesn't say the attempt failed

  Rule: The spec's §10 "Network blips to GitHub" describes this behaviour

    @ac-7
    Scenario: §10 says a 400 for a commit the cell just pushed ends the claim through ci_pending, charged nothing
      When the owner reads the "Network blips to GitHub" entry of the spec's §10
      Then the entry says that when Green's gate pushed a commit in its own claim, the push succeeded, and `GET /checks` answers 400 because the branch doesn't hold it, the attempt is recorded as stopped
      And the entry says such an attempt ends through `ci_pending`, the item goes back to Queued at Green, and it counts against no retries
      And the entry says the attempt's message names the commit and the branch and says GitHub didn't yet show the commit on the branch
      And the entry cites #858 for this behaviour

    @ac-7
    Scenario: §10 says the next claim reads CI again without the agent, and asks the pending-CI question after ci_pending_minutes
      When the owner reads the "Network blips to GitHub" entry of the spec's §10
      Then the entry says the next claim reads CI on that commit again without running Green's agent
      And the entry says that once the repo's `ci_pending_minutes` have passed since Green began waiting on the commit, a claim that still doesn't find it on the branch asks the pending-CI question

    @ac-7
    Scenario: §10 says the 400 still fails the attempt when the cell didn't push the commit in its claim or its push failed
      When the owner reads the "Network blips to GitHub" entry of the spec's §10
      Then the entry says a 400 for a commit the cell didn't push in its own claim, or whose push failed, fails the attempt as before
