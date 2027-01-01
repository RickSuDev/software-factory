@pbi-722
Feature: The header menu links to Activity, Phase 0 Report and Configuration next to Floor, on every page
  Today the header's menu holds only Floor. The links to Activity, the Phase 0 report and Configuration stand at the
  end of Floor's waiting line, so from any other page the owner has to go back to Floor first. With this item the
  header's menu holds all four links on every page, and Floor's waiting line holds none.
  The item calls Floor's waiting line "N of M waiting.", its wording before #711. Since #711 the line reads
  "N waiting. X of M open factory PRs.", and a signed-off scenario of #279 holds it to that. This item keeps those
  words and takes only the links away.
  The scenarios use made-up factory data, with no browser and no real sign-in.

  Background:
    Given the owner is signed in to a dashboard that has an item with a finished stage attempt

  Rule: Every page's header menu shows the same four links, in the same order

    @ac-1
    Scenario Outline: The header menu on <page> shows all four links
      When the owner goes to <page>
      Then the header menu shows exactly these links, next to each other and in this order:
        | Floor          |
        | Activity       |
        | Phase 0 Report |
        | Configuration  |

      Examples:
        | page                         |
        | Floor                        |
        | Run detail                   |
        | a stage attempt's transcript |
        | Activity                     |
        | the Phase 0 report           |
        | Configuration                |
        | an address that has no page  |

  Rule: The menu opens each page straight from Run detail

    @ac-2
    Scenario Outline: Clicking "<link>" in the menu on Run detail opens that page
      Given the owner is on Run detail
      When the owner clicks "<link>" in the header menu
      Then the page that opens is <page>

      Examples:
        | link           | page               |
        | Activity       | Activity           |
        | Phase 0 Report | the Phase 0 report |
        | Configuration  | Configuration      |

  Rule: Floor's waiting line gives its counts and holds no link

    @ac-3
    Scenario Outline: With <waiting> items waiting and <open> open factory PRs, Floor's waiting line ends after its counts
      Given <waiting> items wait on a person, and <open> factory PRs are open against a review capacity of <capacity>
      When the owner goes to Floor
      Then Floor's waiting line reads exactly "<line>"
      And Floor's waiting line holds no link

      Examples:
        | waiting | open | capacity | line                                |
        | 3       | 2    | 5        | 3 waiting. 2 of 5 open factory PRs. |
        | 0       | 0    | 5        | 0 waiting. 0 of 5 open factory PRs. |

  Rule: Floor in the menu opens Floor from every page, as today

    @ac-4 @regression
    Scenario Outline: Clicking "Floor" in the menu on <page> opens Floor
      Given the owner is on <page>
      When the owner clicks "Floor" in the header menu
      Then the page that opens is Floor

      Examples:
        | page                         |
        | Floor                        |
        | Run detail                   |
        | a stage attempt's transcript |
        | Activity                     |
        | the Phase 0 report           |
        | Configuration                |
        | an address that has no page  |
