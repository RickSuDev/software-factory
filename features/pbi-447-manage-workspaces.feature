@pbi-447 @db
Feature: The owner creates and manages Workspaces on the Configuration page
  A Workspace is a named group of repos the factory takes PBIs from, with one PBI source: a GitHub Project board, a
  label of its own, or every issue with the factory's opt-in label, "factory". Today the factory reads the one board
  that config/sources.yml names, and changing it needs a restart.
  With this item, the Configuration page has a "Workspaces" section and a "Global settings" section. The page is
  already in the header's menu, whose four links #722 fixed. An owner creates and changes Workspaces there, and the
  next poll uses the change with no restart. Operators and viewers see the same Workspaces with no way to change them.
  Two Workspaces can't share a name, since an item's page names its Workspace by it.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. GitHub and the cells
  are fakes, and no repo or board here is a real one. "olga" is an owner, "octo" an operator and "vera" a viewer.

  Background:
    Given a factory on a fake GitHub that holds no Workspace
    And "olga" the owner, "octo" the operator and "vera" the viewer can each sign in to it

  Rule: An owner creates a Workspace with a name and one PBI source

    @ac-1
    Scenario Outline: An owner creates a Workspace whose PBI source is <kind>
      When "olga" creates the Workspace "Widgets" with the PBI source <source>
      Then the Configuration page lists the Workspace "Widgets" with the PBI source "<shown>"
      And the Workspace "Widgets" is listed with no repo

      Examples:
        | kind           | source                                           | shown                                           |
        | a board        | board "https://github.com/orgs/acme/projects/7"  | Board: https://github.com/orgs/acme/projects/7  |
        | a user's board | board "https://github.com/users/olga/projects/3" | Board: https://github.com/users/olga/projects/3 |
        | a label        | label "widgets-team"                             | Label: widgets-team                             |
        | all labelled   | all labelled                                     | All labelled: factory                           |

    @ac-1
    Scenario Outline: A new Workspace with <problem> is turned down
      Given the Workspace "Gadgets" has the PBI source all labelled
      When "olga" creates the Workspace "<name>" with the PBI source <source>
      Then the Workspace change is turned down with the message "<message>"
      And the Configuration page lists only the Workspace "Gadgets"

      Examples:
        | problem                         | name    | source                                  | message                                                                                |
        | no name                         |         | all labelled                            | Give the Workspace a name.                                                             |
        | a name that is already taken    | Gadgets | label "gadgets"                         | A Workspace named "Gadgets" already exists.                                            |
        | no label for a label source     | Widgets | label ""                                | Give the label this Workspace takes PBIs by.                                           |
        | an address that isn't a board's | Widgets | board "https://github.com/acme/widgets" | Give the address of a GitHub Project, such as https://github.com/orgs/acme/projects/7. |

    @ac-1
    Scenario: A new Workspace whose name is only spaces is turned down
      Given the Workspace "Gadgets" has the PBI source all labelled
      When "olga" creates the Workspace "   " with the PBI source all labelled
      Then the Workspace change is turned down with the message "Give the Workspace a name."
      And the Configuration page lists only the Workspace "Gadgets"

  Rule: An owner renames a Workspace and changes its PBI source, and the next poll uses the change with no restart

    @ac-1
    Scenario: A renamed Workspace keeps its repos and its PBI source
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      When "olga" renames the Workspace "Widgets" to "Widget shop"
      Then the Configuration page lists the Workspace "Widget shop" with the PBI source "Label: widgets-team"
      And the Workspace "Widget shop" is listed with the repo "acme/widgets"
      And the Configuration page lists no Workspace "Widgets"

    @ac-1
    Scenario Outline: A rename to <problem> is turned down and the Workspace keeps its name
      Given the Workspace "Widgets" has the PBI source label "widgets-team"
      And the Workspace "Gadgets" has the PBI source all labelled
      When "olga" renames the Workspace "Widgets" to "<name>"
      Then the Workspace change is turned down with the message "<message>"
      And the Configuration page lists the Workspace "Widgets" with the PBI source "Label: widgets-team"

      Examples:
        | problem                  | name    | message                                     |
        | no name                  |         | Give the Workspace a name.                  |
        | another Workspace's name | Gadgets | A Workspace named "Gadgets" already exists. |

    @ac-1
    Scenario: A Workspace created while the factory runs takes PBIs at the next poll
      Given the factory's worker is running and has polled once
      And issue "acme/widgets#12" is open with the label "widgets-team"
      When "olga" creates the Workspace "Widgets" with the PBI source label "widgets-team"
      And "olga" adds the repo "acme/widgets" to the Workspace "Widgets"
      And the same worker polls again, with no restart
      Then the factory holds an item for issue "acme/widgets#12"

    @ac-1
    Scenario: A changed PBI source decides what the next poll takes
      Given the Workspace "Widgets" has the PBI source label "old-label" and the repo "acme/widgets"
      And the factory's worker is running and has polled once
      And issue "acme/widgets#12" is open with the label "old-label"
      And issue "acme/widgets#13" is open with the label "new-label"
      When "olga" changes the PBI source of the Workspace "Widgets" to label "new-label"
      And the same worker polls again, with no restart
      Then the Configuration page lists the Workspace "Widgets" with the PBI source "Label: new-label"
      And the factory holds an item for issue "acme/widgets#13"
      And the factory holds no item for issue "acme/widgets#12"

    @ac-1
    Scenario: A PBI source that isn't valid is turned down and the Workspace keeps the one it has
      Given the Workspace "Widgets" has the PBI source label "widgets-team"
      When "olga" changes the PBI source of the Workspace "Widgets" to board "https://github.com/acme/widgets"
      Then the Workspace change is turned down with the message "Give the address of a GitHub Project, such as https://github.com/orgs/acme/projects/7."
      And the Configuration page lists the Workspace "Widgets" with the PBI source "Label: widgets-team"

  Rule: Operators and viewers see Workspaces but can't change them

    @ac-1
    Scenario Outline: <person> sees each Workspace with its source and repos, and no way to change it
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      When "<person>" opens the Configuration page to see the Workspaces
      Then "<person>" sees the Workspace "Widgets" with the PBI source "Label: widgets-team" and the repo "acme/widgets"
      And "<person>" sees no field, form or button that creates or changes a Workspace

      Examples:
        | person |
        | octo   |
        | vera   |

    @ac-1
    Scenario Outline: <person> is refused when they send a request to <change>
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      When "<person>" sends the factory a request to <change>, without using the page
      Then the Workspace request is refused with status 403 and the message "Only an owner can change Workspaces."
      And the Configuration page lists only the Workspace "Widgets"
      And the Workspace "Widgets" is listed with the PBI source "Label: widgets-team" and only the repo "acme/widgets"

      Examples:
        | person | change                                                      |
        | octo   | create the Workspace "Gadgets"                              |
        | octo   | rename the Workspace "Widgets" to "Gadgets"                 |
        | octo   | change the PBI source of the Workspace "Widgets"            |
        | octo   | add the repo "acme/gadgets" to the Workspace "Widgets"      |
        | octo   | remove the repo "acme/widgets" from the Workspace "Widgets" |
        | vera   | create the Workspace "Gadgets"                              |
        | vera   | rename the Workspace "Widgets" to "Gadgets"                 |
        | vera   | change the PBI source of the Workspace "Widgets"            |
        | vera   | add the repo "acme/gadgets" to the Workspace "Widgets"      |
        | vera   | remove the repo "acme/widgets" from the Workspace "Widgets" |

  Rule: An owner adds repos to a Workspace by their owner/name and removes them

    @ac-2
    Scenario: An owner adds two repos to a Workspace
      Given the Workspace "Widgets" has the PBI source all labelled
      When "olga" adds the repo "acme/widgets" to the Workspace "Widgets"
      And "olga" adds the repo "globex/gears" to the Workspace "Widgets"
      Then the Workspace "Widgets" is listed with exactly the repos "acme/widgets" and "globex/gears"

    @ac-2
    Scenario: The same repo is in two Workspaces, and removing it from one leaves it in the other
      Given the Workspace "Widgets" has the PBI source label "widgets-team" and the repo "acme/widgets"
      And the Workspace "Gadgets" has the PBI source label "gadgets-team"
      When "olga" adds the repo "acme/widgets" to the Workspace "Gadgets"
      Then the Workspace "Widgets" is listed with the repo "acme/widgets"
      And the Workspace "Gadgets" is listed with the repo "acme/widgets"
      When "olga" removes the repo "acme/widgets" from the Workspace "Widgets"
      Then the Workspace "Widgets" is listed with no repo
      And the Workspace "Gadgets" is listed with the repo "acme/widgets"

    @ac-2
    Scenario Outline: Adding a repo the Workspace already has, written as <written>, is turned down
      Given the Workspace "Widgets" has the PBI source all labelled and the repo "acme/widgets"
      When "olga" adds the repo "<written>" to the Workspace "Widgets"
      Then the Workspace change is turned down with the message "acme/widgets is already in this Workspace."
      And the Workspace "Widgets" is listed with exactly the repo "acme/widgets"

      Examples:
        | written      |
        | acme/widgets |
        | Acme/Widgets |

    @ac-2
    Scenario Outline: A repo that is <problem> is turned down
      Given the Workspace "Widgets" has the PBI source all labelled
      When "olga" adds the repo "<written>" to the Workspace "Widgets"
      Then the Workspace change is turned down with the message "Give the repo as owner/name, such as acme/widgets."
      And the Workspace "Widgets" is listed with no repo

      Examples:
        | problem               | written                         |
        | left empty            |                                 |
        | a name with no owner  | widgets                         |
        | an owner with no name | acme/                           |
        | a path inside a repo  | acme/widgets/issues             |
        | a full address        | https://github.com/acme/widgets |

    @ac-2
    Scenario: A PBI from a repo the factory has never held is queued once the repo is added
      Given the factory has never held the repo "globex/gears"
      And the repo "globex/gears" has its .factory files, and the readiness judge passes every line
      And issue "globex/gears#5" is open with the label "factory"
      And the Workspace "Gears" has the PBI source all labelled
      When "olga" adds the repo "globex/gears" to the Workspace "Gears"
      And the factory polls for the Workspaces' PBIs
      Then the item for issue "globex/gears#5" is in state "Queued"

  Rule: Removing a repo stops the Workspace taking new PBIs from it, and withdraws nothing it already claimed

    @ac-2
    Scenario: After a repo is removed, the Workspace takes new PBIs only from the repos it still has
      Given the Workspace "Widgets" has the PBI source all labelled and the repos "acme/widgets" and "acme/gadgets"
      When "olga" removes the repo "acme/widgets" from the Workspace "Widgets"
      And issue "acme/widgets#12" is opened with the label "factory"
      And issue "acme/gadgets#13" is opened with the label "factory"
      And the factory polls for the Workspaces' PBIs
      Then the factory holds an item for issue "acme/gadgets#13"
      And the factory holds no item for issue "acme/widgets#12"

    @ac-2
    Scenario: An item the Workspace claimed before its repo was removed isn't withdrawn
      Given the Workspace "Widgets" has the PBI source all labelled and the repo "acme/widgets"
      And the Workspace "Widgets" has claimed issue "acme/widgets#12", and its PR is open
      When "olga" removes the repo "acme/widgets" from the Workspace "Widgets"
      And the factory polls for the Workspaces' PBIs 2 times
      Then the item page of issue "acme/widgets#12" names "Widgets" as its Workspace
      And the item for issue "acme/widgets#12" isn't in state "Abandoned"
      And the PR of issue "acme/widgets#12" is still open

  Rule: The Configuration page has a Global settings section, which holds no setting yet

    @ac-7
    Scenario Outline: <person> sees that Global settings holds no setting yet
      When "<person>" opens the Configuration page to see the Global settings
      Then the "Global settings" section says "There are no global settings yet."
      And the "Global settings" section has no field, form or button

      Examples:
        | person |
        | olga   |
        | octo   |
        | vera   |
