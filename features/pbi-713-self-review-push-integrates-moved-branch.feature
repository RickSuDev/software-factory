@pbi-713
Feature: Self-review pushes through one shared push step that takes in a moved branch before it pushes
  Self-review reviews the run's branch, and its fix passes add commits, then it pushes the result to the run's branch
  on the repo host. While it reviews, that branch can move on: another commit can land on it, such as one a person
  pushed or one an earlier attempt of the same run pushed. Today the push sends the cell's branch as it is, so the
  repo host rejects it as not a fast-forward and the attempt fails. Self-review attempt 1 on #680 failed this way on
  "factory/pbi-680-r1", even after the fixes from #619, #669 and #698.
  With this item, every self-review push goes through one shared push step. When the repo host rejects a push as not
  a fast-forward, the step fetches the branch, takes the new commits in once and pushes again. It does that at most
  once. When the new commits conflict with self-review's, it pushes nothing and reports a push failure that names
  the branch, the local commit and the commit on the repo host. When the second push is rejected too, it stops.
  A review that passed is recorded, so a retry after a failed push reuses it instead of asking the model again.
  A guard test keeps every stage and the cell from pushing any other way.
  The scenarios run the cell engine against a fake control plane, a fake agent and a repo host that is a real git
  remote. A quoted short hash such as "aaa1111" is a label for a commit; the steps map it to the commit's real hash.

  Background:
    Given a run for item 713 on the branch "factory/pbi-713-r1" whose scenarios were signed off
    And the run's branch on the repo host has 3 commits, the last at "aaa1111"

  Rule: A commit that landed on the branch during the review is taken in, and self-review's push then succeeds

    @ac-1
    Scenario: A commit that touches other files lands during the review, and both end up on the branch
      Given the self-reviewer answers APPROVED after one round with one finding
      And the fix pass adds one commit "fff1111" on top of "aaa1111"
      And while the self-reviewer reviews, a commit "rrr1111" that changes a file the fix pass doesn't touch lands on the run's branch on the repo host
      When the cell runs self-review
      Then the attempt doesn't fail
      And the branch on the repo host holds the commit "rrr1111"
      And the branch on the repo host holds the fix pass's changes from "fff1111"
      And the branch on the repo host still holds the 3 earlier commits unchanged

    @ac-1
    Scenario: Two commits land during the review, and all of them end up on the branch with self-review's commits
      Given the self-reviewer answers APPROVED after two rounds, each with one finding
      And each fix pass adds one commit
      And while the self-reviewer reviews, two commits "rrr1111" and "rrr2222" that change files no fix pass touches land on the run's branch on the repo host
      When the cell runs self-review
      Then the attempt doesn't fail
      And the branch on the repo host holds the commits "rrr1111" and "rrr2222"
      And the branch on the repo host holds both fix passes' changes

    @ac-1
    Scenario: A self-review that approves at once, with no fix commit, still pushes after the branch moved
      Given the self-reviewer answers APPROVED in its first round
      And the cell's branch holds one commit "ggg1111" on top of "aaa1111" that is not yet on the repo host
      And while the self-reviewer reviews, a commit "rrr1111" that changes a file "ggg1111" doesn't touch lands on the run's branch on the repo host
      When the cell runs self-review
      Then the attempt doesn't fail
      And the branch on the repo host holds the commit "rrr1111"
      And the branch on the repo host holds the changes from "ggg1111"

  Rule: A replay of #680 self-review attempt 1 fails on the code as it stood for #680 and passes on this change

    @ac-2
    Scenario: The replay is rejected as not a fast-forward on the code as it stood for #680
      Given the regression test that replays #680 self-review attempt 1, where the run's branch "factory/pbi-680-r1" on the repo host gained another commit during the review
      When the regression test runs against the factory's code as it stood for #680
      Then the regression test fails
      And its failure is the repo host rejecting self-review's push as not a fast-forward

    @ac-2
    Scenario: The replay passes on this change
      Given the regression test that replays #680 self-review attempt 1, where the run's branch "factory/pbi-680-r1" on the repo host gained another commit during the review
      When the regression test runs against the factory's code with this change
      Then the regression test passes

  Rule: A commit that conflicts with self-review's gets one integration attempt, then the push fails without pushing anything

    @ac-3
    Scenario: A conflicting commit lands during the review, and the push step stops after one try at taking it in
      Given the self-reviewer answers APPROVED after one round with one finding
      And the fix pass adds one commit that changes line 10 of "src/a.ts", leaving the local branch at "fff1111"
      And while the self-reviewer reviews, a commit "rrr1111" that changes line 10 of "src/a.ts" differently lands on the run's branch on the repo host
      When the cell runs self-review
      Then the shared push step tried to take in the branch's new commits exactly once
      And the branch head on the repo host is still "rrr1111"
      And the attempt fails as a push failure
      And the push failure names the branch "factory/pbi-713-r1"
      And the push failure names the local commit "fff1111"
      And the push failure names the repo host's commit "rrr1111"

    @ac-3
    Scenario: A failed integration leaves no half-finished merge behind in the cell's checkout
      Given the self-reviewer answers APPROVED after one round with one finding
      And the fix pass adds one commit that changes line 10 of "src/a.ts", leaving the local branch at "fff1111"
      And while the self-reviewer reviews, a commit "rrr1111" that changes line 10 of "src/a.ts" differently lands on the run's branch on the repo host
      When the cell runs self-review
      Then the attempt fails as a push failure
      And the push failure names the branch "factory/pbi-713-r1", the local commit "fff1111" and the repo host's commit "rrr1111"
      And the cell's local branch is still at "fff1111"
      And the cell's checkout has no merge in progress

  Rule: The shared push step pushes at most twice

    @ac-4
    Scenario: The branch moves again between the integration and the second push, and the step stops after the second push
      Given the self-reviewer answers APPROVED after one round with one finding
      And the fix pass adds one commit "fff1111" on top of "aaa1111"
      And while the self-reviewer reviews, a commit "rrr1111" that changes a file the fix pass doesn't touch lands on the run's branch on the repo host
      And after the shared push step takes in "rrr1111" and before it pushes again, a commit "rrr2222" lands on the run's branch on the repo host
      When the cell runs self-review
      Then the shared push step pushed exactly twice
      And the branch head on the repo host is still "rrr2222"
      And the attempt fails as a push failure
      And the push failure names the branch "factory/pbi-713-r1"

    @ac-4
    Scenario: The repo host keeps rejecting every push, and the step still pushes no more than twice
      Given the self-reviewer answers APPROVED after one round with one finding
      And the fix pass adds one commit "fff1111" on top of "aaa1111"
      And the repo host rejects every push to the run's branch as not a fast-forward, though fetching it shows nothing new to take in
      When the cell runs self-review
      Then the shared push step pushed exactly twice
      And the attempt fails as a push failure

  Rule: A review that passed is kept, so retrying a failed push doesn't review again

    @ac-5
    Scenario: The retry after a failed push reuses the recorded review and makes no new review call
      Given self-review attempt 1 on the run ended with the self-reviewer answering APPROVED
      And attempt 1 failed as a push failure because a conflicting commit "rrr1111" had landed on the run's branch on the repo host
      And a person then resolves the conflict by pushing a commit "rrr2222" that takes in self-review's changes
      When self-review is retried on the same run
      Then the self-reviewer model is not called
      And the retry records attempt 1's APPROVED review as its result

    @ac-5
    Scenario: The retry after a failed push still pushes self-review's work
      Given self-review attempt 1 on the run ended with the self-reviewer answering APPROVED after one round with one finding
      And attempt 1's fix pass added one commit "fff1111"
      And attempt 1 failed as a push failure because the repo host was unreachable after every retry
      When self-review is retried on the same run and the repo host is reachable again
      Then the self-reviewer model is not called
      And the attempt doesn't fail
      And the branch on the repo host holds the fix pass's changes from "fff1111"

  Rule: No stage or cell code pushes except through the shared push step

    @ac-6
    Scenario: The push-path guard test passes on this change
      Given the factory's source tree with this change
      When the push-path guard test runs
      Then the push-path guard test passes

    @ac-6
    Scenario: A stage that runs git push itself makes the guard test fail
      Given the factory's source tree with this change
      And a stage's code is changed to run "git push" itself rather than through the shared push step
      When the push-path guard test runs
      Then the push-path guard test fails
      And its failure names the file that pushes outside the shared push step

    @ac-6
    Scenario: Cell code that pushes through the repo host's API to move a branch makes the guard test fail
      Given the factory's source tree with this change
      And the cell's code is changed to move the run's branch on the repo host by updating its ref through the repo host's API
      When the push-path guard test runs
      Then the push-path guard test fails
      And its failure names the file that pushes outside the shared push step

  Rule: The PR explains which push call self-review attempt 1 on #680 used and why earlier fixes missed it

    @ac-7
    Scenario: The merged PR's description names the call site and why #619, #669 and #698 didn't cover it
      Given the merged pull request for item 713
      When its description is read
      Then the description names the call site self-review attempt 1 on #680 used to push
      And the description states why the fix from #619 didn't cover that call site
      And the description states why the fix from #669 didn't cover that call site
      And the description states why the fix from #698 didn't cover that call site
