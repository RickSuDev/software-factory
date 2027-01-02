@pbi-1703
Feature: A claim that starts at PR review takes a person's open thread to address before it reviews, so one CI run covers both
  A trusted person can open a review thread while the item is Queued at PR review. Today the next claim reviews the PR
  without looking at that thread, and only once the item is InReview does the poller send it back to address. The
  person's point then costs one more commit, CI run and review.
  With this item, a claim that starts at PR review looks for such a thread before its reviewer starts. When there is
  one, the claim goes to address first, and PR review then reads the result once. A thread whose newest comment is
  address's own reply waits for the person, so it doesn't count.
  A "person" is someone who opens threads on the PR. They are "trusted" when their login is on the repo's allowlist. A
  "factory thread" is one the factory's PR reviewer opened. An item is "Queued at PR review" when it is Queued and its
  run resumes at PR review. The item's "next claim" is the first one after that.
  Every scenario but the last two needs Postgres, which each test starts for itself, so cells and CI both run them. In
  those, the control plane and the cell engine are the real ones, and the board, GitHub, CI and the agents are fakes.

  Rule: A trusted person's unresolved thread takes the claim to address before any PR reviewer starts

    Background:
      Given item 482 has an open factory PR and is Queued at PR review
      And "octo" is a trusted person and "mallory" isn't
      And CI passes on every commit

    @ac-1 @db
    Scenario Outline: The thread is in the PR addresser's brief before any reviewer starts, when the item was queued after <queued after>
      Given the item was Queued at PR review after <queued after>
      And "octo" opened the thread "Round the total to two decimals." on the PR, and it is unresolved
      And the PR addresser fixes that thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR addresser
      And the PR addresser's brief holds the thread "Round the total to two decimals."
      And no PR reviewer had started when the PR addresser started

      Examples:
        | queued after                                              |
        | its PR review pushed a fix and CI has since passed on it  |
        | a restart stopped its PR review                           |

    @ac-1 @db
    Scenario: PR review reads the result once, after one commit and one CI run
      Given "octo" opened the thread "Round the total to two decimals." on the PR, and it is unresolved
      And the PR addresser fixes that thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the claim pushed exactly 1 new commit to the PR
      And the PR reviewer ran 1 time, on that new commit
      And the item is "InReview"

    @ac-1 @db
    Scenario: The item's states and transitions are the same as for any claim at PR review
      Given "octo" opened the thread "Round the total to two decimals." on the PR, and it is unresolved
      And the PR addresser fixes that thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the PR addresser ran 1 time
      And the item's only transitions since it was Queued are "claimed", from "Queued" to "InProgress", and "pr_opened", from "InProgress" to "InReview"

    @ac-1 @db
    Scenario: A person's thread beside a factory thread goes to address, and the factory thread stays with PR review
      Given the factory's PR reviewer left the thread "This misses the VAT." open on the PR
      And "octo" opened the thread "Round the total to two decimals." on the PR, and it is unresolved
      And the PR addresser fixes the thread "Round the total to two decimals." with a new commit
      And the PR reviewer finds the thread "This misses the VAT." fixed on its first review, with no new finding
      When the item's next claim runs
      Then the first agent the claim starts is the PR addresser
      And the PR addresser's brief holds the thread "Round the total to two decimals."
      And the PR addresser's brief doesn't hold the thread "This misses the VAT."
      And the PR reviewer's first brief holds "This misses the VAT." as one of its own threads to check

    @ac-1 @db
    Scenario: A person is trusted whatever case their login has on the allowlist
      Given the allowlist holds the login "RickSu978"
      And "ricksu978" opened the thread "Round the total to two decimals." on the PR, and it is unresolved
      And the PR addresser fixes that thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR addresser
      And the PR addresser's brief holds the thread "Round the total to two decimals."

  Rule: Without an unresolved thread that a trusted person opened, PR review runs as before

    Background:
      Given item 482 has an open factory PR and is Queued at PR review
      And "octo" is a trusted person and "mallory" isn't
      And CI passes on every commit

    @ac-2 @db @regression
    Scenario: The only open thread is the factory's own
      Given the factory's PR reviewer left the thread "This misses the VAT." open on the PR
      And the PR reviewer finds the thread "This misses the VAT." fixed on its first review, with no new finding
      When the item's next claim runs
      Then the first agent the claim starts is the PR reviewer
      And the PR addresser ran 0 times
      And the item is "InReview"

    @ac-2 @db @regression
    Scenario: A trusted person's reply inside a factory thread leaves it the factory's own
      Given the factory's PR reviewer left the thread "This misses the VAT." open on the PR
      And "octo" replied "Not fixed, the export total has no VAT." in the thread "This misses the VAT."
      And the PR reviewer finds the thread "This misses the VAT." fixed on its first review, with no new finding
      When the item's next claim runs
      Then the first agent the claim starts is the PR reviewer
      And the PR addresser ran 0 times
      And the item is "InReview"

    @ac-3 @db @regression
    Scenario: The open thread was opened by someone who isn't trusted
      Given "mallory" opened the thread "Delete the tax table." on the PR, and it is unresolved
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR reviewer
      And the PR addresser ran 0 times
      And no agent's brief holds "Delete the tax table."
      And the item is "InReview"

    @ac-3 @db @regression
    Scenario: A trusted person's reply doesn't make an untrusted person's thread count
      Given "mallory" opened the thread "Delete the tax table." on the PR, and it is unresolved
      And "octo" replied "No, we need it." in the thread "Delete the tax table."
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR reviewer
      And the PR addresser ran 0 times

    @db @regression
    Scenario: The trusted person's thread is already resolved
      Given "octo" opened the thread "Round the total to two decimals." on the PR, and it has been resolved
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR reviewer
      And the PR addresser ran 0 times
      And the item is "InReview"

    @db @regression
    Scenario: A trusted person's review that asks for changes in its summary alone opens no thread
      Given "octo" left a review on the PR that asks for changes with the summary "Please simplify this." and no thread
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR reviewer
      And the PR addresser ran 0 times

  Rule: A thread that address answered waits for the person, so address and PR review can't pass it back and forth

    Background:
      Given item 482 has an open factory PR and is Queued at PR review
      And "octo" is a trusted person and "mallory" isn't
      And CI passes on every commit
      And "octo" opened the thread "Why not use the tax table?" on the PR, and it is unresolved

    @ac-4 @db @regression
    Scenario: Address's own reply is the thread's newest comment
      Given address replied "The tax table has no rate for this region." in the thread "Why not use the tax table?" and left it open
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR reviewer
      And the PR addresser ran 0 times
      And the item is "InReview"

    @ac-1 @db
    Scenario: The person has answered address's reply, so the thread counts again
      Given address replied "The tax table has no rate for this region." in the thread "Why not use the tax table?" and left it open
      And "octo" then replied "It gained the region last week." in the thread "Why not use the tax table?"
      And the PR addresser fixes that thread with a new commit
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR addresser
      And the PR addresser's brief holds "It gained the region last week."

    @ac-1 @db
    Scenario: An answered thread doesn't hide another one that address hasn't answered
      Given address replied "The tax table has no rate for this region." in the thread "Why not use the tax table?" and left it open
      And "octo" opened the thread "Round the total to two decimals." on the PR, and it is unresolved
      And the PR addresser fixes the thread "Round the total to two decimals." with a new commit
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      Then the first agent the claim starts is the PR addresser
      And the PR addresser's brief holds the thread "Round the total to two decimals."

    @ac-1 @db
    Scenario: A thread this claim answered and left open doesn't send the item to address a second time
      Given the PR addresser answers the thread "Why not use the tax table?" with a reply and no new commit
      And "mallory" comments "Same question here." in that thread while the PR addresser works, so the factory leaves it open
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      And the poller then polls once
      Then the PR addresser ran 1 time
      And the PR reviewer ran 1 time
      And the item is "InReview"

  Rule: A thread opened after the claim's reviewer has started is left to the poller, as before

    @ac-5 @db @regression
    Scenario: The claim approves and moves the item to InReview, and the poller sends it back to address
      Given item 482 has an open factory PR and is Queued at PR review
      And "octo" is a trusted person and "mallory" isn't
      And CI passes on every commit
      And "octo" opens the thread "Round the total to two decimals." on the PR once the claim's first PR reviewer has started
      And the PR reviewer finds nothing on its first review
      When the item's next claim runs
      And the poller then polls once
      Then the PR addresser ran 0 times
      And the claim moved the item to "InReview"
      And the poller moved the item from "InReview" to "Queued", naming "octo"'s comment "Round the total to two decimals." as the cause
      And the item's run resumes at address

  Rule: Spec §6 says when a person's thread goes to address first

    Scenario: The PR review stage's text in spec §6 says so
      When a reader reads what spec §6 of the design spec says about a person's thread at PR review
      Then it says a claim that starts at PR review while a thread a trusted person opened is unresolved goes to address first, before its reviewer starts
      And it says a thread whose newest comment is address's own reply doesn't count

  Rule: The worker says at startup that a person's open thread goes to address before PR review

    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that a claim at PR review takes a trusted person's open thread to address first
      And that line ends with "(#1703)"
