@pbi-997
Feature: The #990 scenarios pass on any item branch that holds #971's deadlock fix, even one behind main
  #990 made main green again after 1ba833e by checking that the deadlock check still takes #971's fix out once the
  fix is on main. Four of its scenarios start by checking that the branch under test holds origin/main:
  "On main as it stands with the fix merged, the scenario that takes the fix out passes",
  "On main, each source file the fix changed is put back as it stood before the fix",
  "On main, the deadlock's regression test hangs or fails against the copy without the fix" and
  "A file named as one the fix changed, which the fix never changed, still fails the scenario, and only that file is named".
  Each time main moves on, every item branch cut before that point is behind origin/main, and those four fail CI's
  `ci` check on the branch, though the branch holds the fix and nothing about the deadlock check is wrong there.
  What those scenarios need is that the branch holds #971's fix, merged to main as 1ba833e, not that it holds main's
  newest commit.

  "The #990 scenarios" are the scenarios in features/pbi-990-main-green-after-1ba833e.feature that CI runs, which
  are the ones not tagged @local. Each scenario below runs them in a scratch clone of the repo whose history and
  origin/main it sets up as the scenario says, with the #990 feature and its steps as this branch holds them.

  Rule: A branch that holds #971's fix passes the #990 scenarios even when it's behind origin/main

    @ac-1 @local
    Scenario: A branch one commit behind origin/main, with a commit of its own, passes the #990 scenarios
      Given an item branch that holds #971's deadlock fix and one commit of its own that touches no deadlock code
      And origin/main has one newer commit that the branch doesn't hold
      When CI runs the #990 scenarios on that branch
      Then every one of the #990 scenarios passes
      And no failure says the branch doesn't hold origin/main

    @ac-1
    Scenario: A branch cut long ago, many commits behind origin/main, passes the #990 scenarios
      Given an item branch that holds #971's deadlock fix and one commit of its own that touches no deadlock code
      And origin/main has 5 newer commits that the branch doesn't hold
      When CI runs the #990 scenarios on that branch
      Then every one of the #990 scenarios passes
      And no failure says the branch doesn't hold origin/main

    @ac-1 @local
    Scenario: Each of the four scenarios that checked for origin/main passes on a branch behind origin/main
      Given an item branch that holds #971's deadlock fix and one commit of its own that touches no deadlock code
      And origin/main has one newer commit that the branch doesn't hold
      When CI runs the #990 scenarios on that branch
      Then the scenario "On main as it stands with the fix merged, the scenario that takes the fix out passes" passes
      And the scenario "On main, each source file the fix changed is put back as it stood before the fix" passes
      And the scenario "On main, the deadlock's regression test hangs or fails against the copy without the fix" passes
      And the scenario "A file named as one the fix changed, which the fix never changed, still fails the scenario, and only that file is named" passes

  Rule: A branch that doesn't hold #971's fix still fails the #990 scenarios, and is told the fix is missing

    @ac-2
    Scenario: A branch without #971's fix fails the four scenarios that need the fix, each saying the fix is missing
      Given an item branch whose history doesn't hold #971's deadlock fix
      And origin/main holds #971's deadlock fix
      When CI runs the #990 scenarios on that branch
      Then the scenario "On main as it stands with the fix merged, the scenario that takes the fix out passes" fails
      And the scenario "On main, each source file the fix changed is put back as it stood before the fix" fails
      And the scenario "On main, the deadlock's regression test hangs or fails against the copy without the fix" fails
      And the scenario "A file named as one the fix changed, which the fix never changed, still fails the scenario, and only that file is named" fails
      And each of those failures says the branch doesn't hold #971's deadlock fix, 1ba833e

    @ac-2 @local
    Scenario: A branch without #971's fix is told the fix is missing, not that it's behind origin/main
      Given an item branch whose history doesn't hold #971's deadlock fix
      And origin/main holds #971's deadlock fix
      When CI runs the #990 scenarios on that branch
      Then no failure says the branch doesn't hold origin/main

  Rule: On main, the #990 scenarios pass as they do today

    @ac-3 @regression @local
    Scenario: On main as it stands, every one of the #990 scenarios passes
      Given a branch that is main as it stands, so origin/main and the branch are the same commit
      When CI runs the #990 scenarios on that branch
      Then every one of the #990 scenarios passes
