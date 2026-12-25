@pbi-1166
Feature: Cells pace their GitHub calls through the factory's one rate-limit tracker
  Since #826 the factory keeps track of each installation's GitHub rate limit, and a hold GitHub announces to the
  worker, the API or the cell API is shared with the others through the database. A running cell still reads its
  PR's state, whether it is open, merged or mergeable, straight from GitHub, outside that tracker. So a cell keeps
  asking GitHub while the worker waits out a refusal, and when GitHub refuses the cell, the worker never hears of it
  and goes on polling the board into the same limit.
  With this item, a cell's own GitHub calls keep to the same tracker: a cell sends GitHub nothing for its
  installation while a hold GitHub announced to any part of the factory stands, and a refusal GitHub gives a cell
  becomes a hold the worker keeps to as well.
  Item 482 is an issue in the repo "acme/widgets" of installation "acme", and its run is in progress at pr-review
  with open PR 57. The worker and the cell run as separate processes. A cell can't reach the database: it learns of
  a hold, and reports one, only through the cell API, so the steps drive the cell API's real routes and never a store
  the two share. A cell runs an agent's code, so the factory doesn't trust the reset a cell reports: as for a cell's
  own item since #1167, a hold a cell reports lasts at most an hour from its report. GitHub, the board, the cell's
  agent and the clock are fakes the test controls, and the fake GitHub counts the requests that reach it, by who
  sent them. Scenarios tagged @db need Postgres, which each test starts for itself.

  Rule: A running cell sends no request to GitHub, to read its PR or to write to it, while a hold GitHub announced to the worker stands

    @ac-1 @db
    Scenario: After the worker was refused with a reset 10 minutes away, the cell's read of its PR's state sends GitHub nothing
      Given the time is 14:20
      And GitHub answered the worker's request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the cell for item 482 reads the state of PR 57 at 14:21
      Then no request from the cell reaches GitHub

    @ac-1 @db
    Scenario: The cell's reads of its PR's state send nothing right up to the reset
      Given the time is 14:20
      And GitHub answered the worker's request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the cell for item 482 reads the state of PR 57 at 14:21, at 14:25 and at 14:29
      Then no request from the cell reaches GitHub before 14:30

    @ac-1 @db
    Scenario: A cell started after the worker's refusal keeps to the hold too
      Given the time is 14:20
      And GitHub answered the worker's request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      And the cell for item 482 starts at 14:22
      When the cell reads the state of PR 57 at 14:23
      Then no request from the cell reaches GitHub

    @ac-1 @db
    Scenario: Once the reset has passed, the cell's read of its PR's state reaches GitHub again
      Given the time is 14:20
      And GitHub answered the worker's request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the cell for item 482 reads the state of PR 57 at 14:25
      Then no request from the cell reaches GitHub
      When the cell reads the state of PR 57 at 14:31
      Then the cell's request for the state of PR 57 reaches GitHub
      And the cell reads PR 57 as open

    @ac-1 @db
    Scenario: The cell's review waits out the worker's hold and is posted once after the reset
      Given the time is 14:20
      And GitHub answered the worker's request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the cell for item 482 goes to post its review on PR 57 at 14:22
      Then no request from the cell reaches GitHub
      When the time reaches 14:31
      Then the cell's review is posted on PR 57 exactly once

  Rule: A refusal GitHub gives a cell holds the worker's board poll back until the refusal's retry-after or reset has passed, and an hour at most

    @ac-2 @db
    Scenario: After GitHub refuses the cell with a retry-after of 5 minutes, the worker's next board poll sends GitHub nothing
      Given the time is 14:20
      And GitHub answers the cell's next request for installation "acme" with 429 and retry-after 300 seconds
      And the cell for item 482 reads the state of PR 57 at 14:20
      When the worker polls the board for installation "acme" at 14:21
      Then no request from the worker reaches GitHub

    @ac-2 @db
    Scenario: The worker's board polls send nothing for the whole 5 minutes of the cell's retry-after
      Given the time is 14:20
      And GitHub answers the cell's next request for installation "acme" with 429 and retry-after 300 seconds
      And the cell for item 482 reads the state of PR 57 at 14:20
      When the worker polls the board for installation "acme" at 14:21, at 14:23 and at 14:24:59
      Then no request from the worker reaches GitHub before 14:25

    @ac-2 @db
    Scenario: A 403 with a retry-after of 5 minutes on the cell's request holds the board poll back as well
      Given the time is 14:20
      And GitHub answers the cell's next request for installation "acme" with 403, its secondary rate limit message and retry-after 300 seconds
      And the cell for item 482 reads the state of PR 57 at 14:20
      When the worker polls the board for installation "acme" at 14:22
      Then no request from the worker reaches GitHub

    @ac-2 @db
    Scenario: Once the cell's 5 minutes have passed, the worker's board poll reaches GitHub again
      Given the time is 14:20
      And GitHub answers the cell's next request for installation "acme" with 429 and retry-after 300 seconds
      And the cell for item 482 reads the state of PR 57 at 14:20
      When the worker polls the board for installation "acme" at 14:22
      Then no request from the worker reaches GitHub
      When the worker polls the board for installation "acme" at 14:26
      Then the worker's board poll request for installation "acme" reaches GitHub

    @ac-2 @db
    Scenario: A reset a cell reports 24 hours away holds the worker's board poll back for an hour at most
      Given the time is 14:20
      And the cell for item 482 reports through the cell API that GitHub refused its request for installation "acme" with x-ratelimit-remaining 0 and a reset at 14:20 the next day
      When the worker polls the board for installation "acme" at 14:21, at 14:50 and at 15:19
      Then no request from the worker reaches GitHub before 15:20
      When the worker polls the board for installation "acme" at 15:21
      Then the worker's board poll request for installation "acme" reaches GitHub
