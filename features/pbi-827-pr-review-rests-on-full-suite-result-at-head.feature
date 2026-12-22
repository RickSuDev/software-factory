@pbi-827
Feature: The PR review rests on a full-suite result on record at the head it reviews, so the PR reviewer runs no full suite and never approves provisionally
  The PR reviewer's brief says nothing about the full suite. So the reviewer runs the whole suite itself in the
  cell, which takes about 23 minutes in this repo and holds a WIP slot all that time. When that run can't finish or
  can't be read, the reviewer ends with APPROVED but calls the approval provisional, because no full-suite result
  was available. The PR review stage reads that answer as a plain APPROVED and moves the item to In review.
  With this item, when the factory knows of a full-suite result at the head the reviewer reviews, the reviewer's
  brief names it and tells the reviewer to run no full suite. That result is either a passing Green gate run at
  that head or a passing CI check that the Definition of Done's `ci:` line names. The brief still lets the
  reviewer run single scenarios and single test files to check a finding.
  The stage doesn't read an APPROVED that the reviewer calls provisional, for want of a full-suite result, as
  APPROVED. It asks the reviewer once, in the same session, to restate its answer, as it does today for an answer
  it can't read (PBI 190). A clean review with a full-suite result on record at its head still passes the stage,
  as it does today.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host and a fake clock,
  and read the brief the fake PR reviewer was given. A "round" is one review by the PR reviewer. The "reviewed
  head" is the commit the brief tells the reviewer to review.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
    And the repo's "commands.test" is "npm test"
    And the repo's "commands.lint" is "npm run lint"
    And the run's PR is open, and its branch is at "c0ffee1"

  Rule: When a full-suite result is on record at the reviewed head, the PR reviewer's brief names it and tells the reviewer to run no full suite, while allowing single scenarios and single test files

    @ac-1
    Scenario: The brief names a passing Green gate run at the reviewed head and tells the reviewer to run no full suite
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed
      When the cell runs the PR review
      Then the PR reviewer's brief tells it to review "c0ffee1"
      And the PR reviewer's brief says the full suite passed in Green's gate at "c0ffee1"
      And the PR reviewer's brief names the command "npm run bdd -- --tags \"not @local\""
      And the PR reviewer's brief names 12 scenarios passed and 0 failed
      And the PR reviewer's brief says not to run the full suite

    @ac-1
    Scenario: The brief names a passing CI check that the Definition of Done names, with its URL
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And no gate run passed at "c0ffee1" in any claim
      And CI reports the check "ci" passed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7001"
      When the cell runs the PR review
      Then the PR reviewer's brief says the full suite passed in the CI check "ci" at "c0ffee1"
      And the PR reviewer's brief names "https://github.com/acme/widgets/actions/runs/7001"
      And the PR reviewer's brief says not to run the full suite

    @ac-1
    Scenario: A Green gate run from an earlier claim at the reviewed head counts
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed in an earlier claim
      And that claim handed the run back before the PR review
      When the factory claims the run and its cell runs the PR review
      Then the PR reviewer's brief says the full suite passed in Green's gate at "c0ffee1"
      And the PR reviewer's brief says not to run the full suite

    @ac-1
    Scenario: The brief still allows single scenarios and single test files
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed
      When the cell runs the PR review
      Then the PR reviewer's brief says a single scenario can be run with "npm run bdd" and a "--tags" filter
      And the PR reviewer's brief says single test files may be run to check a finding

    @ac-1
    Scenario: After the addresser pushes a fix, the next round's brief names the result at the new head, not the old one
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed
      And the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with the commit "beef002"
      And CI reports the check "ci" passed on "beef002" at "https://github.com/acme/widgets/actions/runs/7002"
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs the PR review
      Then the PR reviewer's second brief says the full suite passed in the CI check "ci" at "beef002"
      And the PR reviewer's second brief names "https://github.com/acme/widgets/actions/runs/7002"
      And the PR reviewer's second brief doesn't say the full suite passed at "c0ffee1"
      And the PR reviewer's second brief says not to run the full suite

    @ac-1
    Scenario: A result at another commit doesn't stand in for the reviewed head
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's gate passed at "a11ce00" with 12 scenarios passed and none failed
      And CI reports the check "ci" passed on "a11ce00" at "https://github.com/acme/widgets/actions/runs/7000"
      And CI reports the check "ci" passed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7001"
      When the cell runs the PR review
      Then the PR reviewer's brief says the full suite passed in the CI check "ci" at "c0ffee1"
      And the PR reviewer's brief doesn't say the full suite passed at "a11ce00"
      And the PR reviewer's brief doesn't name "https://github.com/acme/widgets/actions/runs/7000"

    @ac-1
    Scenario: A Green gate run that failed at the reviewed head isn't named as a passing result
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's gate failed at "c0ffee1" with 11 scenarios passed and 1 failed in an earlier claim
      And CI reports the check "ci" passed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7001"
      When the factory claims the run and its cell runs the PR review
      Then the PR reviewer's brief says the full suite passed in the CI check "ci" at "c0ffee1"
      And the PR reviewer's brief doesn't say the full suite passed in Green's gate at "c0ffee1"

  Rule: An APPROVED the reviewer calls provisional, for want of a full-suite result, isn't read as APPROVED, and the reviewer is asked once to restate

    Background:
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed

    @ac-2
    Scenario: A provisional APPROVED gets one restate in the same reviewer session
      Given the PR reviewer's first review reports no finding and ends with the lines:
        | line                                                                                   |
        | Approval is provisional: no full-suite result was available, so I couldn't confirm it. |
        | APPROVED                                                                               |
      And the PR reviewer restates its answer as APPROVED
      When the cell runs the PR review
      Then the factory asked the PR reviewer to restate its answer once
      And the restate went to the same PR reviewer session as its first review
      And the restate request says the approval was called provisional for want of a full-suite result

    @ac-2
    Scenario: The provisional APPROVED alone doesn't pass the stage
      Given the PR reviewer's first review reports no finding and ends with the lines:
        | line                                                                          |
        | Provisionally approved, pending a full-suite run I couldn't get a result for. |
        | APPROVED                                                                      |
      And the PR reviewer restates its answer as APPROVED
      When the cell runs the PR review
      Then the PR review stage passed only after the restate
      And the item moves to InReview only after the restate

    @ac-2
    Scenario: A restated answer that is still a provisional APPROVED doesn't pass the stage
      Given the PR reviewer's first review reports no finding and ends with the lines:
        | line                                                                                   |
        | Approval is provisional: no full-suite result was available, so I couldn't confirm it. |
        | APPROVED                                                                               |
      And the PR reviewer restates its answer with the same lines
      When the cell runs the PR review
      Then the factory asked the PR reviewer to restate its answer once
      And the PR review stage didn't pass
      And the item doesn't move to InReview

    @ac-2
    Scenario: A provisional APPROVED in a later round gets its own restate
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with the commit "beef002"
      And Green's gate passed at "beef002" with 12 scenarios passed and none failed
      And the PR reviewer's second review finds that thread fixed, with no new finding, and ends with the lines:
        | line                                                              |
        | This approval is provisional: no full-suite result was available. |
        | APPROVED                                                          |
      And the PR reviewer restates its second review as APPROVED
      When the cell runs the PR review
      Then the factory asked the PR reviewer to restate its second review once
      And the restate went to the same PR reviewer session as its second review

    @ac-2
    Scenario: The restate counts as no round of the review and no new attempt at the stage
      Given the PR reviewer's first review reports no finding and ends with the lines:
        | line                                                                                   |
        | Approval is provisional: no full-suite result was available, so I couldn't confirm it. |
        | APPROVED                                                                               |
      And the PR reviewer restates its answer as APPROVED
      When the cell runs the PR review
      Then the PR review stage ran 1 round
      And the PR review stage has 1 attempt
      And the stage's log shows the restate on round 1, saying the approval was called provisional

  Rule: A clean review with a full-suite result on record at the reviewed head passes the stage and moves the item to In review, as it does today

    @ac-3 @regression
    Scenario: A clean review with a passing Green gate run at the reviewed head passes the stage
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed
      And no thread of the factory's on the PR is open
      And the PR reviewer's first review reports no finding and ends with the line "APPROVED"
      When the cell runs the PR review
      Then the factory didn't ask the PR reviewer to restate its answer
      And the PR review stage passed
      And the item moves to InReview

    @ac-3 @regression
    Scenario: A clean review with a passing CI check at the reviewed head passes the stage
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And no gate run passed at "c0ffee1" in any claim
      And CI reports the check "ci" passed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7001"
      And no thread of the factory's on the PR is open
      And the PR reviewer's first review reports no finding and ends with the line "APPROVED"
      When the cell runs the PR review
      Then the PR review stage passed
      And the item moves to InReview

    @ac-3 @regression
    Scenario: A clean APPROVED that cites the full-suite result on record isn't mistaken for a provisional one
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed
      And no thread of the factory's on the PR is open
      And the PR reviewer's first review reports no finding and ends with the lines:
        | line                                                                              |
        | The full suite passed in Green's gate at c0ffee1, so I ran only single scenarios. |
        | APPROVED                                                                          |
      When the cell runs the PR review
      Then the factory didn't ask the PR reviewer to restate its answer
      And the PR review stage passed
      And the item moves to InReview

    @ac-3 @regression
    Scenario: A round that settles the last open thread with no new finding passes the stage
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's gate passed at "c0ffee1" with 12 scenarios passed and none failed
      And the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with the commit "beef002"
      And CI reports the check "ci" passed on "beef002" at "https://github.com/acme/widgets/actions/runs/7002"
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs the PR review
      Then the factory resolved the thread for "This misses the VAT."
      And the PR review stage passed
      And the item moves to InReview
