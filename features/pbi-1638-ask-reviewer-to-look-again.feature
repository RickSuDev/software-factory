@pbi-1638
Feature: The factory asks a reviewer to look again once it has dealt with the changes they asked for
  When a trusted person asks for changes on a PR, the item goes back to address, which deals with them. The
  factory's own PR review then looks at the new head, and the item returns to In review. Today nobody tells the
  person who asked for the changes that the PR is ready for them again.
  With this item, the factory requests a review on GitHub from each trusted person whose latest review still asks
  for changes, once its own PR review has passed and before the item reaches In review. A person whose latest
  review approves the PR is left alone. While CI or the PR review still has work to send back, nobody is asked.
  A later review that only comments changes nothing: as on GitHub, the earlier approval or request still stands.
  The scenarios run the cell engine against a fake control plane, a fake agent and a fake repo host, so cells run
  them all. "octo" and "ricksu978" are trusted people and "mallory" isn't. The repo's own list of reviewers, whom
  the factory asks when it first hands a PR over, names only "quinn" unless a scenario says otherwise.

  Background:
    Given a run for item 482 whose PR is in review
    And "octo" and "ricksu978" are trusted people, and "mallory" isn't
    And the repo's own list of reviewers names only "quinn"
    And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
    And that thread is part of a review by "octo" that asks for changes
    And CI passes on every commit unless a scenario says otherwise

  Rule: Once address has dealt with a trusted person's changes and the PR review passes, the factory requests a review from that person before the item reaches In review

    @ac-1
    Scenario: The person whose changes were made is asked to look again before the item reaches In review
      Given the PR addresser fixes the person's thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview
      And the item moves to InReview

    @ac-1
    Scenario: A person whose comment was answered with a reply alone is asked to look again too
      Given the PR addresser answers the person's thread with a reply and no new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview

    @ac-1
    Scenario: When the PR review has a finding of its own, the person is asked only once that finding is dealt with
      Given the PR addresser fixes the person's thread with a new commit
      And the PR reviewer reports a finding "This misses the VAT." on line 20 of "src/totals.ts" on its first review
      And the PR addresser fixes that finding with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then the PR reviewer ran 2 times
      And the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview

    @ac-1
    Scenario: Someone who isn't trusted and asked for changes isn't asked to look again
      Given "mallory" has also left a review on the PR that asks for changes
      And the PR addresser fixes the person's thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "octo" 1 time
      And the factory requested no review from "mallory"

  Rule: When the work waited for CI between claims, the claim whose PR review passes requests the review

    @ac-2
    Scenario: Address ended its claim to wait for CI, and the next claim's PR review passes
      Given address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And CI has since passed on "m3rge01"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview

    @ac-2
    Scenario: The PR review ended its claim to wait for CI on a later fix, and the next claim resumes at the PR review and passes
      Given address dealt with the changes in an earlier claim
      And the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed and pr-review ended its claim while CI on it was still running
      And CI has since passed on "f1x0001"
      And the PR reviewer finds nothing on its next review
      When the next claim's cell runs from pr-review
      Then the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview

  Rule: Of the trusted people who reviewed the PR, only those whose latest review asks for changes are asked to look again

    @ac-3
    Scenario: A person who approved the PR isn't asked, and the person who asked for changes is
      Given "ricksu978" has also left a review on the PR that approves it
      And the PR addresser fixes the person's thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "octo" 1 time
      And the factory requested no review from "ricksu978"

    @ac-3
    Scenario: A person who asked for changes and approved the PR later isn't asked
      Given "ricksu978" has left these reviews on the PR, oldest first:
        | review           |
        | asks for changes |
        | approves         |
      And the PR addresser fixes the person's thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "octo" 1 time
      And the factory requested no review from "ricksu978"

    @ac-3
    Scenario: A person who approved the PR and asked for changes later is asked
      Given "ricksu978" has left these reviews on the PR, oldest first:
        | review           |
        | approves         |
        | asks for changes |
      And the PR addresser fixes the person's thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "ricksu978" 1 time
      And the factory requested a review from "octo" 1 time

    @ac-3
    Scenario: A person who asked for changes and later left a review that only comments is asked
      Given "octo" has since left a review on the PR that only comments
      And the PR addresser fixes the person's thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview

    @ac-3
    Scenario: A person who approved the PR isn't asked after a trip back to Green, even when the repo's own list names them
      Given the repo's own list of reviewers names only "ricksu978"
      And "ricksu978" has also left a review on the PR that approves it
      And the PR addresser answers the person's thread with a reply and no new commit
      And address pushes the commit "m3rge01"
      And CI reports the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory requested a review from "octo" 1 time
      And the factory requested no review from "ricksu978"

  Rule: When CI fails on what address pushed, nobody is asked until the PR review has passed on Green's fix

    @ac-4
    Scenario: CI fails on address's commit, and the person is asked only after Green's fix passes the PR review
      Given the PR addresser answers the person's thread with a reply and no new commit
      And address pushes the commit "m3rge01"
      And CI reports the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the cell ran these stages, in order:
        | stage       |
        | address     |
        | green       |
        | self-review |
        | open-pr     |
        | pr-review   |
      And the factory requested no review from anyone before the PR review passed
      And the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview

    @ac-4
    Scenario: The next claim finds that CI failed on address's commit, and the person is asked only after Green's fix passes the PR review
      Given address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the next claim's first stages, in order, were:
        | stage   |
        | address |
        | green   |
      And the factory requested no review from anyone before the PR review passed
      And the factory requested a review from "octo" 1 time
      And the factory requested that review after the PR review passed and before the item moved to InReview
