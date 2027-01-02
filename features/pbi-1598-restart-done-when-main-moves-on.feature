@pbi-1598
Feature: The watch-floor restart reports done when main moves on while it waits
  The watch-floor skill's restart (`watch-floor.mjs --restart`) picks the newest commit on `main`, restarts the
  services onto it, then reads the Floor until the worker runs that commit. Today it also waits until the Floor asks
  for no restart at all. When `main` gains another commit in the meantime, the Floor rightly asks for a restart onto
  that newer commit, so the script waits 10 minutes and ends on a STOP line, though its own restart went well.
  With this item, the restart is done once the worker runs the commit it was for and Prepare restart is cleared. When
  the Floor by then asks for a restart onto a newer commit, the script also names that commit, so whoever runs it
  knows to restart again. A worker that never reaches the commit still ends the script on its STOP line.
  These scenarios run the restart against a scratch git repo, a stand-in for Aspire that restarts nothing real, and a
  fake Floor that shows what each scenario says. The script's waits run on a fake clock, so "10 minutes pass" takes
  no real 10 minutes. "aaa111" is the commit the services ran before the restart, "bbb222" the commit the restart is
  for, and "ccc333" a newer commit that `main` gains after the restart picked "bbb222".

  Background:
    Given the services ran commit "aaa111" when the Floor asked for a restart onto commit "bbb222"
    And the watch-floor restart has drained the factory and restarted the services onto commit "bbb222"

  # ---------------------------------------------------------------------------------------------------------------
  # AC-1: the worker runs the commit, and the Floor already asks for a newer one
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A restart that reached its commit is done, and names the newer commit that still needs a restart

    @ac-1
    Scenario: Main moves on while the restart waits, and the restart reports done and names the newer commit
      Given the worker now runs commit "bbb222"
      And Prepare restart is now cleared
      And the Floor now asks for a restart onto commit "ccc333"
      When the restart waits for the worker
      Then the restart prints "done: the factory runs" with commit "bbb222"
      And the restart names commit "ccc333" as still needing a restart
      And the restart prints no STOP line
      And the restart exits with code 0

    @ac-1
    Scenario: Main moves on before the worker is up, and the restart reports done only once the worker runs its commit
      Given the worker still runs commit "aaa111" the first time the restart reads the Floor, and commit "bbb222" from the second time on
      And Prepare restart is now cleared
      And the Floor now asks for a restart onto commit "ccc333"
      When the restart waits for the worker
      Then the restart prints "done: the factory runs" with commit "bbb222"
      And the restart read the Floor at least 2 times before it printed that line
      And the restart names commit "ccc333" as still needing a restart
      And the restart exits with code 0

    @ac-1
    Scenario: Prepare restart is still in force at first, and the restart reports done only once it is cleared
      Given the worker now runs commit "bbb222"
      And Prepare restart is still in force the first time the restart reads the Floor, and cleared from the second time on
      And the Floor now asks for a restart onto commit "ccc333"
      When the restart waits for the worker
      Then the restart prints "done: the factory runs" with commit "bbb222"
      And the restart read the Floor at least 2 times before it printed that line
      And the restart names commit "ccc333" as still needing a restart
      And the restart exits with code 0

  # ---------------------------------------------------------------------------------------------------------------
  # AC-2: the worker runs the commit and the Floor asks for nothing more, as today
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A restart that reached its commit with nothing newer to restart onto reports done, as today

    @ac-2 @regression
    Scenario: The Floor asks for no restart, and the restart reports done and names no other commit
      Given the worker now runs commit "bbb222"
      And Prepare restart is now cleared
      And the Floor now asks for no restart
      When the restart waits for the worker
      Then the restart prints "done: the factory runs" with commit "bbb222"
      And the restart names no commit as still needing a restart
      And the restart prints no STOP line
      And the restart exits with code 0

  # ---------------------------------------------------------------------------------------------------------------
  # AC-3: the worker never reaches the commit, as today
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A worker still on an older commit after 10 minutes ends the restart on its STOP line, as today

    @ac-3 @regression
    Scenario Outline: The worker stays on the older commit while the Floor asks for <asked>, and the restart stops
      Given the worker still runs commit "aaa111" however often the restart reads the Floor
      And Prepare restart is now cleared
      And the Floor now asks for a restart onto commit "<asked>"
      When the restart waits for the worker and 10 minutes pass on the fake clock
      Then the restart ends on a STOP line that names commit "bbb222"
      And the restart doesn't print "done: the factory runs"
      And the restart exits with a code other than 0

      Examples:
        | asked  |
        | bbb222 |
        | ccc333 |
