@pbi-1620
Feature: Removing the API key ends the hour's wait its empty credit set, so the factory starts work on the subscription at once
  The factory pays for its agents with a subscription token, an API key or both. When an agent's call is refused, the
  run waits, and the factory starts no item until that wait ends. An API key with no credit left sets a wait of an hour.
  The subscription's usage limit sets a wait until the limit resets, which can be days away.
  Before this item, a wait didn't say which of the two set it. An owner who removed the empty key and restarted the
  factory on the subscription still waited out the hour, and Floor didn't say why nothing started.
  With this item, a worker that starts with a subscription token and no API key ends the waits the empty key set, and
  only those. Floor says that no item starts while a run waits, and until when.
  Scenarios tagged @regression check waits that already stay today, so they pass before the build.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub, the
  agents and the cells are fakes. No scenario waits for a real hour to pass: each tick and each look at Floor is given
  its time.

  Background:
    Given the control plane is running with a fake board
    And the factory has 2 free WIP slots

  Rule: A worker that starts with a subscription token and no API key ends each wait an API key with no credit left set

    @ac-1 @db
    Scenario: The item whose run waited on the empty key is claimed on the next tick
      Given item "A"'s run waits for an hour because the API key had no credit left
      And no other item is Queued
      When the worker starts with a subscription token and no API key
      And the scheduler ticks once before that hour is over
      Then item "A"'s run no longer waits
      And item "A" is "InProgress"

    @ac-1 @db
    Scenario: Another queued item is claimed on the next tick too
      Given item "A"'s run waits for an hour because the API key had no credit left
      And item "B" is Queued and has never run
      When the worker starts with a subscription token and no API key
      And the scheduler ticks once before that hour is over
      Then items "A" and "B" are "InProgress"

    @ac-1 @db
    Scenario: Every wait the empty key set ends, not only the first
      Given item "A"'s run waits for an hour because the API key had no credit left
      And item "D"'s run waits for an hour because the API key had no credit left
      When the worker starts with a subscription token and no API key
      And the scheduler ticks once before that hour is over
      Then item "A"'s run no longer waits
      And item "D"'s run no longer waits
      And items "A" and "D" are "InProgress"

    @ac-1 @db
    Scenario: An API key setting left blank counts as no API key
      Given item "A"'s run waits for an hour because the API key had no credit left
      When the worker starts with a subscription token and an API key setting that holds only spaces
      And the scheduler ticks once before that hour is over
      Then item "A"'s run no longer waits
      And item "A" is "InProgress"

  Rule: A wait for the subscription's usage limit stays when the worker starts with a subscription token

    @ac-2 @db @regression
    Scenario Outline: The wait for the usage limit stays when the worker starts with <credentials>
      Given item "A"'s run waits 3 days for the subscription's usage limit to reset
      And item "B" is Queued and has never run
      When the worker starts with <credentials>
      And the scheduler ticks once before the usage limit resets
      Then item "A"'s run still waits until the usage limit resets
      And items "A" and "B" are "Queued"

      Examples:
        | credentials                         |
        | a subscription token and no API key |
        | a subscription token and an API key |

    @ac-2 @db
    Scenario: Ending the empty key's wait leaves another run's wait for the usage limit, so still no item starts
      Given item "A"'s run waits for an hour because the API key had no credit left
      And item "D"'s run waits 3 days for the subscription's usage limit to reset
      When the worker starts with a subscription token and no API key
      And the scheduler ticks once before that hour is over
      Then item "A"'s run no longer waits
      And item "D"'s run still waits until the usage limit resets
      And items "A" and "D" are "Queued"

  Rule: A wait the empty API key set stays while that key is still set

    @ac-3 @db
    Scenario: The wait stays when the worker starts with that key alone
      Given item "A"'s run waits for an hour because the API key had no credit left
      And item "B" is Queued and has never run
      When the worker starts with that API key and no subscription token
      And the scheduler ticks once before that hour is over
      Then item "A"'s run still waits until that hour is over
      And items "A" and "B" are "Queued"

    @ac-3 @db @regression
    Scenario: The wait stays when the worker starts with that key and a subscription token
      Given item "A"'s run waits for an hour because the API key had no credit left
      And item "B" is Queued and has never run
      When the worker starts with that API key and a subscription token
      And the scheduler ticks once before that hour is over
      Then item "A"'s run still waits until that hour is over
      And items "A" and "B" are "Queued"

  Rule: While a run waits, Floor says no item starts until the wait ends, with the time

    @ac-4 @db
    Scenario Outline: Floor says until when no item starts while a run waits because <reason>
      Given the owner, whose time zone is UTC, is signed in
      And item "A"'s run waits until "2026-12-05 14:00" UTC because <reason>
      When the owner opens Floor at "2026-12-05 13:20" UTC
      Then Floor says no item starts until "2026-12-05 14:00", when the run's wait ends

      Examples:
        | reason                                     |
        | the API key had no credit left             |
        | the subscription's usage limit was reached |

    @ac-4 @db
    Scenario: Floor gives the time in the owner's own time zone
      Given the owner, whose time zone is "Australia/Sydney", is signed in
      And item "A"'s run waits until "2026-12-05 14:00" UTC because the API key had no credit left
      When the owner opens Floor at "2026-12-05 13:20" UTC
      Then Floor says no item starts until "2026-12-06 01:00", when the run's wait ends

    @ac-4 @db
    Scenario: With two runs waiting, Floor gives the time the later wait ends, since no item starts before it
      Given the owner, whose time zone is UTC, is signed in
      And item "A"'s run waits until "2026-12-05 14:00" UTC because the API key had no credit left
      And item "D"'s run waits until "2026-12-08 09:00" UTC because the subscription's usage limit was reached
      When the owner opens Floor at "2026-12-05 13:20" UTC
      Then Floor says no item starts until "2026-12-08 09:00", when the run's wait ends

    @ac-4 @db
    Scenario: A run that is over holds no item back, so Floor leaves its wait out
      Given the owner, whose time zone is UTC, is signed in
      And item "A"'s run waits until "2026-12-05 14:00" UTC because the API key had no credit left
      And item "D"'s run ended while it waited until "2026-12-08 09:00" UTC
      When the owner opens Floor at "2026-12-05 13:20" UTC
      Then Floor says no item starts until "2026-12-05 14:00", when the run's wait ends

    @ac-4 @db
    Scenario: Floor stops saying it once the wait's time has passed
      Given the owner, whose time zone is UTC, is signed in
      And item "A"'s run waits until "2026-12-05 14:00" UTC because the API key had no credit left
      When the owner opens Floor at "2026-12-05 13:20" UTC
      Then Floor says no item starts until "2026-12-05 14:00", when the run's wait ends
      When the owner opens Floor at "2026-12-05 14:01" UTC
      Then Floor doesn't say that no item starts

    @ac-4 @db
    Scenario: Floor stops saying it once the worker has ended the wait
      Given the owner, whose time zone is UTC, is signed in
      And item "A"'s run waits for an hour because the API key had no credit left
      When the owner opens Floor before that hour is over
      Then Floor says no item starts until that hour is over
      When the worker starts with a subscription token and no API key
      And the owner opens Floor before that hour is over
      Then Floor doesn't say that no item starts
