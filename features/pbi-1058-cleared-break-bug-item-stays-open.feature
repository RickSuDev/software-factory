@pbi-1058 @db
Feature: A red main's bug item stays open after main turns green without its fix, so the cause that broke main gets fixed
  When a merge breaks main, the factory records the break and files a bug item for it (PBI 255). The break stands
  until CI passes on a main commit that contains the merge commit that broke it. Today the bug item's one acceptance
  criterion asks only for CI to pass on main again. When a flaky test broke main, a re-run of the broken commit, or
  CI on a later main commit, turns main green and clears the break with no fix merged. The bug item then meets its
  criterion with nothing changed, the item ends, and the same flaky test breaks main again later.
  With this item:
  - The bug item's acceptance criteria ask for the failing tests to pass on every run, so the same cause can't break
    main again, and say that a CI run passing on a re-run doesn't meet them.
  - When a break clears with no change of its bug item merged, the bug item stays open and in the factory's queue,
    and the factory comments once on its issue, naming the commit main is green at and saying the cause still stands.
  - Once its break has cleared, the bug item is ordered in the queue as any bug item is. It no longer comes before
    everything else, and other items are claimed beside it.
  - When the break clears because the bug item's own change merged and CI passed on it, the bug item moves on as it
    does today, with no comment.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. GitHub, the board,
  CI and the cells are fakes. The repo is "acme/widgets" and its main branch is "main". Item 480's merge commit
  "m3rg001" is the one that breaks main, and "BUG" is the bug item the factory files for that break. Items have
  priority 3, no labels other than the factory's own, and no dependencies unless a scenario says otherwise. Items'
  issues were created in the order the scenario names them, and "BUG" is the newest.

  Background:
    Given the control plane is running with a fake board
    And item 480 merged into "main" as commit "m3rg001"
    And commit "m3rg001"'s first parent on "main" is commit "p4r3nt1"

  Rule: The bug item's acceptance criteria ask for the failing tests to pass on every run, which a passing re-run doesn't meet

    @ac-1
    Scenario: The bug item asks for the failing tests to pass on every run so the same cause can't break main again
      Given CI passed every check on commit "p4r3nt1"
      And the check "test" failed on commit "m3rg001"
      And the log of the check "test" on commit "m3rg001" names the failing tests "parses the config" and "reads the board"
      When the factory reads CI on commit "m3rg001"
      Then the factory has filed exactly one bug item
      And the bug item's acceptance criteria ask for the failing test "parses the config" to pass on every run
      And the bug item's acceptance criteria ask for the failing test "reads the board" to pass on every run
      And the bug item's acceptance criteria say this is so the same cause can't break "main" again

    @ac-1
    Scenario: The bug item says a CI run that passes on a re-run doesn't meet its acceptance criteria
      Given CI passed every check on commit "p4r3nt1"
      And the check "test" failed on commit "m3rg001"
      And the log of the check "test" on commit "m3rg001" names the failing test "parses the config"
      When the factory reads CI on commit "m3rg001"
      Then the bug item's acceptance criteria say that a CI run passing on a re-run doesn't meet them

    @ac-1
    Scenario: The bug item no longer asks only for CI to pass on main again
      Given CI passed every check on commit "p4r3nt1"
      And the check "test" failed on commit "m3rg001"
      And the log of the check "test" on commit "m3rg001" names the failing test "parses the config"
      When the factory reads CI on commit "m3rg001"
      Then the bug item has more than one acceptance criterion
      And no acceptance criterion of the bug item is met by CI passing on "main" alone

    @ac-1
    Scenario: A failed check whose log names no test still asks for it to pass on every run, and a re-run still doesn't count
      Given CI passed every check on commit "p4r3nt1"
      And the check "build" failed on commit "m3rg001"
      And the log of the check "build" on commit "m3rg001" names no failing test
      When the factory reads CI on commit "m3rg001"
      Then the factory has filed exactly one bug item
      And the bug item's acceptance criteria ask for the failed check "build" to pass on every run
      And the bug item's acceptance criteria say that a CI run passing on a re-run doesn't meet them

  Rule: A break that clears with no change of its bug item merged leaves the bug item open and queued, with one comment

    @ac-2
    Scenario: A re-run of the broken commit passes, the bug item stays open and queued, and its issue says main is green at that commit and the cause still stands
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Queued
      And item "BUG" has no merged change
      When CI passes every check on a re-run of commit "m3rg001"
      And the factory reads CI on "main"
      Then the break on "main" is cleared
      And item "BUG" is "Queued"
      And item "BUG"'s issue is open
      And item "BUG"'s issue has exactly one comment from the factory
      And that comment names commit "m3rg001" as the commit "main" is green at
      And that comment says the cause that broke "main" still stands

    @ac-2
    Scenario: The factory comments once, however many times it reads CI on main after the break cleared
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Queued
      And item "BUG" has no merged change
      When CI passes every check on a re-run of commit "m3rg001"
      And the factory reads CI on "main"
      And the factory reads CI on "main" again
      Then item "BUG"'s issue has exactly one comment from the factory
      And item "BUG" is "Queued"

    @ac-2
    Scenario: A bug item whose cell is running with its change not yet merged keeps its run, and its issue gets the comment
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is running in cell "cell-bug" with a live lease and an open PR that hasn't merged
      When CI passes every check on a re-run of commit "m3rg001"
      And the factory reads CI on "main"
      Then the break on "main" is cleared
      And item "BUG" is "InProgress"
      And item "BUG"'s issue is open
      And item "BUG"'s issue has exactly one comment from the factory
      And that comment says the cause that broke "main" still stands

    @ac-3
    Scenario: CI passes on a later main commit, the bug item stays open and queued, and its issue names that commit and says the cause still stands
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Queued
      And item "BUG" has no merged change
      And commit "l4ter01" on "main" contains commit "m3rg001" and isn't a change of item "BUG"
      When CI passes every check on commit "l4ter01"
      And the factory reads CI on "main"
      Then the break on "main" is cleared
      And item "BUG" is "Queued"
      And item "BUG"'s issue is open
      And item "BUG"'s issue has exactly one comment from the factory
      And that comment names commit "l4ter01" as the commit "main" is green at
      And that comment doesn't name commit "m3rg001" as the commit "main" is green at
      And that comment says the cause that broke "main" still stands

    @ac-3
    Scenario: A later main commit that fails again after the break cleared adds no second comment
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Queued
      And item "BUG" has no merged change
      And commit "l4ter01" on "main" contains commit "m3rg001" and isn't a change of item "BUG"
      And CI passes every check on commit "l4ter01"
      And commit "l4ter02" on "main" contains commit "m3rg001"
      And the check "test" failed on commit "l4ter02"
      When the factory reads CI on "main"
      Then item "BUG"'s issue has exactly one comment from the factory
      And that comment names commit "l4ter01" as the commit "main" is green at

  Rule: Once its break has cleared, the bug item is ordered as any bug item is, and other items are claimed beside it

    @ac-4
    Scenario: The cleared break's bug item is claimed ahead of older items without the "bug" label, and another item is claimed beside it
      Given current WIP is 2
      And item "A" is Queued
      And item "C" is Queued
      And commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Queued
      And the break on "main" cleared when CI passed on a re-run of commit "m3rg001"
      When the scheduler ticks
      Then item "BUG" is "InProgress"
      And item "A" is "InProgress"
      And item "C" is "Queued"
      And 2 items are "InProgress"

    @ac-4
    Scenario: The cleared break's bug item waits behind a bug item of a higher priority, as any bug item does
      Given current WIP is 2
      And item "A" is Queued
      And item "P1" is Queued, has priority 1, and carries the "bug" label
      And commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Queued
      And the break on "main" cleared when CI passed on a re-run of commit "m3rg001"
      When the scheduler ticks
      Then item "P1" is "InProgress"
      And item "BUG" is "InProgress"
      And item "A" is "Queued"

    @ac-4
    Scenario: The Floor's "Production Line" lists the cleared break's bug item where any bug item of its priority goes
      Given an operator "octo" is signed in
      And item "A" is Queued
      And item "P1" is Queued, has priority 1, and carries the "bug" label
      And commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Queued
      And the break on "main" cleared when CI passed on a re-run of commit "m3rg001"
      When "octo" opens the Floor
      Then the Floor's "Production Line" lists the items to claim in the order "P1", "BUG", "A"

  Rule: A break cleared by the bug item's own merged change moves the bug item on as today, with no comment

    @ac-5 @regression
    Scenario: The bug item's merge passes CI on main, the break clears and the bug item is Done, with no comment
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Accepted after its PR merged into "main" as commit "f1x0001", which contains commit "m3rg001"
      When CI passes every check on commit "f1x0001"
      And the factory reads CI on "main"
      Then the break on "main" is cleared
      And item "BUG" is "Done"
      And item "BUG"'s issue has no comment saying the cause that broke "main" still stands

    @ac-5 @regression
    Scenario: The bug item's merge passes CI on a later main commit that contains it, and the bug item is Done, with no comment
      Given commit "m3rg001" broke "main" and the factory filed bug item "BUG" for it
      And item "BUG" is Accepted after its PR merged into "main" as commit "f1x0001", which contains commit "m3rg001"
      And commit "l4ter01" on "main" contains commit "f1x0001"
      When CI passes every check on commit "l4ter01"
      And the factory reads CI on "main"
      Then the break on "main" is cleared
      And item "BUG" is "Done"
      And item "BUG"'s issue has no comment saying the cause that broke "main" still stands
