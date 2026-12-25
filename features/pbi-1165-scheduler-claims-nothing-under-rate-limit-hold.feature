@pbi-1165
Feature: The scheduler claims no item while GitHub's rate limit is short
  Since #826 the factory tracks each installation's GitHub budget, and the owner's board token's budget, from the
  headers on GitHub's answers. Background reads hold back once 10% or less of a budget is left, until the reset.
  The scheduler already passes over the items waiting on CI while that hold lasts, but it still claims every other
  item. A new cell spends the very budget that is running out, on the board and on its PR, so the factory walks
  into GitHub's limit with fresh work.
  With this item, the scheduler claims nothing while a hold lasts on the installation it works for or on the owner's
  board token: it starts no cell and changes no item, a Start now item and the bug item of a red main included, and it logs one line naming the time
  the hold ends. Once that time has passed, it claims items in the usual order again.
  GitHub, the board, the cells and the clock are fakes the test controls, and the factory has one free WIP slot
  unless a scenario says otherwise. Scenarios tagged @db need Postgres, which each test starts for itself.

  Rule: While the installation's budget is at or below 10% of its limit, the scheduler starts no cell and changes no item

    @ac-1 @db
    Scenario: With 400 of 5,000 left and a reset 20 minutes away, the scheduler claims neither a Queued item nor a Start now item
      Given item "A" of installation "acme" is Queued
      And item "B" of installation "acme" is Queued with Start now set
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      And the time is 14:10
      When the scheduler ticks once
      Then no cell has started
      And items "A" and "B" are "Queued"
      And item "B" still has Start now set
      And no item was charged
      And the factory logs exactly one line about the hold, naming the reset at 14:30

    @ac-1 @db
    Scenario: While main is red, the scheduler does not claim the break's bug item under the hold either
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" of installation "acme" is Queued
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      And the time is 14:10
      When the scheduler ticks once
      Then no cell has started
      And item "BUG" is "Queued"

    @ac-1 @db
    Scenario: At exactly 10% of the limit, the scheduler still claims nothing
      Given item "A" of installation "acme" is Queued
      And GitHub's last answer for installation "acme" reported a limit of 5000, 500 remaining and a reset at 14:30
      And the time is 14:10
      When the scheduler ticks once
      Then no cell has started
      And item "A" is "Queued"

    @ac-1 @db
    Scenario: A hold GitHub announced with a refusal also stops the scheduler claiming
      Given item "A" of installation "acme" is Queued
      And the time is 14:20
      And GitHub answered a request for installation "acme" with 403, x-ratelimit-remaining 0 and a reset at 14:30
      When the scheduler ticks once
      Then no cell has started
      And item "A" is "Queued"
      And the factory logs exactly one line about the hold, naming the reset at 14:30

    @ac-1 @db
    Scenario: A hold another of the factory's processes recorded stops the scheduler claiming too
      Given item "A" of installation "acme" is Queued
      And the cell API recorded a hold for installation "acme" with 400 of 5000 remaining until 14:30
      And the time is 14:10
      When the scheduler ticks once
      Then no cell has started
      And item "A" is "Queued"

  Rule: Once the hold's reset time has passed, the scheduler claims items in the usual order

    @ac-2 @db
    Scenario: After the reset, the free slot goes to the Start now item first
      Given item "A" of installation "acme" is Queued
      And item "B" of installation "acme" is Queued with Start now set
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      When the scheduler ticks once at 14:10
      Then no cell has started
      When the scheduler ticks once at 14:31
      Then item "B" is "InProgress"
      And item "A" is "Queued"
      And one cell has started, for item "B"

    @ac-2 @db
    Scenario: After the reset, with two free slots, both items are claimed
      Given the factory has two free WIP slots
      And item "A" of installation "acme" is Queued
      And item "B" of installation "acme" is Queued with Start now set
      And GitHub's last answer for installation "acme" reported a limit of 5000, 400 remaining and a reset at 14:30
      When the scheduler ticks once at 14:10
      Then no cell has started
      When the scheduler ticks once at 14:31
      Then items "A" and "B" are "InProgress"
      And item "B" was claimed before item "A"

  Rule: A hold on the owner's board token alone stops the scheduler claiming until that hold ends

    @ac-3 @db
    Scenario: With the board token near its limit and the installation's budget full, the scheduler starts no cell
      Given the board's calls go on owner "octo"'s board token
      And item "A" of installation "acme" is Queued
      And GitHub's last answer for installation "acme" reported a limit of 5000, 4800 remaining and a reset at 14:30
      And GitHub's last answer for owner "octo"'s board token reported a limit of 5000, 400 remaining and a reset at 14:30
      And the time is 14:10
      When the scheduler ticks once
      Then no cell has started
      And item "A" is "Queued"
      And the factory logs exactly one line about the hold, naming the reset at 14:30

    @ac-3 @db
    Scenario: Once the board token's hold ends, the scheduler claims the item
      Given the board's calls go on owner "octo"'s board token
      And item "A" of installation "acme" is Queued
      And GitHub's last answer for installation "acme" reported a limit of 5000, 4800 remaining and a reset at 14:30
      And GitHub's last answer for owner "octo"'s board token reported a limit of 5000, 400 remaining and a reset at 14:45
      When the scheduler ticks once at 14:31
      Then no cell has started
      And item "A" is "Queued"
      When the scheduler ticks once at 14:46
      Then item "A" is "InProgress"
