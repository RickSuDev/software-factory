@pbi-1324
Feature: CI runs the restart script's own checks, so a broken one can't reach main unseen
  The restart script is `.claude/skills/watch-floor/watch-floor.mjs`, which watches Floor and restarts the factory when
  Floor asks. Run with `--selftest`, it checks itself: it prints "selftest passed", or it prints what went wrong and
  ends with a failure. Nothing runs that self-test unless a person does, so a change that breaks the script can merge
  with CI green.
  With this item, `npm test`, which CI runs, has a test that runs the self-test. "The restart script check" is that
  test. When the self-test fails, the check fails too, and its failure shows what the script printed.
  The scenarios with a copy run the same check on a copy of the script, and leave the script itself as it is.

  Rule: `npm test` runs the restart script's self-test

    @ac-1
    Scenario: The script as it stands passes its self-test under `npm test`
      Given the restart script as it stands in this repo
      When the restart script check runs as `npm test` runs it
      Then the restart script check has run the script with `--selftest`
      And the restart script check passes

  Rule: When the script's self-test fails, the check fails and shows the script's output

    @ac-2
    Scenario: A copy that describes Floor wrongly fails the check, which shows what the self-test found
      Given a copy of the restart script that leaves every item out of its line about Floor
      When the restart script check runs on the copy
      Then the restart script check fails
      And the check's failure shows every line the copy's self-test printed

    @ac-2
    Scenario Outline: The failure shows the script's output, whether it went to <stream>
      Given a copy of the restart script whose self-test prints these lines to <stream> and ends with a failure:
        """
        selftest failed: the made-up check of item 1324
         got: apples
        want: pears
        """
      When the restart script check runs on the copy
      Then the restart script check fails
      And the check's failure shows every line the copy's self-test printed

      Examples:
        | stream          |
        | standard output |
        | standard error  |

    @ac-2
    Scenario: A copy that says it passed but ends with a failure still fails the check
      Given a copy of the restart script whose self-test prints these lines to standard output and ends with a failure:
        """
        selftest passed
        """
      When the restart script check runs on the copy
      Then the restart script check fails
      And the check's failure shows every line the copy's self-test printed

    @ac-2
    Scenario: A copy too broken to start fails the check, which shows the error
      Given a copy of the restart script with a syntax error in it
      When the restart script check runs on the copy
      Then the restart script check fails
      And the check's failure shows the syntax error the copy ended with
