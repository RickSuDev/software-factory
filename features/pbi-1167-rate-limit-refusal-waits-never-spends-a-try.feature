@pbi-1167
Feature: A GitHub rate-limit refusal makes a stage attempt, a Retro filing or an outbox row wait, never spend a try
  Since #826 the factory paces its GitHub calls by each installation's rate limit. Once GitHub says the limit is
  reached, the cell API answers 503 naming the reset time, and every other GitHub call the factory makes is refused
  until then. Today each of those refusals is counted as a failure. A cell retries a 503 like any GitHub outage, and
  when its tries run out the stage's attempt ends failed and spends one of the stage's retries. A Retro's filing
  counts a try and waits out its usual backoff, and an outbox row counts an attempt and is tried again after its
  backoff, before the reset or long after it. A long enough wait on GitHub's limit can so send an item to Failed, give
  up a Retro's filing or set an outbox row aside, though nothing was wrong but the hour.
  With this item, a refusal for the rate limit is a reason to wait, not a failure. A stage attempt whose call is still
  refused for the rate limit after all of the cell's tries is recorded as stopped. It spends no retry, its message
  names the call and the reset time, and the item goes back to Queued at that stage. A Retro whose filing is refused
  keeps its count of tries and is filed again once the reset has passed. An outbox row whose call is refused keeps
  its count of attempts and runs again once the reset has passed. A call that fails for any other reason, such as
  GitHub answering 502, is handled as it is today.
  An attempt "charged" is one that counts against its stage's retries. Item 482 is an issue in the repo
  "acme/widgets". The stage scenarios run the cell engine against a fake control plane, a fake cell API, a fake agent,
  a fake repo host and a fake clock, so waiting minutes takes none. The Retro scenarios run the factory against a fake
  board, fake repos and a fake Retro agent. Scenarios tagged @db need Postgres, which each test starts for itself, and
  run the worker against a fake board and a fake GitHub. In every scenario the clock is the factory's, and the test
  moves it.

  Rule: A stage attempt whose call is refused for the rate limit on every try stops without spending a retry, names the call and the reset, and the item is Queued at its stage

    @ac-1
    Scenario: A PR review attempt refused for the rate limit on every try is stopped, not failed, and the item is Queued at PR review
      Given a run for item 482 at pr-review
      And the time is 14:20
      And the cell API answers every try of the call "GET /checks" with 503, saying GitHub's rate limit was reached and that it resets at 14:30
      When the cell runs
      Then the cell made the call "GET /checks" at least 4 times
      And the pr-review attempt is recorded as stopped
      And the pr-review attempt doesn't end as failed
      And the pr-review attempt doesn't count against the stage's retries
      And the item moves to Queued
      And the item's run resumes from "pr-review"

    @ac-1
    Scenario: The stopped attempt's message names the call and the reset time
      Given a run for item 482 at pr-review
      And the time is 14:20
      And the cell API answers every try of the call "GET /checks" with 503, saying GitHub's rate limit was reached and that it resets at 14:30
      When the cell runs
      Then the pr-review attempt's message names the call "GET /checks"
      And the pr-review attempt's message says GitHub's rate limit was reached
      And the pr-review attempt's message names the reset time 14:30
      And the pr-review attempt's message doesn't say the call failed on a network or GitHub error

    @ac-1
    Scenario: A PR review with no retries left is still Queued, not Failed, when its call is refused for the rate limit
      Given a run for item 482 at pr-review
      And pr-review allows 0 retries
      And the cell API answers every try of the call "GET /checks" with 503, saying GitHub's rate limit was reached and that it resets at 14:30
      When the cell runs
      Then the pr-review attempt is recorded as stopped
      And the item moves to Queued
      And the item doesn't move to Failed
      And the item doesn't move to NeedsInput
      And the owner is asked no question

  Rule: A cell call that fails after its tries for any other reason is handled as it is today
    Today a call that keeps failing on a network or GitHub error ends the attempt failed and charges it, so these
    scenarios pass before the build and guard that only a rate-limit refusal stops an attempt.
    Since #1150 a read of CI through "GET /checks" that keeps failing counts as CI still running, so these scenarios
    plan their 502 on "POST /policy-results", a call #1150 leaves alone.

    @ac-2 @regression
    Scenario: A PR review attempt whose call GitHub answers 502 on every try ends failed and is charged
      Given a run for item 482 at pr-review
      And the cell API answers every try of the call "POST /policy-results" with 502
      When the cell runs
      Then the cell made the call "POST /policy-results" at least 4 times
      And the pr-review attempt ends failed
      And the pr-review attempt counts against the stage's retries
      And the pr-review attempt's message says the call failed on a network or GitHub error after the number of tries the cell made

    @ac-2 @regression
    Scenario: A call refused for the rate limit at first but answered 502 on its last try is handled as a 502
      Given a run for item 482 at pr-review
      And the cell API answers the first tries of the call "POST /policy-results" with 503, saying GitHub's rate limit was reached and that it resets at 14:30
      And answers 502 to the last try of that call
      When the cell runs
      Then the pr-review attempt ends failed
      And the pr-review attempt counts against the stage's retries
      And the pr-review attempt's message says the call failed on a network or GitHub error after the number of tries the cell made

    @ac-2 @regression
    Scenario: A Green attempt whose git push keeps failing on the network ends failed and is charged
      Given a run for item 482 at green
      And every git push the cell runs fails because the connection to GitHub is reset
      When the cell runs
      Then the cell ran git push at least 4 times
      And the green attempt ends failed
      And the green attempt counts against the stage's retries

  Rule: A Retro's filing that GitHub refuses for the rate limit keeps its count of tries and is filed again once the reset has passed

    Background:
      Given the factory's own repo is "acme/factory"
      And a PBI "Checkout redesign", issue 120 in "acme/shop", whose Retro has one improvement about its code
      And "acme/shop" already has a `retro` label

    @ac-3
    Scenario: A Retro whose filing is refused for the rate limit keeps its count of tries
      Given the time is 14:20
      And GitHub refuses the factory's calls to "acme/shop" for the rate limit until 14:30
      When "Checkout redesign" closes as Done
      And the factory tries the Retro's filing
      Then no retro PBI is filed in "acme/shop"
      And the Retro's filing has made 0 tries

    @ac-3
    Scenario: A refused Retro's filing is not tried again before the reset, and is filed once it has passed
      Given the time is 14:20
      And GitHub refuses the factory's calls to "acme/shop" for the rate limit until 14:30
      And "Checkout redesign" closed as Done, and its Retro's filing was refused for the rate limit
      When the time moves on to 14:29, with the factory trying every Retro's filing that is due
      Then no call to file the retro PBI reached "acme/shop" after the refusal
      When the time moves on to 14:31, with the factory trying every Retro's filing that is due
      Then one retro PBI is filed in "acme/shop"
      And the Retro's filing has made 0 tries

    @ac-3
    Scenario: A Retro's filing one failed try short of being given up is not given up when it is refused for the rate limit
      Given the time is 14:20
      And the Retro's filing of "Checkout redesign" has failed on all but its last allowed try
      And GitHub refuses the factory's calls to "acme/shop" for the rate limit until 14:30
      When the factory tries the Retro's filing
      Then the Retro's filing is not given up
      And the Retro's filing has the same count of tries as before
      When the time moves on to 14:31, with the factory trying every Retro's filing that is due
      Then one retro PBI is filed in "acme/shop"

    @ac-3
    Scenario: A Retro's filing refused with a retry-after is filed again once that time has passed
      Given the time is 14:20:00
      And GitHub answers the factory's next call to "acme/shop" with 429 and retry-after 120 seconds
      And "Checkout redesign" closed as Done, and its Retro's filing was refused for the rate limit
      When the time moves on to 14:23, with the factory trying every Retro's filing that is due
      Then one retro PBI is filed in "acme/shop"
      And the Retro's filing has made 0 tries

  Rule: An outbox row whose call GitHub refuses for the rate limit keeps its count of attempts and runs again once the reset has passed

    Background:
      Given a fresh factory database with a board "main"
      And the board "main" shows a status for each of "InProgress", "SignOff", "NeedsInput", "Failed" and "Done"
      And the outbox is empty

    @ac-4 @db
    Scenario: A board mirror row refused for the rate limit keeps its count of attempts
      Given item "#11" on board "main" is "Queued"
      And the time is 14:20
      And GitHub refuses the factory's calls to board "main" for the rate limit until 14:30
      When the scheduler moves item "#11" on board "main" to "InProgress"
      And the worker works through the outbox
      Then the outbox still holds the board mirror row for item "#11", having failed 0 times

    @ac-4 @db
    Scenario: A refused board mirror row is not tried again before the reset, and runs once it has passed
      Given item "#11" on board "main" is "Queued"
      And the time is 14:20
      And GitHub refuses the factory's calls to board "main" for the rate limit until 14:30
      When the scheduler moves item "#11" on board "main" to "InProgress"
      And the worker works through the outbox
      And time moves on to 14:29, with the worker working through the outbox whenever a row falls due
      Then the board was asked to update item "#11" on exactly 1 attempt in all
      When time moves on to 14:31, with the worker working through the outbox whenever a row falls due
      Then item "#11" shows "InProgress" on board "main"
      And the outbox holds no row for item "#11"

    @ac-4 @db
    Scenario: A decision announcement refused for the rate limit keeps its count of attempts and is posted after the reset
      Given item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "Pat" is a product owner signed in to the dashboard
      And the time is 14:20
      And GitHub refuses the factory's calls to board "main" for the rate limit until 14:30
      When "Pat" approves the scenarios of item "#11" on the dashboard
      And the worker works through the outbox
      Then the outbox still holds the decision announcement row for item "#11", having failed 0 times
      When time moves on to 14:31, with the worker working through the outbox whenever a row falls due
      Then the approval announcement is posted on item "#11"

    @ac-4 @db
    Scenario: A row one failure short of being set aside is not set aside when it is refused for the rate limit
      Given item "#11" on board "main" is "Queued"
      And the scheduler moved item "#11" on board "main" to "InProgress"
      And the board mirror row for item "#11" has failed 9 times, and the board answers normally from now on
      When the row falls due while GitHub refuses the factory's calls to board "main" for the rate limit for the next 10 minutes
      And the worker works through the outbox
      Then the board mirror row for item "#11" is not marked failed
      And the outbox still holds the board mirror row for item "#11", having failed 9 times
      When time moves on past the reset, with the worker working through the outbox whenever a row falls due
      Then item "#11" shows "InProgress" on board "main"

    @ac-4 @db
    Scenario: A row refused with a retry-after runs again once that time has passed
      Given item "#11" on board "main" is "Queued"
      And the time is 14:20:00
      And GitHub answers the factory's next call to board "main" with 429 and retry-after 120 seconds
      When the scheduler moves item "#11" on board "main" to "InProgress"
      And the worker works through the outbox
      Then the outbox still holds the board mirror row for item "#11", having failed 0 times
      When time moves on to 14:23, with the worker working through the outbox whenever a row falls due
      Then item "#11" shows "InProgress" on board "main"
