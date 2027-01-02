@pbi-1549
Feature: A review GitHub already accepted isn't posted again when the lookup of its threads fails
  The PR review stage posts each round's findings as one review, with a line comment for each finding. GitHub answers
  with the review but not with the threads its line comments opened, so the factory looks those up in a second call.
  Today, when that lookup fails, the whole post counts as failed, though the review is already on the PR. The attempt
  ends, and the next one reviews the same head and posts a second review with the same findings.
  With this item, a failed lookup never leads to a second post. The factory asks for the threads again. When the lookup
  still fails as the attempt ends, the next attempt at that head finds the review on the PR and takes up its threads.
  A review GitHub refused was never on the PR, so the stage posts it when it tries again, as today.
  Every scenario runs the engine and the factory's own GitHub adapter against a fake control plane, a fake agent, a fake
  GitHub and a fake clock, so waiting takes no time. The fake GitHub acts as GitHub does: a review it accepts is on the
  PR at once, with one thread for each line comment, and a review it refuses leaves nothing there. The "thread lookup"
  is the call that asks for the threads of a review just accepted. A thread is "one of the PR reviewer's own" when the
  factory tracks it: the reviewer's next brief lists it to check, and the factory resolves it once it's fixed. The
  "first head" is the PR's head at the first review. An "attempt" is one run of the PR review stage. A failed or stopped
  one ends its cell's claim, and the next claim's cell makes the next attempt.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise
    And the PR's diff at every head covers lines 1 to 50 of "src/totals.ts" and lines 1 to 30 of "src/totals.test.ts", unless a scenario says otherwise

  Rule: When the thread lookup fails once and then answers, the same attempt goes on with the one review and its threads

    @ac-1
    Scenario Outline: The thread lookup fails once with <failure>
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And GitHub accepts that review, and the thread lookup after it fails once with <failure> and then answers
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then GitHub was asked to post exactly 1 review at the PR's first head
      And the PR holds exactly 1 review by the factory at its first head
      And the PR reviewer's second brief holds "This misses the VAT." on "src/totals.ts:12" as one of its own threads to check
      And the factory resolved the thread "This misses the VAT." on GitHub
      And the PR review stage passed on its first attempt
      And the item moves to InReview

      Examples:
        | failure              |
        | a 502                |
        | a dropped connection |
        | a timeout            |

    @ac-1
    Scenario: Every thread of the review is recorded when the lookup answers the second time
      Given the PR reviewer reports these findings on its first review:
        | path               | line | finding              |
        | src/totals.ts      | 12   | This misses the VAT. |
        | src/totals.test.ts | 20   | Add a test for zero. |
      And GitHub accepts that review, and the thread lookup after it fails once with a 502 and then answers
      And the PR addresser fixes both with a new commit
      And the PR reviewer finds both threads fixed on its second review, with no new finding
      When the cell runs
      Then the PR holds exactly 1 review by the factory at its first head
      And the PR reviewer's second brief holds "This misses the VAT." on "src/totals.ts:12" as one of its own threads to check
      And the PR reviewer's second brief holds "Add a test for zero." on "src/totals.test.ts:20" as one of its own threads to check
      And the factory resolved the thread "This misses the VAT." on GitHub
      And the factory resolved the thread "Add a test for zero." on GitHub

    @ac-1
    Scenario: A person's thread opened before the lookup answers isn't recorded as the factory's
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And GitHub accepts that review, and the thread lookup after it fails once with a 502 and then answers
      And a trusted person opens a thread "Why not use the tax table?" on line 12 of "src/totals.ts" before the lookup answers
      And the PR addresser fixes "This misses the VAT." with a new commit
      And the PR reviewer finds "This misses the VAT." fixed on its second review, with no new finding
      When the cell runs
      Then the PR holds exactly 1 review by the factory at its first head
      And the PR reviewer's second brief holds "This misses the VAT." on "src/totals.ts:12" as one of its own threads to check
      And the PR reviewer's second brief doesn't hold "Why not use the tax table?" as one of its own threads
      And the thread "Why not use the tax table?" is still open on GitHub

  Rule: When the thread lookup fails until the attempt ends, the next attempt at the same head takes up the review already on the PR

    @ac-2
    Scenario Outline: The lookup keeps failing until the attempt is <ended>
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" each time it reviews the PR's first head
      And GitHub accepts the first attempt's review, and every thread lookup in that attempt fails with <failure>
      And the first attempt is <ended>, with the PR still at its first head
      And GitHub answers every call in the next attempt
      And in the next attempt the PR addresser fixes "This misses the VAT." with a new commit
      And the PR reviewer finds "This misses the VAT." fixed when it reviews that new commit, with no new finding
      When the PR review stage runs its first attempt and then its next one
      Then GitHub was asked to post exactly 1 review at the PR's first head, over both attempts
      And the PR holds exactly 1 review by the factory at its first head
      And in the next attempt the PR addresser was handed the thread that review opened for "This misses the VAT."
      And in the next attempt the PR reviewer's brief for the new commit holds "This misses the VAT." once, as one of its own threads to check
      And the factory resolved the thread "This misses the VAT." on GitHub
      And the item moves to InReview

      Examples:
        | ended   | failure                                      |
        | failed  | a 502                                        |
        | stopped | a refusal because its rate limit was reached |

    @ac-2
    Scenario: The next attempt records every thread of the review it finds
      Given the PR reviewer reports these findings each time it reviews the PR's first head:
        | path               | line | finding              |
        | src/totals.ts      | 12   | This misses the VAT. |
        | src/totals.test.ts | 20   | Add a test for zero. |
      And GitHub accepts the first attempt's review, and every thread lookup in that attempt fails with a 502
      And the first attempt is failed, with the PR still at its first head
      And GitHub answers every call in the next attempt
      And in the next attempt the PR addresser fixes both findings with a new commit
      And the PR reviewer finds both findings fixed when it reviews that new commit, with no new finding
      When the PR review stage runs its first attempt and then its next one
      Then the PR holds exactly 1 review by the factory at its first head
      And the PR holds exactly 1 thread by the factory for "This misses the VAT."
      And the PR holds exactly 1 thread by the factory for "Add a test for zero."
      And in the next attempt the PR addresser was handed the thread that review opened for "This misses the VAT."
      And in the next attempt the PR addresser was handed the thread that review opened for "Add a test for zero."
      And the factory resolved the thread "This misses the VAT." on GitHub
      And the factory resolved the thread "Add a test for zero." on GitHub

  Rule: A review GitHub refused is posted when the stage tries again, as today
    These scenarios pass before the build. They guard that no other review on the PR is taken for the refused one.

    @ac-3 @regression
    Scenario: A review refused with a 422 is posted again in the same attempt, with its finding in the summary
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And GitHub refuses the first review it is asked to post with a 422, and accepts every later one
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that finding fixed on its second review, with no new finding
      When the cell runs
      Then GitHub was asked to post exactly 2 reviews at the PR's first head
      And the PR holds exactly 1 review by the factory at its first head
      And that review on GitHub has no line comments, and its summary holds "This misses the VAT."
      And the PR review stage passed on its first attempt

    @ac-3 @regression
    Scenario: A review refused until the attempt ends is posted by the next attempt
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" each time it reviews the PR's first head
      And GitHub refuses every review it is asked to post in the first attempt with a 502
      And the first attempt is failed, with the PR still at its first head
      And GitHub answers every call in the next attempt
      And in the next attempt the PR addresser fixes "This misses the VAT." with a new commit
      And the PR reviewer finds "This misses the VAT." fixed when it reviews that new commit, with no new finding
      When the PR review stage runs its first attempt and then its next one
      Then the PR held no review by the factory when the first attempt ended
      And the PR holds exactly 1 review by the factory at its first head
      And that review on GitHub has a line comment "This misses the VAT." on line 12 of "src/totals.ts"
      And the factory resolved the thread "This misses the VAT." on GitHub

    @ac-3 @regression
    Scenario: A person's review at the same head isn't taken for the one GitHub refused
      Given a trusted person posted a review on the PR at its first head, with a thread "Why not use the tax table?" on line 12 of "src/totals.ts"
      And the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" each time it reviews the PR's first head
      And GitHub refuses every review it is asked to post in the first attempt with a 502
      And the first attempt is failed, with the PR still at its first head
      And GitHub answers every call in the next attempt
      And in the next attempt the PR addresser fixes "This misses the VAT." with a new commit
      And the PR reviewer finds "This misses the VAT." fixed when it reviews that new commit, with no new finding
      When the PR review stage runs its first attempt and then its next one
      Then the PR holds exactly 1 review by the factory at its first head
      And that review on GitHub has a line comment "This misses the VAT." on line 12 of "src/totals.ts"

    @ac-3 @regression
    Scenario: The factory's earlier review at the same head isn't taken for the one GitHub refused
      Given the PR reviewer reports a finding "Rename this variable." on line 40 of "src/totals.ts" on its first review
      And GitHub accepts that review and answers the thread lookup after it
      And the PR addresser replies "The name matches the invoice field, so it stays." on that thread, with no code change
      And the PR reviewer accepts that reply each time it reviews the PR's first head again, with no new finding
      And GitHub refuses every later review it is asked to post in the first attempt with a 502
      And the first attempt is failed, with the PR still at its first head
      And GitHub answers every call in the next attempt
      When the PR review stage runs its first attempt and then its next one
      Then the PR held exactly 1 review by the factory when the first attempt ended
      And the PR holds exactly 2 reviews by the factory at its first head
      And the factory resolved the thread "Rename this variable." on GitHub
      And the item moves to InReview
