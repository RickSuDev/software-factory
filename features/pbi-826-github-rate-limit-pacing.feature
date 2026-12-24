@pbi-826
Feature: The factory paces its GitHub calls per installation from GitHub's rate-limit headers, so it slows down before it hits the limit
  GitHub gives each installation of the factory's app a budget of requests per hour. Every answer says how big the
  budget is (x-ratelimit-limit), how much of it is left (x-ratelimit-remaining) and when it fills up again
  (x-ratelimit-reset). When the budget runs out, GitHub answers 403 or 429, sometimes with a retry-after header, and
  it has a stricter "secondary rate limit" for bursts. Today the factory reads none of this. It keeps asking at full
  speed until GitHub refuses, and every refused call looks like GitHub failing.
  With this item, the factory keeps track of each installation's budget from the headers on GitHub's answers.
  Background reads, the board poll and the CI reads of the poller and the scheduler, hold back before the budget
  runs out: each of them stops once 10% or less of the budget is left, until the reset, and each waits out a rate
  limit GitHub has announced or a refusal with nothing left. Holding back changes no item's state, and an item the
  scheduler can't read CI for is passed over, not claimed. A running cell's calls through the cell API still go
  to GitHub while any budget is left, so work in progress isn't starved by background reads. Once GitHub says the
  limit is reached, the cell API sends nothing until the reset and answers 503, naming the reset time, so the cell
  waits and tries again as it does for any GitHub outage. Time the tracker holds a request back doesn't count
  toward GitHub's 30-second limit on an answer (#259, #334).
  GitHub, the board, CI, the cells and the clock are fakes the test controls. The fake GitHub counts the requests
  that reach it. Scenarios tagged @db need Postgres, which each test starts for itself.

  Rule: The board poll sends nothing for an installation whose remaining count is at or below 10% of its limit until the reset, and changes no item meanwhile

    @ac-1 @db
    Scenario: With 400 of 5000 left, the board poll waits for the reset, logs it once and leaves every item as it was
      Given installation "acme" has items "A" Queued, "B" InProgress and "C" InReview on the board
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      And the time is 14:10
      When the board poll runs for installation "acme"
      Then no request for installation "acme" reaches GitHub
      And the factory logs exactly one line, naming installation "acme", 400 remaining and the reset at 14:30
      And items "A", "B" and "C" are in the same states as before
      And no item was withdrawn
      And no item was charged

    @ac-1 @db
    Scenario: Polling again before the reset still sends nothing and logs no second line
      Given GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      And the time is 14:10
      When the board poll runs for installation "acme" three times before 14:30
      Then no request for installation "acme" reaches GitHub
      And the factory has logged exactly one line about installation "acme"'s rate limit

    @ac-1 @db
    Scenario: The board poll held back before the reset asks GitHub again once the reset time has passed
      Given GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      When the board poll runs for installation "acme" at 14:10
      Then no request for installation "acme" reaches GitHub
      When the board poll runs for installation "acme" at 14:31
      Then the board poll's request for installation "acme" reaches GitHub

    @ac-1 @db
    Scenario: A low budget on one installation doesn't hold back another installation's poll
      Given GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      And GitHub's last answer for installation "globex" reported a limit of 5000, 4000 remaining and a reset at 14:30
      And the time is 14:10
      When the board poll runs for both installations
      Then no request for installation "acme" reaches GitHub
      And the board poll's request for installation "globex" reaches GitHub

  Rule: The poller's and the scheduler's CI reads send nothing for an installation at or below 10% of its limit until the reset, and change no item meanwhile

    @ac-4 @db
    Scenario: With 400 of 5000 left, the poller's CI read on an In review item sends nothing and the item stays In review
      Given item "A" of installation "acme" is InReview with open PR 57
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      And the time is 14:10
      When the poller reads CI on PR 57
      Then no request reaches GitHub
      And item "A" is "InReview"

    @ac-4 @db
    Scenario: The poller's CI read held back near the limit runs once the reset has passed
      Given item "A" of installation "acme" is InReview with open PR 57
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      When the poller reads CI on PR 57 at 14:10
      Then no request reaches GitHub
      And item "A" is "InReview"
      When the poller reads CI on PR 57 at 14:31
      Then the poller's request for CI on PR 57 reaches GitHub

    @ac-5 @db
    Scenario: With 400 of 5000 left, the scheduler sends no CI read and passes over the items waiting on CI
      Given the factory has current WIP 2 and a review capacity of 4
      And items "W1" and "W2" of installation "acme" have open factory PRs and are Queued at green, waiting on CI
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      And the time is 14:10
      When the scheduler ticks once
      Then no request reaches GitHub
      And items "W1" and "W2" are "Queued"
      And no cell has started
      And no item was charged

    @ac-5 @db
    Scenario: The scheduler's CI read held back near the limit runs once the reset has passed, and the item is claimed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "W1" of installation "acme" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And CI has passed on "c0ffee1"
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      When the scheduler ticks once at 14:10
      Then no request reaches GitHub
      And item "W1" is "Queued"
      When the scheduler ticks once at 14:31
      Then the scheduler's request for CI on "c0ffee1" reaches GitHub
      And item "W1" is "InProgress"

  Rule: A running cell's calls through the cell API still reach GitHub while the installation has budget left
    Today nothing holds a cell's call back, so these scenarios pass before the build and guard that the board
    poll's pacing never reaches the cell API.

    @ac-2 @db @regression
    Scenario Outline: With <remaining> of 5000 left, a cell's call through the cell API still reaches GitHub
      Given item "A" of installation "acme" was claimed, so its run is in progress with open PR 57
      And GitHub's last answer for installation "acme" reported a limit of 5000, <remaining> remaining and a reset 20 minutes away
      When the cell makes the call "GET /checks" with its token
      Then the cell's request reaches GitHub
      And the cell API answers 200 with GitHub's answer

      Examples:
        | remaining |
        | 500       |
        | 400       |
        | 1         |

  Rule: Once GitHub says the limit is reached, the cell API sends nothing until the reset and answers 503 naming the reset time

    @ac-3 @db
    Scenario: After a 403 with nothing left, the cell API's next call before the reset gets 503 naming the reset
      Given item "A" of installation "acme" was claimed, so its run is in progress with open PR 57
      And the time is 14:20
      And GitHub answered a request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the cell makes the call "GET /checks" with its token
      Then no request reaches GitHub
      And the cell API answers 503
      And the answer says GitHub's rate limit was reached and names the reset time 14:30

    @ac-3 @db
    Scenario: The cell API turns calls away until the reset, then sends them to GitHub again
      Given item "A" of installation "acme" was claimed, so its run is in progress with open PR 57
      And GitHub answered a request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the cell makes the call "GET /checks" with its token at 14:29
      Then no request reaches GitHub
      And the cell API answers 503
      When the cell makes the call "GET /checks" with its token at 14:31
      Then the cell's request reaches GitHub
      And the cell API answers 200 with GitHub's answer

  Rule: The poller's CI read on an In review item waits out a 429's retry-after and leaves the item In review

    @ac-4 @db
    Scenario: Within the 60 seconds of a 429's retry-after, the CI read sends nothing and the item stays In review
      Given item "A" of installation "acme" is InReview with open PR 57
      And GitHub answered a request for installation "acme" with 429 and retry-after 60 seconds, 10 seconds ago
      When the poller reads CI on PR 57
      Then no request reaches GitHub
      And item "A" is "InReview"

    @ac-4 @db
    Scenario: The CI read held back within the 60 seconds runs once they have passed
      Given item "A" of installation "acme" is InReview with open PR 57
      And GitHub answered a request for installation "acme" with 429 and retry-after 60 seconds
      When the poller reads CI on PR 57 30 seconds after the 429
      Then no request reaches GitHub
      And item "A" is "InReview"
      When the poller reads CI on PR 57 61 seconds after the 429
      Then the poller's request for CI on PR 57 reaches GitHub

  Rule: The scheduler waits out a secondary rate limit before reading CI, and passes over the items waiting on CI as it does while CI runs

    @ac-5 @db
    Scenario: Before the retry-after time, the scheduler sends no CI read and passes over the items waiting on CI
      Given the factory has current WIP 2 and a review capacity of 4
      And items "W1" and "W2" of installation "acme" have open factory PRs and are Queued at green, waiting on CI
      And GitHub answered a request for installation "acme" with its secondary rate limit message and retry-after 120 seconds, 30 seconds ago
      When the scheduler ticks once
      Then no request reaches GitHub
      And items "W1" and "W2" are "Queued"
      And no cell has started
      And no item was charged

    @ac-5 @db
    Scenario: The scheduler passes the item over before the retry-after time and claims it once the time has passed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "W1" of installation "acme" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And CI has passed on "c0ffee1"
      And GitHub answered a request for installation "acme" with its secondary rate limit message and retry-after 120 seconds
      When the scheduler ticks once, 60 seconds after that answer
      Then no request reaches GitHub
      And item "W1" is "Queued"
      When the scheduler ticks once, 121 seconds after that answer
      Then the scheduler's request for CI on "c0ffee1" reaches GitHub
      And item "W1" is "InProgress"

  Rule: After GitHub refuses with nothing left, the scheduler sends no CI read until the reset and passes over the items waiting on CI

    @ac-5 @db
    Scenario: After a 403 with nothing left, the scheduler sends no CI read before the reset and claims no item waiting on CI
      Given the factory has current WIP 2 and a review capacity of 4
      And items "W1" and "W2" of installation "acme" have open factory PRs and are Queued at green, waiting on CI
      And the time is 14:20
      And GitHub answered a request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the scheduler ticks once
      Then no request reaches GitHub
      And items "W1" and "W2" are "Queued"
      And no cell has started
      And no item was charged

    @ac-5 @db
    Scenario: The scheduler passes the item over until the reset after a 403 with nothing left, and claims it once the reset has passed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "W1" of installation "acme" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And CI has passed on "c0ffee1"
      And GitHub answered a request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the scheduler ticks once at 14:29
      Then no request reaches GitHub
      And item "W1" is "Queued"
      And no cell has started
      When the scheduler ticks once at 14:31
      Then the scheduler's request for CI on "c0ffee1" reaches GitHub
      And item "W1" is "InProgress"

  Rule: Time a request spends held by the rate-limit tracker doesn't count toward GitHub's 30-second limit

    @ac-6
    Scenario: A request held for 45 seconds that GitHub answers in 2 seconds succeeds
      Given the rate-limit tracker holds the next request for installation "acme" for 45 seconds
      And GitHub answers that request 2 seconds after it arrives
      When the factory asks GitHub about the checks on a commit for installation "acme"
      Then the question gets GitHub's answer
      And the factory doesn't count the request as GitHub failing on its 30-second limit

  Rule: Spec §10 describes the rate-limit pacing

    @ac-7
    Scenario: Spec §10 "Network blips to GitHub" describes per-installation rate-limit tracking, deferred background reads and the cell API's 503
      When a reader reads the "Network blips to GitHub" part of spec §10 of the design spec
      Then it says the factory tracks each installation's GitHub rate limit from the headers on GitHub's answers
      And it says background reads, the board poll and the CI reads, are deferred while an installation is near or at its limit, and change no item
      And it says the cell API answers 503 naming the reset time when GitHub's rate limit is reached
