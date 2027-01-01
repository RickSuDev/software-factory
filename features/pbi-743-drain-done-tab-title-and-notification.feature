@pbi-743
Feature: When a drain finishes, Floor's tab and a browser notification say so
  An owner drains the factory to restart it or stop Docker, and has to wait for the cells still running to finish.
  Today only Floor's banner says when the drain is done, in the same style as while it drains, so the owner has to
  keep looking at the page. With this item, Floor's tab title starts with "Drain done" once no cell is running, and
  the browser shows one notification if the owner allows them. The banner also looks done: it starts with ✅ and has
  its own style. Lifting the drain, which Resume under Controls does, brings the usual tab title back.
  The usual tab title is the one the tab has when the factory isn't draining. "Styled as done" means the banner has
  the done class.
  A notification tells of a drain that finishes while Floor is open. Opening Floor on a drain that was already done
  shows the title and the banner, and no notification.
  As in PBI 279 and PBI 280, these scenarios run the SPA with no BFF and no real sign-in, and with a fake clock. The
  browser's tab title and its notifications are stand-ins that record what Floor does with them. "Floor refreshes"
  means Floor has read the factory again and drawn the answer.
  PBI 279's example of the done banner has no ✅, so the build adds the mark to that example.

  Background:
    Given the SPA's pages are rendered with react-dom/server
    And the SPA's API client calls a stubbed fetch that answers from fixture data, with no BFF and no real sign-in; the stub says who the viewer is and their roles

  Rule: Floor's tab title says when the drain is done

    @ac-1
    Scenario: The tab title says the drain is done once the last cell ends
      Given the factory drains with 1 cell still running
      And Floor is open in a browser tab
      When the last running cell ends and Floor refreshes
      Then Floor's tab title starts with "Drain done"

    @ac-1
    Scenario: The tab title stays the usual one until the last cell ends
      Given the factory drains with 2 cells still running
      And Floor is open in a browser tab
      When one running cell ends and Floor refreshes
      Then Floor's tab title is the usual one
      When the last running cell ends and Floor refreshes
      Then Floor's tab title starts with "Drain done"

    @ac-1
    Scenario: Opening Floor on a drain that's already done shows it in the tab title, with no notification
      Given the browser allows notifications
      And the factory drains with no cell running
      When I open Floor in a browser tab
      Then Floor's tab title starts with "Drain done"
      And the browser has shown no notification

  Rule: The browser shows one notification when the drain finishes

    @ac-2
    Scenario: A notification says the drain is done and no cell is running
      Given the browser allows notifications
      And the factory drains with 1 cell still running
      And Floor is open in a browser tab
      When the last running cell ends and Floor refreshes
      Then the browser has shown 1 notification
      And the notification says the drain is done and no cell is running

    @ac-2
    Scenario: Clicking the notification brings Floor's tab forward
      Given the browser allows notifications
      And the factory drains with 1 cell still running
      And Floor is open in a browser tab behind another one
      When the last running cell ends and Floor refreshes
      Then the browser has shown 1 notification
      When I click the notification
      Then Floor's tab comes forward

    @ac-2
    Scenario: No notification shows while a cell still runs
      Given the browser allows notifications
      And the factory drains with 2 cells still running
      And Floor is open in a browser tab
      When one running cell ends and Floor refreshes
      Then the browser has shown no notification
      When the last running cell ends and Floor refreshes
      Then the browser has shown 1 notification

    @ac-2
    Scenario: A later drain gets its own notification when it finishes
      Given the browser allows notifications
      And the factory drains with 1 cell still running
      And Floor is open in a browser tab
      When the last running cell ends and Floor refreshes
      Then the browser has shown 1 notification
      When the drain is lifted and Floor refreshes
      And the factory drains again with 1 cell still running and Floor refreshes
      Then the browser has still shown only 1 notification
      When the last running cell ends and Floor refreshes
      Then the browser has shown 2 notifications

  Rule: A drain that's already done isn't announced again

    @ac-3
    Scenario: Floor's later refreshes show no further notification
      Given the browser allows notifications
      And the factory drains with 1 cell still running
      And Floor is open in a browser tab
      When the last running cell ends and Floor refreshes
      Then the browser has shown 1 notification
      When Floor refreshes 5 more times with the drain still done
      Then the browser has still shown only 1 notification
      And Floor's tab title starts with "Drain done"

  Rule: Without notifications, the tab title and the banner still say the drain is done

    @ac-4
    Scenario Outline: The drain finishes in a browser where <notifications>
      Given <notifications>
      And the factory drains with 1 cell still running
      And Floor is open in a browser tab
      When the last running cell ends and Floor refreshes
      Then Floor's tab title starts with "Drain done"
      And Floor shows a banner beginning "✅ Drain done."
      And the browser has shown no notification
      And nothing on Floor has failed with an error

      Examples:
        | notifications                                     |
        | the owner refused notifications                   |
        | the owner hasn't allowed or refused notifications |
        | the browser has no notifications at all           |

  Rule: Lifting the drain brings the usual tab title back

    @ac-5
    Scenario: The owner lifts a finished drain from Floor
      Given the factory drains with no cell running
      When I open Floor in a browser tab
      Then Floor's tab title starts with "Drain done"
      When I lift the drain with Resume under Controls
      Then Floor's tab title is the usual one

    @ac-5
    Scenario: The drain is lifted from another tab
      Given the factory drains with no cell running
      When I open Floor in a browser tab
      Then Floor's tab title starts with "Drain done"
      When the drain is lifted and Floor refreshes
      Then Floor's tab title is the usual one

  Rule: The banner looks done only once no cell is running

    @ac-6
    Scenario: The banner reads "Draining" with no done style and no ✅ until the last cell ends
      Given the factory drains with 2 cells still running
      And Floor is open in a browser tab
      Then the drain's banner starts with "Draining: 2 cells still running."
      And the drain's banner isn't styled as done and has no "✅"
      When one running cell ends and Floor refreshes
      Then the drain's banner starts with "Draining: 1 cell still running."
      And the drain's banner isn't styled as done and has no "✅"
      When the last running cell ends and Floor refreshes
      Then the drain's banner is styled as done and starts with "✅"

    @ac-7
    Scenario: The banner of a drain with no cell running is styled as done and starts with ✅
      Given the factory drains with no cell running
      When I open Floor in a browser tab
      Then the drain's banner is styled as done and starts with "✅"
      And the drain's banner says "Drain done. No cell is running, so it's safe to restart the factory or stop Docker."
