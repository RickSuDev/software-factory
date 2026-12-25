@pbi-1211
Feature: Test steps wait at least 60 seconds for something real, through one shared helper, so a busy machine can't fail them
  Many steps wait for something real to happen, such as a worker taking the lock or a row reaching the database.
  Several step files keep their own copy of a small wait helper. Each copy checks again and again until the thing
  holds, and gives up after its own limit, often 10 or 30 real seconds. On a busy test machine the real thing can
  take longer than that even though nothing is wrong. The step gives up, the scenario fails and main turns red.

  With this item, the suite has one shared wait helper. It gives up on a wait only after at least 60 real seconds,
  and refuses a limit under that. When it gives up, its message names what it was waiting for. A limit counted in
  a worker's own fake time stays in force, so a scenario that checks one still fails when the behaviour comes too
  late in fake time.

  The scenarios that run the helper give it a real clock the test controls. "40 real seconds after the wait
  starts" means the test moves that clock on by 40 seconds, so no scenario waits 40 or 60 seconds of real time.

  The files this item covers are the ones that keep their own wait helper, or give up on a real-time wait after
  less than 60 seconds some other way, today. A file gives up early if it calls a wait helper with a short limit,
  loops until a deadline under 60 seconds away (such as Date.now() + 10_000), or races the wait against a short
  sleep or timer. A file that turns out to hold no such wait stays in the list, and simply passes:
    - features/support/worker-clocks.ts
    - features/steps/pbi-133.steps.ts
    - features/steps/pbi-134.steps.ts
    - features/steps/pbi-154.steps.ts
    - features/steps/pbi-156.steps.ts
    - features/steps/pbi-157.steps.ts
    - features/steps/pbi-158.steps.ts
    - features/steps/pbi-281.steps.ts
    - features/steps/pbi-286.steps.ts
    - features/steps/pbi-288.steps.ts
    - features/steps/pbi-290.steps.ts
    - features/steps/pbi-376.steps.ts
    - features/steps/pbi-377.steps.ts
    - features/steps/pbi-396.steps.ts
    - features/steps/pbi-435.steps.ts
    - features/steps/pbi-468.steps.ts
    - features/steps/pbi-503.steps.ts
    - features/steps/pbi-582.steps.ts
    - features/steps/pbi-739.steps.ts
    - features/steps/pbi-798.steps.ts
    - features/steps/pbi-829.steps.ts
    - features/steps/pbi-944.steps.ts
    - src/worker/main.test.ts

  Rule: The helper keeps waiting for something real for at least 60 seconds

    @ac-1
    Scenario: Something that comes to hold 40 real seconds after the wait starts is waited for, and the wait passes
      Given something that comes to hold 40 seconds after the wait starts, by a real clock the test controls
      When the shared wait helper waits for it, with no limit of its own
      And the test moves the real clock on by 40 seconds
      Then the wait passes

    @ac-1
    Scenario: Something that comes to hold 59 real seconds after the wait starts is waited for, and the wait passes
      Given something that comes to hold 59 seconds after the wait starts, by a real clock the test controls
      When the shared wait helper waits for it, with no limit of its own
      And the test moves the real clock on by 59 seconds
      Then the wait passes

    @ac-1
    Scenario: Something that comes to hold 40 real seconds after the wait starts is waited for under a 90-second limit, and the wait passes
      Given something that comes to hold 40 seconds after the wait starts, by a real clock the test controls
      When the shared wait helper waits for it, with a limit of 90 seconds
      And the test moves the real clock on by 40 seconds
      Then the wait passes

  Rule: When its limit passes, the helper fails, naming what it was waiting for

    @ac-2
    Scenario: Something that never comes to hold fails the wait once 60 real seconds have passed, naming what it waited for
      Given something that never comes to hold, described as "the standby worker took the lock"
      When the shared wait helper waits for it, with no limit of its own
      And the test moves the real clock on by 60 seconds
      Then the wait fails
      And its message names "the standby worker took the lock"

    @ac-2
    Scenario: The wait has not given up 59 real seconds in
      Given something that never comes to hold, described as "the standby worker took the lock"
      When the shared wait helper waits for it, with no limit of its own
      And the test moves the real clock on by 59 seconds
      Then the wait is still waiting

    @ac-2
    Scenario: Something that never comes to hold fails a wait with a 90-second limit once 90 real seconds have passed, naming what it waited for
      Given something that never comes to hold, described as "the heartbeat row reached the database"
      When the shared wait helper waits for it, with a limit of 90 seconds
      And the test moves the real clock on by 89 seconds
      Then the wait is still waiting
      When the test moves the real clock on by 1 more second
      Then the wait fails
      And its message names "the heartbeat row reached the database"

  Rule: The helper refuses a limit under 60 seconds

    @ac-3
    Scenario: A caller that asks for a limit of 30 seconds fails at once, and is told why
      Given something that never comes to hold, described as "the worker exited"
      When the shared wait helper is asked to wait for it, with a limit of 30 seconds
      Then the call fails before the test moves the real clock on at all
      And its message says the limit of 30 seconds is under the least limit of 60 seconds

    @ac-3
    Scenario: A caller that asks for a limit of 59 seconds fails at once, and is told why
      Given something that never comes to hold, described as "the worker exited"
      When the shared wait helper is asked to wait for it, with a limit of 59 seconds
      Then the call fails before the test moves the real clock on at all
      And its message says the limit of 59 seconds is under the least limit of 60 seconds

    @ac-3
    Scenario: A caller that asks for a limit of exactly 60 seconds is not refused
      Given something that comes to hold 10 seconds after the wait starts, by a real clock the test controls
      When the shared wait helper waits for it, with a limit of 60 seconds
      And the test moves the real clock on by 10 seconds
      Then the wait passes

  Rule: The covered files wait only through the shared helper, and never give up under 60 real seconds

    @ac-4
    Scenario: None of the covered files gives up on a wait after less than 60 real seconds, in any way
      Given the files this item covers:
        | file |
        | features/support/worker-clocks.ts |
        | features/steps/pbi-133.steps.ts |
        | features/steps/pbi-134.steps.ts |
        | features/steps/pbi-154.steps.ts |
        | features/steps/pbi-156.steps.ts |
        | features/steps/pbi-157.steps.ts |
        | features/steps/pbi-158.steps.ts |
        | features/steps/pbi-281.steps.ts |
        | features/steps/pbi-286.steps.ts |
        | features/steps/pbi-288.steps.ts |
        | features/steps/pbi-290.steps.ts |
        | features/steps/pbi-376.steps.ts |
        | features/steps/pbi-377.steps.ts |
        | features/steps/pbi-396.steps.ts |
        | features/steps/pbi-435.steps.ts |
        | features/steps/pbi-468.steps.ts |
        | features/steps/pbi-503.steps.ts |
        | features/steps/pbi-582.steps.ts |
        | features/steps/pbi-739.steps.ts |
        | features/steps/pbi-798.steps.ts |
        | features/steps/pbi-829.steps.ts |
        | features/steps/pbi-944.steps.ts |
        | src/worker/main.test.ts |
      When their code is read
      Then none of them gives up on a wait after less than 60 real seconds, counting each of these ways of giving up:
        | way of giving up                                                           |
        | calling a wait helper with a limit under 60 seconds                        |
        | looping until a deadline under 60 seconds away, such as Date.now() + 10_000 |
        | racing the wait against a sleep or timer of under 60 seconds               |
      And a limit counted in a worker's own fake time is not counted as giving up

    @ac-4
    Scenario: None of the covered files keeps its own copy of the wait helper
      Given the files this item covers:
        | file |
        | features/support/worker-clocks.ts |
        | features/steps/pbi-133.steps.ts |
        | features/steps/pbi-134.steps.ts |
        | features/steps/pbi-154.steps.ts |
        | features/steps/pbi-156.steps.ts |
        | features/steps/pbi-157.steps.ts |
        | features/steps/pbi-158.steps.ts |
        | features/steps/pbi-281.steps.ts |
        | features/steps/pbi-286.steps.ts |
        | features/steps/pbi-288.steps.ts |
        | features/steps/pbi-290.steps.ts |
        | features/steps/pbi-376.steps.ts |
        | features/steps/pbi-377.steps.ts |
        | features/steps/pbi-396.steps.ts |
        | features/steps/pbi-435.steps.ts |
        | features/steps/pbi-468.steps.ts |
        | features/steps/pbi-503.steps.ts |
        | features/steps/pbi-582.steps.ts |
        | features/steps/pbi-739.steps.ts |
        | features/steps/pbi-798.steps.ts |
        | features/steps/pbi-829.steps.ts |
        | features/steps/pbi-944.steps.ts |
        | src/worker/main.test.ts |
      When their code is read
      Then none of them defines its own wait helper
      And each of them that waits for something real does so through the shared wait helper

    @ac-4
    Scenario Outline: The code check catches each way of giving up on a real wait too early
      Given a scratch file whose only wait <gives up early>
      When the code check for this item reads the scratch file
      Then it reports that the scratch file gives up on a wait after less than 60 real seconds

      Examples:
        | gives up early                                                    |
        | calls a wait helper with a limit of 10 seconds                    |
        | loops until Date.now() + 10_000                                   |
        | races the thing it waits for against a 5-second sleep             |
        | races the thing it waits for against a 30-second timer            |

    @ac-4
    Scenario Outline: The code check lets through a wait that keeps going for 60 real seconds or more, or a fake-time limit
      Given a scratch file whose only wait <waits>
      When the code check for this item reads the scratch file
      Then it reports nothing for the scratch file

      Examples:
        | waits                                                                  |
        | goes through the shared wait helper with no limit of its own           |
        | goes through the shared wait helper with a limit of 90 seconds         |
        | loops until Date.now() + 60_000                                        |
        | checks a limit of 10 seconds in a worker's own fake time               |

  Rule: A limit in a worker's own fake time still holds

    @ac-5
    Scenario: Behaviour that comes later than a fake-time limit fails the wait, however little real time has passed
      Given a worker on a fake clock
      And something that comes to hold once the worker's fake clock has moved on by 15 seconds
      When the shared wait helper waits for it, with a limit of 10 seconds in the worker's fake time
      Then the wait fails before 60 real seconds have passed
      And its message names what it was waiting for

    @ac-5
    Scenario: Behaviour that comes within a fake-time limit passes the wait
      Given a worker on a fake clock
      And something that comes to hold once the worker's fake clock has moved on by 5 seconds
      When the shared wait helper waits for it, with a limit of 10 seconds in the worker's fake time
      Then the wait passes
