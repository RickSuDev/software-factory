@pbi-1763
Feature: An item whose Open PR passed before its claim ended goes on to PR review, instead of running Open PR again
  While the factory drains or a restart is being prepared, or once a slot on loan is taken back, a cell finishes its
  stage and ends its claim at that stage boundary. The item then waits in Queued at its next stage. Open PR was an
  exception: an item whose Open PR had just passed waited at Open PR, so its next claim ran Open PR's agent again on
  a PR that was already open, before the PR review could start.
  With this item, such an item waits at pr-review, and its next claim starts with the PR review. That claim still
  merges the base and waits for CI as any claim at pr-review does. The PR review still asks people to look at the PR
  once it passes, and still sends a stale PR body back to Open PR and a failed line about the branch back to Green.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. The rest run
  the cell engine against a fake control plane, agent, repo host and CI. In those, the item is 1763, its base is
  "main" and its PR is 57, whose head is "c0ffee1". "The next claim" is a new cell that starts at the stage the run
  recorded when the claim before it ended. A line "about the PR body" judges the body the PR has, and a line "about
  the branch" judges the change itself.

  Rule: When a claim ends at the stage boundary after Open PR passed, the item waits in Queued at pr-review

    @ac-1 @db
    Scenario Outline: An item whose Open PR passes <when> waits in Queued at pr-review
      Given the control plane is running with a fake board
      And item "A" is at open-pr in cell "cell-a" with a live lease
      And <condition>
      When cell "cell-a" runs open-pr to the end and open-pr passes
      Then item "A" is "Queued"
      And item "A" holds no lease
      And item "A"'s run's next stage is pr-review
      And no attempt of item "A"'s run is recorded as stopped

      Examples:
        | when                              | condition                                                                         |
        | while the factory drains          | an operator drained the factory with the reason "upgrading Docker" 2 minutes ago |
        | while a restart is being prepared | an operator prepared a restart 2 minutes ago                                      |

    @ac-1 @db
    Scenario: An item whose Open PR passes after its slot on loan was taken back waits in Queued at pr-review
      Given the control plane is running with a fake board
      And item "A" is at open-pr in cell "cell-a" with a live lease
      And item "A" works in a slot on loan, which the scheduler has taken back for its lender
      When cell "cell-a" runs open-pr to the end and open-pr passes
      Then item "A" is "Queued"
      And item "A" holds no lease
      And item "A"'s run's next stage is pr-review

    @ac-1 @regression
    Scenario Outline: A cell whose Open PR passes <when> starts no PR review in that claim
      Given a run for item 1763 that is at open-pr's first attempt
      And <condition>
      When open-pr passes
      Then the cell reports open-pr's first attempt as passed
      And the cell starts no pr-review attempt
      And the cell ends its claim at the stage boundary and exits

      Examples:
        | when                              | condition                           |
        | while the factory drains          | the factory is draining             |
        | while a restart is being prepared | the factory is preparing to restart |

  Rule: The next claim starts with the PR review, and Open PR's agent doesn't run again

    @ac-2 @db
    Scenario: Once the drain is cleared, the item is claimed again at pr-review
      Given the control plane is running with a fake board
      And item "A" is at open-pr in cell "cell-a" with a live lease
      And an operator drained the factory with the reason "upgrading Docker" 2 minutes ago
      And cell "cell-a" ran open-pr to the end and open-pr passed
      And CI has passed on the head of item "A"'s PR
      When an operator resumes the factory with the reason "done upgrading"
      And the scheduler ticks
      Then a cell starts for item "A"
      And item "A"'s run resumes at pr-review

    @ac-2
    Scenario: The next claim reviews the PR at the head Open PR left
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And "main" has gained no commit since
      And CI has passed on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the stages of the next claim, in order, were:
        | stage     |
        | pr-review |
      And Open PR's agent didn't run in the next claim
      And the PR reviewer reviewed "c0ffee1" in the next claim
      And the next claim pushed no commit

  Rule: A next claim that merges the base waits for CI at pr-review

    @ac-3
    Scenario: CI still runs on the merge of main, so the claim ends and the run stays at pr-review
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI is still running on the next claim's merge of "main" when the claim reads it
      When the item's next claim runs
      Then the next claim pushed a merge of "b4se002" to the PR's branch
      And the next claim ended through "ci_pending", waiting on that merge
      And the item waits in Queued with its run at pr-review
      And Open PR's agent didn't run in the next claim
      And the PR reviewer didn't run in the next claim

    @ac-3
    Scenario: Once CI passes on the merge of main, the claim after it reviews the merge
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And the next claim merged "b4se002" into the branch and ended while CI on that merge was still running
      And CI has since passed on that merge
      And the PR reviewer finds nothing on its first review
      When the claim after that runs
      Then the PR reviewer reviewed the merge of "b4se002"
      And Open PR's agent hasn't run since the claim that opened the PR
      And the item moves to InReview

    @ac-3
    Scenario: CI fails on the merge of main, so the PR review sends the item back to Green
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI fails the check "ci" on the next claim's merge of "main", and passes after Green's fix
      When the item's next claim runs
      Then the first stages of the next claim, in order, were:
        | stage     |
        | pr-review |
        | green     |
      And Green's first brief in the next claim names the failed check "ci"
      And the PR reviewer never reviewed the merge CI failed on

  Rule: A PR review that approves in a later claim hands the PR over as one in Open PR's own claim does

    @ac-4
    Scenario: The repo's own reviewers are asked to look, and the item moves to In review
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And the repo's own list of reviewers names only "quinn"
      And CI has passed on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then Open PR's agent didn't run in the next claim
      And nobody was asked to look at the PR before the PR review passed
      And "quinn" was asked to look at the PR 1 time
      And the item moves to InReview
      And the item's move to InReview names the PR's risk tier

    @ac-4
    Scenario: The PR's body keeps Open PR's summary and says how many rounds the PR review took
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And that claim's Open PR wrote a summary that says "Totals now include VAT."
      And CI has passed on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then Open PR's agent didn't run in the next claim
      And the PR body holds "Totals now include VAT."
      And the PR body holds "PR review took 1 round."
      And the item moves to InReview

    @ac-4
    Scenario: On a PR people have already reviewed, the person who asked for changes is asked to look again
      Given item 1763's PR went back to address because the trusted person "octo" asked for changes
      And address dealt with them, CI failed on its commit, and Green, Self-review and Open PR then passed
      And that claim ended after Open PR because the factory was draining
      And the repo's own list of reviewers names only "quinn"
      And CI has passed on the PR's head
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then Open PR's agent didn't run in the next claim
      And "octo" was asked to look at the PR 1 time
      And "quinn" wasn't asked to look at the PR
      And the item moves to InReview

  Rule: A PR review in a later claim sends a stale PR body back to Open PR, and a failed line about the branch back to Green

    @ac-5
    Scenario: Only a line about the PR body fails, so Open PR writes the body again from that finding
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI passes on the next claim's merge of "main"
      And at that merge only the "Live evidence" line, a line about the PR body, fails, until Open PR writes the body again
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the stages of the next claim, in order, were:
        | stage     |
        | pr-review |
        | open-pr   |
        | pr-review |
      And Open PR's first brief in the next claim names the "Live evidence" line's finding
      And no Green attempt started in the next claim
      And the item moves to InReview

    @ac-5
    Scenario: A line about the branch fails, so the item goes back to Green with that finding
      Given item 1763's Open PR passed in an earlier claim, which ended there because the factory was draining
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI passes on every commit the next claim pushes
      And at the merge of "main" only the line about the spec, a line about the branch, fails, until Green changes the spec
      When the item's next claim runs
      Then the first stages of the next claim, in order, were:
        | stage     |
        | pr-review |
        | green     |
      And Green's first brief in the next claim names the finding about the spec

    @ac-5 @regression
    Scenario: The claim ends just after the PR review sent the body back, and the next claim starts with Open PR
      Given the PR addresser fixed a finding in the same claim as Open PR, and CI passed on the fix
      And at that fix only the "Live evidence" line failed, so the PR review sent item 1763 back to Open PR
      And that claim ended there because the factory was draining
      When the item's next claim runs
      Then the first stage of the next claim was open-pr
      And Open PR's first brief in the next claim names the "Live evidence" line's finding

  Rule: When the claim ends after the PR review sent the item back to Green, the next claim runs Green before any PR review

    @regression
    Scenario: CI failed on the PR addresser's fix, and the next claim runs Green on that failure
      Given the PR addresser fixed a finding in the same claim as Open PR, and CI failed the check "ci" on the fix
      And the PR review sent item 1763 back to Green, and that claim ended there because the factory was draining
      When the item's next claim runs
      Then the PR reviewer didn't run in the next claim before Green
      And Green's first brief in the next claim names the failed check "ci"

    @regression
    Scenario: A line about the branch failed at the PR addresser's fix, and the next claim runs Green on that finding
      Given the PR addresser fixed a finding in the same claim as Open PR, and CI passed on the fix
      And at that fix only the line about the spec failed, so the PR review sent item 1763 back to Green
      And that claim ended there because the factory was draining
      And the line about the spec still fails until Green changes the spec
      When the item's next claim runs
      Then the PR reviewer didn't run in the next claim before Green
      And Green's first brief in the next claim names the finding about the spec

    @regression
    Scenario: Green's attempt then failed, and the next claim runs Green's next attempt on what it found
      Given the PR addresser fixed a finding in the same claim as Open PR, and CI failed the check "ci" on the fix
      And the PR review sent item 1763 back to Green, whose attempt failed the test "totals include VAT"
      And that claim ended there because the factory was draining
      When the item's next claim runs
      Then the PR reviewer didn't run in the next claim before Green
      And Green's first brief in the next claim names the test "totals include VAT"

  Rule: When nothing ends the claim, the PR review starts in the same claim as Open PR

    @ac-6 @regression
    Scenario: With no drain, restart or recalled loan, the cell goes from Open PR to the PR review
      Given a run for item 1763 that is at open-pr's first attempt
      And the factory is not draining
      When open-pr passes
      Then the cell reports open-pr's first attempt as passed
      And the cell starts pr-review's first attempt
      And the cell never ended its claim between the two stages

    @ac-6 @db @regression
    Scenario: The item stays in progress in the same cell when its Open PR passes
      Given the control plane is running with a fake board
      And item "A" is at open-pr in cell "cell-a" with a live lease
      When cell "cell-a" runs open-pr to the end and open-pr passes
      Then cell "cell-a" starts pr-review's first attempt for item "A"
      And item "A" is "InProgress"

    @regression
    Scenario: On a repo host that can't hold the factory's PR review, Open PR hands the PR over itself
      Given a run for item 1763 that is at open-pr's first attempt
      And the repo host has no way to post a PR review
      When open-pr passes
      Then the cell starts no pr-review attempt
      And the item moves to InReview
