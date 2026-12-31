@pbi-1026
Feature: npm run bdd:repeat can prove a scenario steady under load, with a --load option
  `npm run bdd:repeat -- --times <n> --name "<scenario name>"` (#376) runs one scenario n times, one run after another.
  On an idle machine a timing-sensitive scenario can pass all of its runs and still fail on a busy CI runner. With this
  item, `--load <m>` keeps m load processes running beside the runs, so such a scenario is proven on a busy machine
  before its PR opens.
  A load process is a process bdd:repeat starts only to keep a processor busy. It is no part of a run. The scenarios
  count only the load processes started by the bdd:repeat they run, never those of another bdd:repeat on the machine.
  The scenarios run bdd:repeat against #376's practice scenarios, whose passes and failures the test sets. To count the
  load processes while a run goes on, the test holds that run until it has counted them, so no result depends on how
  fast the machine is. The spec scenario reads the design spec on main.

  Rule: --load keeps that many load processes running while each run goes on, and the report names the load

    @ac-1
    Scenario: Two load processes run during each of 3 passing runs, and the report says all 3 passed under a load of 2
      Given a practice scenario "Counts to three" that passes on every run
      When the owner runs `npm run bdd:repeat -- --times 3 --load 2 --name "Counts to three"`
      Then exactly 2 load processes were running while each of runs 1, 2 and 3 went on
      And the practice scenario ran 3 times, one run after another
      And the script reports that 3 of 3 runs passed under a load of 2
      And the script exits with code 0

    @ac-1
    Scenario: The number of load processes is the number --load gives
      Given a practice scenario "Counts to three" that passes on every run
      When the owner runs `npm run bdd:repeat -- --times 1 --load 1 --name "Counts to three"`
      Then exactly 1 load process was running while run 1 went on
      And the script reports that 1 of 1 runs passed under a load of 1

    @ac-1
    Scenario: Each load process keeps a processor busy while a run goes on
      Given a practice scenario "Counts to three" that passes on every run
      When the owner runs `npm run bdd:repeat -- --times 1 --load 2 --name "Counts to three"`
      Then exactly 2 load processes were running while run 1 went on
      And each of those load processes used processor time while run 1 went on

    @ac-1
    Scenario: A failed run under load doesn't end the load for the runs after it
      Given a practice scenario "Counts to three" that fails on run 1 and passes on the others
      When the owner runs `npm run bdd:repeat -- --times 3 --load 2 --name "Counts to three"`
      Then exactly 2 load processes were running while each of runs 1, 2 and 3 went on
      And the script names run 1 as failed
      And the script exits with a non-zero code

  Rule: Once bdd:repeat has exited, however it ended, none of the load processes it started is still running

    @ac-2
    Scenario: Every run passes, and no load process outlives the script
      Given a practice scenario "Counts to three" that passes on every run
      When the owner runs `npm run bdd:repeat -- --times 2 --load 2 --name "Counts to three"`
      Then exactly 2 load processes were running while each of runs 1 and 2 went on
      And the script exits with code 0
      And none of the load processes the script started was still running once it had exited

    @ac-2
    Scenario: Every run fails, and no load process outlives the script
      Given a practice scenario "Counts to three" that fails on every run
      When the owner runs `npm run bdd:repeat -- --times 2 --load 2 --name "Counts to three"`
      Then exactly 2 load processes were running while each of runs 1 and 2 went on
      And the script exits with a non-zero code
      And none of the load processes the script started was still running once it had exited

    @ac-2
    Scenario: The script is sent SIGTERM during a run, and no load process outlives it
      Given a practice scenario "Counts to three" that passes on every run
      When the owner runs `npm run bdd:repeat -- --times 3 --load 2 --name "Counts to three"` and the script is sent SIGTERM while run 1 goes on
      Then exactly 2 load processes were running when SIGTERM was sent
      And the script exits with a non-zero code
      And none of the load processes the script started was still running once it had exited

  Rule: A load that isn't a whole number above zero is refused, and nothing runs

    @ac-3
    Scenario Outline: A load of <load> is refused, and no scenario runs
      Given a practice scenario "Counts to three" that passes on every run
      When the owner runs `npm run bdd:repeat -- --times 3 --load <load> --name "Counts to three"`
      Then the script says the load must be a whole number above zero
      And the script exits with a non-zero code
      And the practice scenario "Counts to three" never ran

      Examples:
        | load |
        | 0    |
        | -1   |
        | 1.5  |
        | two  |

  Rule: Without --load, bdd:repeat starts no load process and its report is the one it gave before this item

    @ac-4 @regression
    Scenario: Every run passes without --load, with no load process and the same report as before
      Given a practice scenario "Counts to three" that passes on every run
      When the owner runs `npm run bdd:repeat -- --times 3 --name "Counts to three"`
      Then no load process was running while any run went on
      And the script exits with code 0
      And the script's report, with each run's time shown as "<time>", reads:
        """
        Running "Counts to three" 3 times, one run after another.
        run 1 of 3 passed (<time>)
        run 2 of 3 passed (<time>)
        run 3 of 3 passed (<time>)
        3 of 3 runs passed.
        """

    @ac-4 @regression
    Scenario: A run fails without --load, with no load process and the same report as before
      Given a practice scenario "Counts to three" that fails on run 1 and passes on the others
      When the owner runs `npm run bdd:repeat -- --times 2 --name "Counts to three"`
      Then no load process was running while any run went on
      And the script exits with a non-zero code
      And the script's report, with each run's time shown as "<time>" and run 1's own output as "<output>", reads:
        """
        Running "Counts to three" 2 times, one run after another.
        run 1 of 2 failed (<time>). Its output:
        <output>
        (end of run 1's output)
        run 2 of 2 passed (<time>)
        1 of 2 runs passed. Run 1 failed.
        """

  Rule: Spec §6 "Proving a scenario steady" describes --load and the load a fix for a flaky scenario is proven under

    @ac-5
    Scenario: Spec §6 describes the --load option
      When a reader reads the "Proving a scenario steady" part of spec §6 of the design spec
      Then it says `--load <m>` keeps m load processes running while each run goes on
      And it says none of those load processes is still running once the script has exited
      And it says a load that isn't a whole number above zero is refused and runs nothing

    @ac-5
    Scenario: Spec §6 says a fix for a flaky scenario shows its 20 passing runs at a load of 4
      When a reader reads the "Proving a scenario steady" part of spec §6 of the design spec
      Then it says a fix for a flaky scenario shows 20 passing runs in a row at a load of 4
