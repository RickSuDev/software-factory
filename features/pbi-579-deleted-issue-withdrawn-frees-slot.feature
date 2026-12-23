@pbi-579
Feature: An item whose issue was deleted is withdrawn on the next poll and frees its slot
  Since #520, an item the factory holds that a board read leaves out has its own issue read, and is withdrawn only
  if that issue is closed or has lost the opt-in label. If the issue can't be read, the item stays put and the poll
  logs the failed read. A deleted issue can't be read: GitHub answers 410 Gone, or sometimes 404. So an item whose
  issue a person deleted stays where it is for good. An InProgress one keeps its PR open and holds a WIP slot that
  no other item can claim.
  With this item, a deleted issue counts as closed. A read of the issue that answers 410 Gone withdraws the item to
  Abandoned, as a closed issue does, and closes its PR with the comment every withdrawal posts. A read that answers
  404 withdraws the item only if a read of its repo succeeds, because GitHub also answers 404 for an issue in a repo
  the factory's App can't see. When the repo answers 404 too, or the issue read fails any other way, the item stays
  put and the poll logs the failed read, as today. The spec's Backlog watcher row in §4 says so.
  These scenarios run the factory's own GitHub board adapter against a stand-in for GitHub that the test controls.
  The stand-in serves the board, and answers a read of one issue, or of one repo, with whatever the scenario tells
  it to. The repo is "acme/widgets". Every scenario but the last rule's needs Postgres, which each test starts for
  itself, so cells and CI both run them. The readiness judge and the cells are fakes. "The spec" is
  docs/superpowers/specs/2026-11-05-software-factory-design.html.

  Background:
    Given the board "acme" project 7 holds 30 items from "acme/widgets", each labelled "factory"
    And the last poll's board read held all 30 items

  Rule: An InProgress item whose issue answers 410 Gone is withdrawn, its PR closes with the withdrawal comment, and its WIP slot frees

    @ac-1
    Scenario: An InProgress item whose issue answers 410 Gone moves to Abandoned
      Given the factory holds item "131" in state "InProgress" with an open PR
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 410 Gone
      When the poller runs once
      Then the factory holds item "131" in state "Abandoned"
      And the item's history shows one move "withdrawn" from "InProgress" to "Abandoned", made by the system
      And the poll reports no failed read of issue "131"

    @ac-1
    Scenario: The PR of an InProgress item whose issue answers 410 Gone closes with the withdrawal comment
      Given the factory holds item "131" in state "InProgress" with an open PR
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 410 Gone
      When the poller runs once
      Then the item's PR is closed
      And the item's PR has the comment "This PR's item was withdrawn from the backlog."

    @ac-1
    Scenario: The WIP slot an InProgress item held goes to the next claim once its issue answers 410 Gone
      Given the factory has 1 WIP slot
      And the factory holds item "131" in state "InProgress" with an open PR
      And the factory holds item "140" in state "Queued"
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 410 Gone
      When the poller runs once
      And a cell next asks for work
      Then the cell claims item "140"
      And the factory holds item "140" in state "InProgress"

    @ac-1
    Scenario: A later poll leaves an item withdrawn for a deleted issue where the first one put it
      Given the factory holds item "131" in state "InProgress" with an open PR
      And GitHub answers each of the next 2 board reads with every item except "131"
      And GitHub answers every read of issue "131" with 410 Gone
      When the poller runs 2 times
      Then the factory holds item "131" in state "Abandoned"
      And the item's history shows exactly one move to "Abandoned"
      And the poll reports no failed read of issue "131"

  Rule: An Eligible or NotReady item whose issue answers 410 Gone is withdrawn

    @ac-2
    Scenario Outline: A <state> item whose issue answers 410 Gone moves to Abandoned
      Given the factory holds item "131" in state "<state>"
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 410 Gone
      When the poller runs once
      Then the factory holds item "131" in state "Abandoned"
      And the item's history shows one move "withdrawn" from "<state>" to "Abandoned", made by the system
      And the readiness judge was not asked about item "131"

      Examples:
        | state    |
        | Eligible |
        | NotReady |

  Rule: An item whose issue answers 404 while its repo can be read is withdrawn

    @ac-3
    Scenario Outline: A <state> item whose issue answers 404, in a repo that reads, moves to Abandoned
      Given the factory holds item "131" in state "<state>"
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 404 Not Found
      And GitHub answers a read of repo "acme/widgets" with the repo
      When the poller runs once
      Then the factory holds item "131" in state "Abandoned"
      And the poll reports no failed read of issue "131"

      Examples:
        | state    |
        | Eligible |
        | NotReady |

    @ac-3
    Scenario: An InProgress item whose issue answers 404, in a repo that reads, moves to Abandoned and its PR closes
      Given the factory holds item "131" in state "InProgress" with an open PR
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 404 Not Found
      And GitHub answers a read of repo "acme/widgets" with the repo
      When the poller runs once
      Then the factory holds item "131" in state "Abandoned"
      And the item's PR is closed

    @ac-3
    Scenario: The poll reads the item's own repo before it withdraws an item whose issue answers 404
      Given the factory holds item "131" in state "Eligible"
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 404 Not Found
      And GitHub answers a read of repo "acme/widgets" with the repo
      When the poller runs once
      Then the poll read repo "acme/widgets"
      And the factory holds item "131" in state "Abandoned"

  Rule: An item whose issue and repo both answer 404 stays put, and the poll logs the failed read, as today

    @ac-4 @regression
    Scenario Outline: A <state> item whose issue and repo both answer 404 stays <state>
      Given the factory holds item "131" in state "<state>"
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 404 Not Found
      And GitHub answers a read of repo "acme/widgets" with 404 Not Found
      When the poller runs once
      Then the factory holds item "131" in state "<state>"
      And the item's history shows no move "withdrawn"
      And the poll reports that it couldn't read issue "131"

      Examples:
        | state    |
        | Eligible |
        | NotReady |

    @ac-4 @regression
    Scenario: An InProgress item whose issue and repo both answer 404 keeps its PR open and its WIP slot
      Given the factory has 1 WIP slot
      And the factory holds item "131" in state "InProgress" with an open PR
      And the factory holds item "140" in state "Queued"
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 404 Not Found
      And GitHub answers a read of repo "acme/widgets" with 404 Not Found
      When the poller runs once
      And a cell next asks for work
      Then the factory holds item "131" in state "InProgress"
      And the item's PR is still open
      And the poll reports that it couldn't read issue "131"
      And the cell claims no item

  Rule: An item whose issue read fails any other way stays put, and the poll logs the failed read, as today

    @ac-5 @regression
    Scenario Outline: An InProgress item whose issue read answers <failure> stays InProgress
      Given the factory holds item "131" in state "InProgress" with an open PR
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with <failure>
      When the poller runs once
      Then the factory holds item "131" in state "InProgress"
      And the item's PR is still open
      And the poll reports that it couldn't read issue "131"

      Examples:
        | failure                       |
        | 500 Internal Server Error     |
        | 502 Bad Gateway               |
        | 403 rate limit exceeded       |
        | 429 Too Many Requests         |

    @ac-5 @regression
    Scenario Outline: A <state> item whose issue read answers 503 Service Unavailable stays <state>
      Given the factory holds item "131" in state "<state>"
      And GitHub answers the next board read with every item except "131"
      And GitHub answers a read of issue "131" with 503 Service Unavailable
      When the poller runs once
      Then the factory holds item "131" in state "<state>"
      And the item's history shows no move "withdrawn"
      And the poll reports that it couldn't read issue "131"

      Examples:
        | state    |
        | Eligible |
        | NotReady |

    @ac-5 @regression
    Scenario: An item whose issue read times out stays put, and the next poll looks again
      Given the factory holds item "131" in state "InProgress" with an open PR
      And GitHub answers the next board read with every item except "131"
      And GitHub doesn't answer the next read of issue "131" before it times out
      When the poller runs once
      Then the factory holds item "131" in state "InProgress"
      And the item's PR is still open
      And the poll reports that it couldn't read issue "131"

  Rule: The spec's Backlog watcher row says a deleted issue counts as closed

    @ac-6
    Scenario: The Backlog watcher row in the spec's §4 says a deleted issue counts as closed
      When the owner reads the Backlog watcher row of the spec's §4
      Then the row says an issue that was deleted counts as closed

    @ac-6
    Scenario: The Backlog watcher row says when an issue that answers 404 counts as deleted
      When the owner reads the Backlog watcher row of the spec's §4
      Then the row says an issue read that answers 410 Gone means the issue was deleted
      And the row says an issue read that answers 404 means the issue was deleted only when its repo can be read
