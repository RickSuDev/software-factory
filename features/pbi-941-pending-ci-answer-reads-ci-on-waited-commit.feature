@pbi-941
Feature: A claim after the pending-CI question is answered reads CI on the commit it waited on, instead of merging the base and waiting on a new CI run
  When CI on a commit a stage pushed stays pending for 60 minutes, the cell stops waiting and the item moves to
  Needs input with the pending-CI question of #234, which names the commit. Since #809, a claim that resumes a CI
  wait reads CI on the commit it waited on. A claim after the pending-CI question is answered resumes no CI wait,
  though, so with a PR open it merges the newer base first, pushes the merge and waits on CI again. That is a
  commit nobody asked for, and CI on the commit the question named, which has often finished by then, is never read.
  With this item, the first claim after the pending-CI question is answered reads CI on the commit the question
  named, at pr-review, open-pr, address or Green. A failure goes back to Green with that commit's failed checks as
  its findings. A pass goes on as after a pass on that commit. When GitHub reports that the PR merges cleanly with
  its base, the claim leaves the branch as it is on GitHub and merges no base. A claim after an answer to a question
  that blamed the base still merges the base, as it does since #754.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake clock and a fake repo host,
  so cells run them all. The fake repo host acts as GitHub does: it holds only the commits the cell pushed, and
  reports whether the PR conflicts with its base. In every scenario the item is 941, its base is "main" and its run
  has open PR 57. The branch last merged "main" at commit "b4se001", and "main" has since moved on to commit
  "b4se002", which doesn't conflict with the branch. CI passes on every commit unless a scenario says otherwise.

  Background:
    Given a run for item 941 whose PR is in review, with open PR 57
    And the branch last merged commit "b4se001" of "main"
    And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
    And CI passes on every commit unless a scenario says otherwise

  Rule: At pr-review, CI that failed on the commit the pending-CI question named sends the item back to Green with that commit's failed checks, and no base merge is pushed first

    @ac-1
    Scenario: CI failed on the PR addresser's fix before the answer, so the item goes back to Green with that fix's failed checks
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And CI then reported the check "ci" failed on "f1x0001" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And GitHub reports that PR 57 merges cleanly with its base
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then the next claim's first stages, in order, were:
        | stage     |
        | pr-review |
        | green     |
      And Green's brief says CI failed on "f1x0001"
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7101"
      And Green's brief names the test "parses the config"
      And in the next claim the PR reviewer didn't review "f1x0001"

    @ac-1
    Scenario: No base merge is pushed before the item goes back to Green
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And CI then reported the check "ci" failed on "f1x0001" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And GitHub reports that PR 57 merges cleanly with its base
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then in the next claim the cell merged no base into the branch before Green
      And in the next claim nothing was pushed to the item's branch before Green began
      And the branch's head was "f1x0001" when Green began
      And Green's brief doesn't name "b4se002"

    @ac-1
    Scenario: The claim reads CI on the commit the question named, not on a new commit
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And CI then reported the check "ci" failed on "f1x0001" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And GitHub reports that PR 57 merges cleanly with its base
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then in the next claim the first commit the factory read CI on was "f1x0001"
      And the item's event log holds no "ci_pending" transition between the answer and Green's start

  Rule: At pr-review, CI that passed on the commit the pending-CI question named lets the stage go on as after a pass on that commit

    @ac-2
    Scenario: CI passed on the PR addresser's fix before the answer, so the PR reviewer judges that fix
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And CI then passed on "f1x0001"
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR reviewer finds nothing on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then in the next claim the factory read CI on "f1x0001" and on no other commit
      And in the next claim the PR reviewer reviewed "f1x0001"
      And in the next claim the PR addresser ran 0 times
      And the item moves to InReview

    @ac-2
    Scenario: The claim doesn't wait on CI again after CI passed on the commit the question named
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And CI then passed on "f1x0001"
      And GitHub reports that PR 57 merges cleanly with its base
      And CI on any commit the next claim pushes would still be running when the claim reads it
      And the PR reviewer finds nothing on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then the next claim didn't end while CI was still running
      And the item never moved to Needs input after the answer
      And the item moves to InReview

    @ac-2
    Scenario: A finding on the next review is posted at the commit the question named
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And CI then passed on "f1x0001"
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then the factory posted a review with that finding on PR 57 at "f1x0001"

  Rule: When GitHub reports that the PR merges cleanly, the claim after the answer leaves the branch as it is on GitHub

    @ac-3
    Scenario: A PR that merges cleanly keeps its head, and the claim pushes nothing
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And CI then passed on "f1x0001"
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR reviewer finds nothing on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then in the next claim the cell merged no base into the branch
      And in the next claim the cell pushed no commit
      And no "merge" attempt is recorded for the next claim
      And the head of PR 57's branch on the repo host is still "f1x0001"
      And the head of PR 57's branch on the repo host doesn't hold commit "b4se002" of "main"

    @ac-3
    Scenario: The PR merges cleanly even though "main" moved on twice while the question waited
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed at pr-review
      And CI on "f1x0001" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "f1x0001"
      And "main" then gained the commit "b4se003", which doesn't conflict with the branch
      And CI then passed on "f1x0001"
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR reviewer finds nothing on its next review
      When the owner answers the item's question
      And the next claim's cell runs from pr-review
      Then in the next claim the cell merged no base into the branch
      And the head of PR 57's branch on the repo host is still "f1x0001"
      And the item moves to InReview

  Rule: At open-pr, address or Green, the claim after the answer reads CI on the commit the question named, as it does at pr-review

    @ac-4
    Scenario Outline: CI failed on the commit <stage> pushed before the answer, so the item goes back to Green with that commit's failed checks and no base merge
      Given the <stage> stage pushed the commit "c1c1c01"
      And CI on "c1c1c01" stayed pending for 60 minutes, and the item moved to Needs input at <stage> with the pending-CI question about "c1c1c01"
      And CI then reported the check "ci" failed on "c1c1c01" at "https://github.com/acme/widgets/actions/runs/7202", failing the test "parses the config"
      And GitHub reports that PR 57 merges cleanly with its base
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the owner answers the item's question
      And the next claim's cell runs from <stage>
      Then in the next claim the first commit the factory read CI on was "c1c1c01"
      And in the next claim the cell merged no base into the branch before Green
      And in the next claim nothing was pushed to the item's branch before Green began
      And the branch's head was "c1c1c01" when Green began
      And Green's brief says CI failed on "c1c1c01"
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7202"
      And Green's brief names the test "parses the config"

      Examples:
        | stage   |
        | open-pr |
        | address |
        | green   |

    @ac-4
    Scenario Outline: CI passed on the commit <stage> pushed before the answer, so the run goes on past <stage> at that commit
      Given the <stage> stage pushed the commit "c1c1c01"
      And CI on "c1c1c01" stayed pending for 60 minutes, and the item moved to Needs input at <stage> with the pending-CI question about "c1c1c01"
      And CI then passed on "c1c1c01"
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR reviewer finds nothing on its first review
      When the owner answers the item's question
      And the next claim's cell runs from <stage>
      Then in the next claim the first commit the factory read CI on was "c1c1c01"
      And in the next claim the cell merged no base into the branch before <next stage>
      And in the next claim nothing was pushed to the item's branch before <next stage> began
      And the next claim ran <next stage> after <stage>
      And the branch's head was "c1c1c01" when <next stage> began

      Examples:
        | stage   | next stage  |
        | open-pr | pr-review   |
        | address | pr-review   |
        | green   | self-review |

    @ac-4
    Scenario: At address, the claim after the answer doesn't run the PR addresser again on the threads it already fixed
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser fixed the thread with the commit "c1c1c01", which address pushed
      And CI on "c1c1c01" stayed pending for 60 minutes, and the item moved to Needs input at address with the pending-CI question about "c1c1c01"
      And CI then passed on "c1c1c01"
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR reviewer finds nothing on its first review
      When the owner answers the item's question
      And the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And in the next claim the factory read CI on "c1c1c01" and on no other commit
      And in the next claim the PR reviewer reviewed "c1c1c01"
      And the item moves to InReview

  Rule: A claim after an answer to a question that blamed the base merges the base, as it does since #754

    @ac-5 @regression
    Scenario: An item answered on a question that blamed the base merges the base when it's claimed again
      Given the item waits in Needs input at the green stage on a question saying the base fails in the cell at commit "b4se001"
      And commit "b4se002" of "main" fixes the test "parses the config"
      And CI passes on commit "b4se002" of "main"
      And GitHub reports that PR 57 merges cleanly with its base
      When the owner answers the item's question
      And the next claim's cell runs from green
      Then when the green stage begins, the item's branch holds commit "b4se002" of "main"
      And the test "parses the config" passes on the item's branch

    @ac-5 @regression
    Scenario: The factory's own answer to a question that blamed the base merges the base too
      Given the item waits in Needs input at the green stage on a question saying the base fails in the cell at commit "b4se001"
      And CI passes on commit "b4se002" of "main"
      When the factory re-queues the item after the base passed
      And the next claim's cell runs from green
      Then when the green stage begins, the item's branch holds commit "b4se002" of "main"

    @ac-5 @ac-3
    Scenario: Of two items answered at the same stage, only the one whose question blamed the base merges it
      Given item 941 waits in Needs input at the green stage on a question saying the base fails in the cell at commit "b4se001"
      And item 942, with open PR 58, waits in Needs input at the green stage with the pending-CI question about its commit "c1c1c02"
      And CI then passed on "c1c1c02"
      And GitHub reports that PR 57 and PR 58 each merge cleanly with their base
      And CI passes on commit "b4se002" of "main"
      When the owner answers both items' questions
      And the cells claim both items again at the green stage
      Then when item 941's green stage begins, its branch holds commit "b4se002" of "main"
      And item 942's branch on the repo host is still at "c1c1c02" and doesn't hold commit "b4se002" of "main"
