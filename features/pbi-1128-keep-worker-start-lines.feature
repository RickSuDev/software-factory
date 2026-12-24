@pbi-1128
Feature: The worker keeps the lines it printed as it started, so a busy log can't push out the live evidence an item waits on
  Item 960 made an item whose merged PR names a log line as live evidence wait in Accepted until the running worker's
  output holds that line. The worker keeps only its newest 20,000 lines of output. A line it prints as it starts, which
  a change acting on a rare event names as its evidence, is pushed out once the worker has printed 20,000 more. The
  item then waits in Accepted for evidence the worker did print.
  With this item, the worker keeps the first 2,000 lines it printed as well as its newest 20,000. Its kept output reads
  oldest first and holds no line twice. A worker that printed fewer lines than that keeps every line, as today.
  Unless a scenario says otherwise, the scenarios run against a fake control plane, repo, GitHub and running factory,
  and time passes on a fake clock. The worker prints its lines numbered in order, "line 1", "line 2" and so on, so
  each line it prints is told apart from every other. Item 482's PR merged into main as commit "m3rge01", and the
  running factory runs commit "n3wer01", which is on main after it and so contains the merge.

  Rule: A log line the worker printed as it started still moves the item to Done after a busy log

    @ac-1
    Scenario: A start line named as live evidence moves the item to Done after 200,000 more lines
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the worker printed "outbox drained 0 rows" as its 150th line at "2026-12-19T10:15:00Z"
      And the worker has since printed 200,000 more lines
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"

    @ac-1
    Scenario: The issue's comment quotes the start line with the time it was printed
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the worker printed "outbox drained 0 rows" as its 150th line at "2026-12-19T10:15:00Z"
      And the worker has since printed 200,000 more lines
      When the factory checks item 482's live evidence
      Then item 482's issue has exactly one comment quoting live evidence
      And that comment quotes the line "outbox drained 0 rows"
      And that comment gives the time "2026-12-19T10:15:00Z"

    @ac-1
    Scenario: A named line printed as the worker's 200th line still counts after 200,000 more lines
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the worker printed "outbox drained 0 rows" as its 200th line at "2026-12-19T10:15:00Z"
      And the worker has since printed 200,000 more lines
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Done"

  Rule: A busy worker keeps its first 2,000 lines and its newest 20,000, oldest first, with no line twice

    @ac-2
    Scenario: After 200,000 lines the kept output is the first 2,000 lines followed by the newest 20,000
      Given a worker that has printed 200,000 lines
      When its kept output is read
      Then it holds 22,000 lines
      And its first 2,000 lines are "line 1" to "line 2000" in order
      And its next 20,000 lines are "line 180001" to "line 200000" in order

    @ac-2
    Scenario: After 200,000 lines the kept output drops the lines between the first 2,000 and the newest 20,000
      Given a worker that has printed 200,000 lines
      When its kept output is read
      Then it holds "line 2000"
      And it doesn't hold "line 2001"
      And it doesn't hold "line 180000"
      And it holds "line 180001"

    @ac-2
    Scenario: The first 2,000 lines are counted across stdout and stderr together
      Given a worker that has printed 200,000 lines, the odd-numbered ones to stdout and the even-numbered ones to stderr
      When its kept output is read
      Then it holds 22,000 lines
      And its first 2,000 lines are "line 1" to "line 2000" in order
      And its next 20,000 lines are "line 180001" to "line 200000" in order

    @ac-2
    Scenario: A worker whose first and newest lines overlap keeps each line once, oldest first
      Given a worker that has printed 21,000 lines
      When its kept output is read
      Then it holds 21,000 lines
      And they are "line 1" to "line 21000" in order
      And no line in it appears twice

  Rule: A worker that printed few lines keeps every line, as today

    @ac-3 @regression
    Scenario: A worker that printed 1,500 lines keeps every line once, in the order printed
      Given a worker that has printed 1,500 lines
      When its kept output is read
      Then it holds 1,500 lines
      And they are "line 1" to "line 1500" in order
      And no line in it appears twice

    @ac-3 @regression
    Scenario: A worker that printed one line keeps that line
      Given a worker that has printed 1 line
      When its kept output is read
      Then it holds 1 line
      And it is "line 1"

  Rule: An item whose named line the worker never printed stays Accepted, as today

    @ac-4 @regression
    Scenario: A busy worker that never printed the named line leaves the item Accepted
      Given item 482 is Accepted and its PR's "Live evidence" section names the worker log line "outbox drained 0 rows"
      And CI passed on main at commit "m3rge01"
      And the worker has printed 200,000 lines, none of them "outbox drained 0 rows"
      When the factory checks item 482's live evidence
      Then the factory holds item 482 in state "Accepted"
      And item 482's issue has no comment quoting live evidence
