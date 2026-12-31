@pbi-421 @db
Feature: Floor says when a usage pause holds every start back, and until when
  A cell's usage report can pause the factory until the plan's usage limit resets. While the pause is active the
  scheduler starts no item, yet Floor goes on listing the queued items as next to claim and says nothing of the
  pause. Only the Configuration page shows it. With this item, Floor shows a notice saying no item starts until the
  pause ends, with that time, and a link to the Configuration page, where an operator can clear the pause.
  The backlog item calls the list of what the factory claims next "Next up". PBI 430 replaced that section with
  "Production Line", and its locked scenarios keep the "Next up" heading off Floor. So in this file "Production Line"
  stands for "Next up": the notice shows above it, and its items and their order stay as they are.
  Floor is the SPA's Floor, rendered from the API's answer to GET /v1/floor. The pause is active while its end is
  still to come. A pause whose end is now or has passed is no pause, as the scheduler reads it. Times on Floor read
  "YYYY-MM-DD HH:MM" in the viewer's time zone, as its other times do.
  GitHub, the cells and the clock are fakes. Each scenario starts at "2026-11-27 12:00" UTC, with no usage pause and
  the viewer's time zone "UTC", unless it says otherwise.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  # ---------------------------------------------------------------------------------------------------------------
  # AC-1: the notice, and the time the pause ends
  # ---------------------------------------------------------------------------------------------------------------

  Rule: While a usage pause is active, Floor says above "Production Line" that no item starts until the pause ends, in the viewer's time

    @ac-1
    Scenario: Floor says no item starts until the pause ends
      Given items 61 and 62 are Queued, in that board order
      And a usage pause that ends at "2026-11-27 15:30" UTC
      When the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 15:30"
      And the usage pause notice is above "Production Line"

    @ac-1
    Scenario Outline: The time the pause ends shows in the viewer's time zone, on the viewer's own date
      Given the viewer's time zone is "<zone>"
      And a usage pause that ends at "2026-11-27 23:30" UTC
      When the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "<shown>"

      Examples:
        | zone             | shown            |
        | Europe/Berlin    | 2026-11-28 00:30 |
        | America/New_York | 2026-11-27 18:30 |
        | Asia/Tokyo       | 2026-11-28 08:30 |

    @ac-1
    Scenario: The notice shows even when nothing is queued
      Given the factory holds no items
      And a usage pause that ends at "2026-11-27 15:30" UTC
      When the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 15:30"
      And the usage pause notice is above "Production Line"

    @ac-1
    Scenario: When a later usage report moves the pause's end, the notice gives the new time
      Given a usage pause that ends at "2026-11-27 15:30" UTC
      When the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 15:30"
      When the usage pause's end moves to "2026-11-27 18:00" UTC
      And the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 18:00"

  # ---------------------------------------------------------------------------------------------------------------
  # AC-2: the way to the Configuration page
  # ---------------------------------------------------------------------------------------------------------------

  Rule: The notice links to the Configuration page, where an operator can clear the pause

    @ac-2
    Scenario: The notice itself links to the Configuration page
      Given a usage pause that ends at "2026-11-27 15:30" UTC
      When the operator opens Floor
      Then the usage pause notice holds a link to the Configuration page

    @ac-2
    Scenario: An operator follows the notice's link and clears the pause, and the notice goes
      Given a usage pause that ends at "2026-11-27 15:30" UTC
      When the operator opens Floor
      Then the usage pause notice holds a link to the Configuration page
      When the operator follows the usage pause notice's link
      Then the Configuration page they reach has a button to clear the usage pause
      When "octo" clears the usage pause, giving the reason "We raised the plan's limit."
      And the operator opens Floor
      Then Floor shows no usage pause notice

  # ---------------------------------------------------------------------------------------------------------------
  # AC-3: the list stays as it was
  # ---------------------------------------------------------------------------------------------------------------

  Rule: "Production Line" lists the same items in the same order while the pause is active

    @ac-3
    Scenario: The items and their order are the same under the notice as before the pause
      Given item 60 is InProgress
      And items 61, 62 and 63 are Queued, in that board order
      And item 46 is Queued and depends on item 12, which is still open
      When the operator opens Floor
      Then "Production Line" lists items 60, 61, 62, 63 and 46, in that order
      When a usage pause begins that ends at "2026-11-27 15:30" UTC
      And the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 15:30"
      And "Production Line" lists items 60, 61, 62, 63 and 46, in that order

    @ac-3
    Scenario: The notice takes none of the list's 10 rows
      Given items 71, 72, 73, 74, 75, 76, 77, 78, 79, 80 and 81 are Queued, in that board order
      And a usage pause that ends at "2026-11-27 15:30" UTC
      When the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 15:30"
      And "Production Line" lists items 71, 72, 73, 74, 75, 76, 77, 78, 79 and 80, in that order
      And under "Production Line" Floor shows a line saying 1 more item is queued

  # ---------------------------------------------------------------------------------------------------------------
  # AC-4: no pause, no notice
  # ---------------------------------------------------------------------------------------------------------------

  Rule: With no usage pause, or one whose time has passed, Floor shows no usage pause notice

    # Floor shows no notice today, so each scenario here also sees the notice while a pause is active.

    @ac-4
    Scenario: The notice shows only once there is a pause
      Given item 61 is Queued
      When the operator opens Floor
      Then Floor shows no usage pause notice
      When a usage pause begins that ends at "2026-11-27 15:30" UTC
      And the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 15:30"

    @ac-4
    Scenario Outline: The notice is gone <when>, though nothing cleared the pause
      Given a usage pause that ends at "2026-11-27 15:30" UTC
      When the clock reaches "2026-11-27 15:29" UTC
      And the operator opens Floor
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 15:30"
      When the clock reaches "<time>" UTC
      And the operator opens Floor
      Then Floor shows no usage pause notice

      Examples:
        | when                         | time             |
        | at the moment the pause ends | 2026-11-27 15:30 |
        | a minute after the pause     | 2026-11-27 15:31 |
        | the day after the pause      | 2026-11-28 15:30 |

  # ---------------------------------------------------------------------------------------------------------------
  # AC-5: the API's answer, and the SPA's Floor drawn from it
  # ---------------------------------------------------------------------------------------------------------------

  Rule: The API's Floor answer carries the time the pause ends, or null, and the SPA's Floor shows its notice from that

    @ac-5
    Scenario: The answer carries the time an active pause ends
      Given a usage pause that ends at "2026-11-27 15:30" UTC
      When a client reads the API's Floor answer
      Then the answer gives "2026-11-27 15:30" UTC as the time the usage pause ends

    @ac-5
    Scenario: With no usage pause, the answer carries null
      Given the factory has no usage pause
      When a client reads the API's Floor answer
      Then the answer carries the time the usage pause ends as null

    @ac-5
    Scenario Outline: With a pause that ended <when>, the answer carries null
      Given a usage pause that ends at "<end>" UTC
      When a client reads the API's Floor answer
      Then the answer carries the time the usage pause ends as null

      Examples:
        | when         | end              |
        | just now     | 2026-11-27 12:00 |
        | an hour ago  | 2026-11-27 11:00 |

    @ac-5
    Scenario: The SPA's Floor shows the time the answer carries
      Given the viewer's time zone is "Europe/Berlin"
      And a usage pause that ends at "2026-11-27 15:30" UTC
      When a client reads the API's Floor answer
      Then the answer gives "2026-11-27 15:30" UTC as the time the usage pause ends
      When the SPA's Floor is drawn from that answer
      Then Floor shows a usage pause notice saying no item starts until "2026-11-27 16:30"
