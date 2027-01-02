@pbi-447 @db
Feature: Each Workspace takes PBIs from its own source, and an issue two Workspaces match belongs to the first to claim it
  A Workspace takes an issue when its PBI source matches it and the issue's repo is in the Workspace:
  - Board: the open issues on one GitHub Project board. As today, an issue on a board also needs the factory's opt-in
    label, "factory", since spec §5 withdraws an item without it and this item changes no rule there.
  - Label: the open issues with the Workspace's own label. That label is the opt-in, so they need no "factory" label.
  - All labelled: the open issues with the label "factory".
  An issue taken by label needs to be on no board. "Takes" means the factory holds an item for the issue after its next
  poll. "Claims" means the scheduler starts a cell for it. From its first claim until the issue closes, the item belongs
  to the Workspace that claimed it, and every other Workspace leaves it alone.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. GitHub and the cells
  are fakes, every repo has its .factory files and every issue passes the readiness check. The factory has a free WIP
  slot for each item. "acme/widgets#12" is issue 12 of the repo "acme/widgets".

  Background:
    Given a factory on a fake GitHub that holds no Workspace
    And the readiness judge passes every issue of the repos "acme/widgets", "acme/gadgets" and "acme/other"

  Rule: A Workspace with a board takes each issue on that board whose repo is in the Workspace

    @ac-3
    Scenario: Issues on the board are taken from the Workspace's repos and from no other repo
      Given the Workspace "Widgets" has the PBI source board "https://github.com/orgs/acme/projects/7" and the repos "acme/widgets" and "acme/gadgets"
      And these open issues carry the label "factory" and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/widgets#12 |
        | acme/gadgets#13 |
        | acme/other#14   |
      When the factory polls for the Workspaces' PBIs
      Then the factory holds items for exactly these issues:
        | acme/widgets#12 |
        | acme/gadgets#13 |

    @ac-3
    Scenario: An issue in the Workspace's repo that is on another board, or on none, isn't taken
      Given the Workspace "Widgets" has the PBI source board "https://github.com/orgs/acme/projects/7" and the repo "acme/widgets"
      And these open issues carry the label "factory" and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/widgets#12 |
      And these open issues carry the label "factory" and are on the board "https://github.com/orgs/acme/projects/8":
        | acme/widgets#15 |
      And these open issues carry the label "factory" and are on no board:
        | acme/widgets#16 |
      When the factory polls for the Workspaces' PBIs
      Then the factory holds items for exactly these issues:
        | acme/widgets#12 |

    @ac-3
    Scenario: An issue on the board that is closed, or has no opt-in label, isn't taken
      Given the Workspace "Widgets" has the PBI source board "https://github.com/orgs/acme/projects/7" and the repo "acme/widgets"
      And these open issues carry the label "factory" and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/widgets#12 |
      And these closed issues carry the label "factory" and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/widgets#17 |
      And these open issues carry no label and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/widgets#18 |
      When the factory polls for the Workspaces' PBIs
      Then the factory holds items for exactly these issues:
        | acme/widgets#12 |

    @ac-3
    Scenario: Two Workspaces can share a board, each taking the issues of its own repos
      Given the Workspace "Widgets" has the PBI source board "https://github.com/orgs/acme/projects/7" and the repo "acme/widgets"
      And the Workspace "Gadgets" has the PBI source board "https://github.com/orgs/acme/projects/7" and the repo "acme/gadgets"
      And these open issues carry the label "factory" and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/widgets#12 |
        | acme/gadgets#13 |
      When the factory polls for the Workspaces' PBIs
      And the scheduler claims every queued item
      Then the item page of issue "acme/widgets#12" names "Widgets" as its Workspace
      And the item page of issue "acme/gadgets#13" names "Gadgets" as its Workspace

  Rule: A Workspace with a label takes each open issue with that label in any of its repos

    @ac-4
    Scenario: Open issues with the Workspace's label are taken from each of its repos, with no opt-in label and no board
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repos "acme/widgets" and "acme/gadgets"
      And these open issues carry the label "widgets-team" and are on no board:
        | acme/widgets#12 |
        | acme/gadgets#13 |
        | acme/other#14   |
      And these open issues carry the label "factory" and are on no board:
        | acme/widgets#15 |
      And these closed issues carry the label "widgets-team" and are on no board:
        | acme/widgets#16 |
      When the factory polls for the Workspaces' PBIs
      Then the factory holds items for exactly these issues:
        | acme/widgets#12 |
        | acme/gadgets#13 |

    @ac-4
    Scenario: A pull request with the Workspace's label isn't taken
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And these open issues carry the label "widgets-team" and are on no board:
        | acme/widgets#12 |
      And pull request "acme/widgets#19" is open with the label "widgets-team"
      When the factory polls for the Workspaces' PBIs
      Then the factory holds items for exactly these issues:
        | acme/widgets#12 |

    @ac-4
    Scenario: Every labelled issue of a repo is taken when GitHub lists them on more than one page
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the repo "acme/widgets" has 130 open issues with the label "widgets-team", which GitHub lists 100 to a page
      When the factory polls for the Workspaces' PBIs
      Then the factory holds 130 items for issues of the repo "acme/widgets"

    @ac-4
    Scenario: A claimed issue that carries only the Workspace's label stays in the factory on later polls
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And these open issues carry the label "widgets-team" and are on no board:
        | acme/widgets#12 |
      When the factory polls for the Workspaces' PBIs
      And the scheduler claims every queued item
      And the factory polls for the Workspaces' PBIs 3 times
      Then the item for issue "acme/widgets#12" is in state "InProgress"
      And the factory has asked no question on issue "acme/widgets#12"

    @ac-4
    Scenario: Taking the Workspace's label off a claimed issue withdraws it, as taking off the opt-in label does
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12", and its PR is open
      When a person takes the label "widgets-team" off issue "acme/widgets#12"
      And the factory polls for the Workspaces' PBIs
      Then the item for issue "acme/widgets#12" is in state "Abandoned"

  Rule: A Workspace on "all labelled" takes each open issue with the factory's opt-in label in any of its repos

    @ac-5
    Scenario: Open issues with the opt-in label are taken from each of the Workspace's repos, on a board or not
      Given the Workspace "Everything" has the PBI source all labelled and the repos "acme/widgets" and "acme/gadgets"
      And these open issues carry the label "factory" and are on no board:
        | acme/widgets#12 |
        | acme/other#14   |
      And these open issues carry the label "factory" and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/gadgets#13 |
      And these open issues carry the label "widgets-team" and are on no board:
        | acme/widgets#15 |
      And these closed issues carry the label "factory" and are on no board:
        | acme/widgets#16 |
      When the factory polls for the Workspaces' PBIs
      Then the factory holds items for exactly these issues:
        | acme/widgets#12 |
        | acme/gadgets#13 |

    @ac-3 @ac-4 @ac-5
    Scenario Outline: Issues with the same number in two repos are two items when the source is <source>
      Given the Workspace "Widgets" has the PBI source <source> and the repos "acme/widgets" and "acme/gadgets"
      And these open issues carry the label "<label>" and are on the board "https://github.com/orgs/acme/projects/7":
        | acme/widgets#12 |
        | acme/gadgets#12 |
      When the factory polls for the Workspaces' PBIs
      Then the factory holds items for exactly these issues:
        | acme/widgets#12 |
        | acme/gadgets#12 |

      Examples:
        | source                                          | label        |
        | board "https://github.com/orgs/acme/projects/7" | factory      |
        | label "widgets-team"                            | widgets-team |
        | all labelled                                    | factory      |

  Rule: An issue two Workspaces match belongs to the first to claim it, and its item page names that Workspace

    @ac-6
    Scenario: An issue two Workspaces match becomes one item, which one of them owns once it's claimed
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Everything" has the PBI source all labelled and the repo "acme/widgets"
      And issue "acme/widgets#12" is open with the labels "widgets-team" and "factory"
      When the factory polls for the Workspaces' PBIs
      Then the factory holds 1 item for issue "acme/widgets#12"
      And the item page of issue "acme/widgets#12" names no owning Workspace
      When the scheduler claims every queued item
      Then the scheduler has started 1 cell for issue "acme/widgets#12"
      And the item page of issue "acme/widgets#12" names exactly one of "Widgets" and "Everything" as its Workspace

    @ac-6
    Scenario: A Workspace that matches an issue another has claimed takes no action on it
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12"
      And issue "acme/widgets#12" also carries the label "factory" and has the status "Backlog" on the board "https://github.com/orgs/acme/projects/7"
      When "olga" the owner creates the Workspace "Board team" with the PBI source board "https://github.com/orgs/acme/projects/7" and the repo "acme/widgets"
      And the factory polls for the Workspaces' PBIs 2 times
      And the scheduler claims every queued item
      Then the item page of issue "acme/widgets#12" names "Widgets" as its Workspace
      And the factory holds 1 item for issue "acme/widgets#12"
      And the scheduler has started 1 cell for issue "acme/widgets#12"
      And issue "acme/widgets#12" still has the status "Backlog" on the board "https://github.com/orgs/acme/projects/7"

    @ac-6
    Scenario: An issue that stops matching the other Workspace stays with its owner
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12"
      And the Workspace "Everything" has the PBI source all labelled and the repo "acme/widgets"
      And issue "acme/widgets#12" also carries the label "factory"
      When a person takes the label "factory" off issue "acme/widgets#12"
      And the factory polls for the Workspaces' PBIs 2 times
      Then the item page of issue "acme/widgets#12" names "Widgets" as its Workspace
      And the item for issue "acme/widgets#12" is in state "InProgress"

    @ac-6
    Scenario: An item that goes back to the queue is claimed again for the Workspace that owns it
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12"
      And the Workspace "Everything" has the PBI source all labelled and the repo "acme/widgets"
      And issue "acme/widgets#12" also carries the label "factory"
      When the cell of issue "acme/widgets#12" ends its claim and the item goes back to "Queued"
      And the factory polls for the Workspaces' PBIs
      Then the item page of issue "acme/widgets#12" names "Widgets" as its Workspace
      When the scheduler claims every queued item
      Then the scheduler has started 2 cells for issue "acme/widgets#12"
      And the item page of issue "acme/widgets#12" names "Widgets" as its Workspace

    @ac-6
    Scenario: A Workspace whose PBI source changes still owns the issue it claimed
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12"
      When "olga" the owner changes the PBI source of the Workspace "Widgets" to label "new-label"
      And the factory polls for the Workspaces' PBIs 2 times
      Then the item page of issue "acme/widgets#12" names "Widgets" as its Workspace
      And the item for issue "acme/widgets#12" is in state "InProgress"

    @ac-6
    Scenario: The item page names the owning Workspace by its new name after a rename
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12"
      When "olga" the owner renames the Workspace "Widgets" to "Widget shop"
      Then the item page of issue "acme/widgets#12" names "Widget shop" as its Workspace

    @ac-6
    Scenario: Once the issue closes its owner lets it go, so another Workspace can claim it after it's reopened and re-queued
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12"
      And the Workspace "Everything" has the PBI source all labelled and the repo "acme/widgets"
      When a person closes issue "acme/widgets#12"
      And the factory polls for the Workspaces' PBIs
      Then the item for issue "acme/widgets#12" is in state "Abandoned"
      When a person reopens issue "acme/widgets#12" with only the label "factory"
      And the factory polls for the Workspaces' PBIs
      And "octo" the operator re-queues the item for issue "acme/widgets#12"
      And the scheduler claims every queued item
      Then the item page of issue "acme/widgets#12" names "Everything" as its Workspace

    @ac-6
    Scenario: An issue already in the factory from the board in its sources file gets no second item from a Workspace
      Given the factory's sources file names the board "https://github.com/orgs/acme/projects/7" for the repo "acme/widgets"
      And the factory has claimed issue "acme/widgets#12" from that board, outside any Workspace
      And these open issues carry the label "factory" and are on no board:
        | acme/widgets#13 |
      When "olga" the owner creates the Workspace "Everything" with the PBI source all labelled and the repo "acme/widgets"
      And the factory polls for the Workspaces' PBIs 2 times
      Then the factory holds 1 item for issue "acme/widgets#13"
      And the factory holds 1 item for issue "acme/widgets#12"
      And the scheduler has started 1 cell for issue "acme/widgets#12"
