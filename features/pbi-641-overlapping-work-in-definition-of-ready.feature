@pbi-641 @db
Feature: The Definition of Ready asks each item for its overlapping work, so Readiness catches a duplicate before it's built
  Item #559 made a change that #616 had already made on main. Nothing compared the two, so the overlap first showed up
  as a merge conflict, after a whole build had been spent on it.
  With this item, this repo's Definition of Ready, ".factory/dor.md", has one more line. It asks every item for an
  "## Overlapping work" section that lists the open and recently merged items that change the same files or behaviour,
  and says how this item differs from each. When there are none, the section says "None found" and names the search used.
  Only that file changes. The readiness check works as it did: it gives the judge every line of the file and the item's
  text, and records the judge's answer on each line.

  The scenarios read this repo's own ".factory/dor.md", and the item is in a repo that uses it. The readiness check is
  the real one. The board, GitHub and the readiness judge are fakes, and the judge answers as the scenario says, so no
  scenario needs a model or the network. What a scenario has the judge say about a line counts only when the Definition
  of Ready has that line, and the judge passes every other line. "The overlapping-work line" is the line that asks for
  the "## Overlapping work" section. Every scenario needs Postgres, which each test starts for itself.

  Rule: The Definition of Ready asks for the overlapping work right after it asks that the item fits one Sprint

    @ac-1
    Scenario: The overlapping-work line comes right after the one-Sprint line, word for word
      When the factory's own Definition of Ready is read from ".factory/dor.md"
      Then the line right after "- [ ] The item fits one Sprint." reads:
        """
        - [ ] The item has a `## Overlapping work` section that lists every open item, and every item merged into `main` in the last 30 days, that changes the same files or behaviour, and says for each how this item differs from it; if there are none, the section says `None found` and names the search used.
        """

  Rule: An item that doesn't say what work it overlaps with isn't ready

    @ac-2
    Scenario: An item with no overlapping-work section is not ready
      Given item "641" is checked against this repo's Definition of Ready and has no "## Overlapping work" section
      And the readiness judge will fail the overlapping-work line because "The item has no Overlapping work section."
      When the readiness check runs on item "641"
      Then item "641" ends the readiness check in state "NotReady"
      And the overlapping-work line is the only line item "641" failed
      And the readiness comment on item "641" quotes the overlapping-work line with the reason "The item has no Overlapping work section."

    @ac-5
    Scenario Outline: An item whose overlapping-work section <problem> is not ready
      Given item "641" is checked against this repo's Definition of Ready and its "## Overlapping work" section reads "<section>"
      And the readiness judge will fail the overlapping-work line because "<reason>"
      When the readiness check runs on item "641"
      Then item "641" ends the readiness check in state "NotReady"
      And the overlapping-work line is the only line item "641" failed
      And the readiness comment on item "641" quotes the overlapping-work line with the reason "<reason>"

      Examples:
        | problem                             | section     | reason                                           |
        | is empty                            |             | The Overlapping work section is empty.           |
        | says None found but names no search | None found. | The section says None found but names no search. |

  Rule: An item that says what it overlaps with, or how it looked and found nothing, meets the line

    @ac-3
    Scenario: An item that lists #616 and says how it differs meets the overlapping-work line
      Given item "641" is checked against this repo's Definition of Ready and its "## Overlapping work" section reads "#616 sets BDD_WORKERS=2 in the cell image. This item changes only how CI splits the suite."
      And the readiness judge will pass the overlapping-work line because "It lists #616 and says how the item differs."
      When the readiness check runs on item "641"
      Then the readiness judge was given the overlapping-work line and the item's "## Overlapping work" section
      And the readiness record of item "641" holds the overlapping-work line as "passed" with the reason "It lists #616 and says how the item differs."
      And item "641" failed no line of the Definition of Ready

    @ac-4
    Scenario: An item that found no overlap and names its search meets the overlapping-work line
      Given item "641" is checked against this repo's Definition of Ready and its "## Overlapping work" section reads "None found. Searched open issues, and issues merged in the last 30 days, for BDD_WORKERS."
      And the readiness judge will pass the overlapping-work line because "It says None found and names the search."
      When the readiness check runs on item "641"
      Then the readiness judge was given the overlapping-work line and the item's "## Overlapping work" section
      And the readiness record of item "641" holds the overlapping-work line as "passed" with the reason "It says None found and names the search."
      And item "641" failed no line of the Definition of Ready
