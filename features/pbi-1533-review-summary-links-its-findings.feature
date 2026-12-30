@pbi-1533
Feature: The factory's PR review opens with its result and lists what it found, each finding linked to its comment
  Today a factory review's summary is one line of counts, so a person opens each comment to learn what it is about.
  With this item, the summary says "Changes requested" or "Approved" first. It then lists each finding with its
  severity's icon, its kind and its title, linked to the finding's comment. An approval lists what the reviewer checked.
  The engine scenarios run against a fake control plane, a fake agent and a fake repo host, so cells run them all.
  A "round" is one review by the PR reviewer. A review's "body" is the review's own text on the PR, apart from its line
  comments. A finding is "in the layout" when its text opens as the PR review's prompt asks: an H3 heading with the
  severity's icon, the kind and a short title. Bodies are read as Markdown, as GitHub shows them.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise
    And the PR's diff at every head covers lines 1 to 50 of "src/totals.ts" and lines 1 to 30 of "src/totals.test.ts", unless a scenario says otherwise

  Rule: The PR review's prompt asks for each finding under headings, with an icon for its severity

    @ac-1
    Scenario: A finding opens with a heading that holds its icon, its kind and its title
      When a cell loads the PR review's prompt
      Then the prompt asks for each finding's text to open with an H3 heading that holds the severity's icon, the kind and a short title, in that order

    @ac-1
    Scenario Outline: The <part> stands under a heading of its own
      When a cell loads the PR review's prompt
      Then the prompt asks for the <part> under an H3 heading of its own

      Examples:
        | part       |
        | repro      |
        | suggestion |

    @ac-1
    Scenario: The prompt gives the reviewer each severity's icon to copy
      When a cell loads the PR review's prompt
      Then the prompt gives the icon's Markdown for each of these severities, and no two icons are the same:
        | severity |
        | High     |
        | Medium   |
        | Low      |

  Rule: A review with findings opens with "Changes requested" and links each finding to its comment, the most severe first

    @ac-2
    Scenario: One High and two Low findings are listed with the High one first
      Given the PR reviewer reports these findings in the layout on its first review:
        | severity | kind          | title                          | path               | line |
        | Low      | Standards     | The variable's name is vague   | src/totals.ts      | 40   |
        | High     | Correctness   | The total leaves out the VAT   | src/totals.ts      | 12   |
        | Low      | Test coverage | No test covers a total of zero | src/totals.test.ts | 20   |
      And the PR addresser fixes all three with a new commit
      And the PR reviewer finds all three fixed on its second review, with no new finding
      When the cell runs
      Then the first review's body opens with a line that holds these, in this order:
        | part                                                      |
        | "Changes requested"                                       |
        | the reviewed commit's short SHA, as a link to that commit |
        | "round 1"                                                 |
        | "3 new findings, 0 earlier threads still open"            |
      And after that line the first review's body has exactly 3 bullets
      And the first of those bullets is for "The total leaves out the VAT"
      And each of those bullets holds its own finding's severity icon, then its kind in bold, then its title
      And the title in each of those bullets is a link to that finding's own comment on the PR

    @ac-2
    Scenario: Two findings on the same line each link to their own comment
      Given the PR reviewer reports these findings in the layout on its first review:
        | severity | kind        | title                        | path          | line |
        | High     | Correctness | The total leaves out the VAT | src/totals.ts | 12   |
        | Low      | Standards   | The variable's name is vague | src/totals.ts | 12   |
      And the PR addresser fixes both with a new commit
      And the PR reviewer finds both fixed on its second review, with no new finding
      When the cell runs
      Then the first review's body has a bullet whose title "The total leaves out the VAT" links to that finding's own comment on the PR
      And the first review's body has a bullet whose title "The variable's name is vague" links to that finding's own comment on the PR
      And those two links differ

    @ac-2
    Scenario: A title that holds brackets and code is still one whole link
      Given the PR reviewer reports these findings in the layout on its first review:
        | severity | kind        | title                                    | path          | line |
        | High     | Correctness | `totals[0]` is read from an empty [list] | src/totals.ts | 12   |
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then the first review's body has exactly 1 bullet
      And that bullet's link shows the whole title and leads to that finding's own comment on the PR

  Rule: A thread the reviewer still holds is listed after the new findings, linked to its comment

    @ac-3
    Scenario: The next review lists a held thread after its new finding, even when the held one is more severe
      Given the PR reviewer reports these findings in the layout on its first review:
        | severity | kind        | title                        | path          | line |
        | High     | Correctness | The total leaves out the VAT | src/totals.ts | 12   |
      And the PR addresser changes other code with a new commit
      And the PR reviewer holds that thread on its second review, and reports these findings in the layout:
        | severity | kind          | title                          | path               | line |
        | Low      | Test coverage | No test covers a total of zero | src/totals.test.ts | 20   |
      And the PR addresser fixes both with a new commit
      And the PR reviewer finds both fixed on its third review, with no new finding
      When the cell runs
      Then the second review's body opens with "Changes requested" and says "1 new finding, 1 earlier thread still open"
      And the second review's body lists "No test covers a total of zero" and then "The total leaves out the VAT"
      And "The total leaves out the VAT" in the second review's body links to the comment the first review opened

    @ac-3
    Scenario: A review with no new finding still lists the thread it holds, and not the one it found fixed
      Given the PR reviewer reports these findings in the layout on its first review:
        | severity | kind        | title                        | path          | line |
        | High     | Correctness | The total leaves out the VAT | src/totals.ts | 12   |
        | Low      | Standards   | The variable's name is vague | src/totals.ts | 40   |
      And the PR addresser fixes only "The variable's name is vague" with a new commit
      And the PR reviewer finds "The variable's name is vague" fixed on its second review and holds the other, with no new finding
      And the PR addresser fixes "The total leaves out the VAT" with a new commit
      And the PR reviewer finds that thread fixed on its third review, with no new finding
      When the cell runs
      Then the second review's body opens with "Changes requested" and says "0 new findings, 1 earlier thread still open"
      And the second review's body has exactly 1 bullet
      And "The total leaves out the VAT" in the second review's body links to the comment the first review opened

  Rule: A finding that isn't in the layout is posted as written, and its bullet names its place

    @ac-4
    Scenario Outline: A finding that opens with <opening> is posted word for word
      Given the PR reviewer reports a finding on line 12 of "src/totals.ts" on its first review, whose first line is "<first line>" and whose next paragraph is "A customer sees 10.00."
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then the first review's only line comment is on line 12 of "src/totals.ts" and holds that finding word for word
      And the first review's body has exactly 1 bullet
      And that bullet names "src/totals.ts:12" as a link to that finding's own comment on the PR
      And the factory asked the PR reviewer for no restate

      Examples:
        | opening                        | first line                                            |
        | a plain sentence               | This misses the VAT.                                  |
        | the earlier layout's bold line | **High · Correctness · The total leaves out the VAT** |
        | a heading with no icon         | ### The total leaves out the VAT                      |

  Rule: A finding outside the PR's diff has its whole text in the body, once, with no link

    @ac-5
    Scenario: A finding outside the diff is whole under its own bullet, beside a linked one
      Given the PR reviewer reports these findings in the layout on its first review, each with a problem, a repro and a suggestion:
        | severity | kind        | title                        | path          | line |
        | High     | Correctness | The total leaves out the VAT | src/totals.ts | 12   |
        | Medium   | Reliability | The export never gives up    | src/totals.ts | 90   |
      And the PR addresser fixes both with a new commit
      And the PR reviewer finds both fixed on its second review, with no new finding
      When the cell runs
      Then the first review's body has exactly 2 top-level bullets
      And the bullet for "The export never gives up" holds that finding's whole text, every paragraph in order
      And "The export never gives up" appears exactly once in the first review's body
      And the bullet for "The export never gives up" holds no link
      And the title "The total leaves out the VAT" in the first review's body links to that finding's own comment on the PR

    @ac-5
    Scenario: A review whose only finding is outside the diff
      Given the PR reviewer reports these findings in the layout on its first review, each with a problem, a repro and a suggestion:
        | severity | kind      | title                         | path      | line |
        | Low      | Standards | The README names the old flag | README.md | 3    |
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that finding fixed on its second review, with no new finding
      When the cell runs
      Then the first review's body opens with "Changes requested" and says "1 new finding, 0 earlier threads still open"
      And the first review's body has exactly 1 top-level bullet
      And the bullet for "The README names the old flag" holds that finding's whole text, every paragraph in order
      And "The README names the old flag" appears exactly once in the first review's body
      And the bullet for "The README names the old flag" holds no link

  Rule: A review that leaves nothing open opens with "Approved" and lists what the reviewer checked

    @ac-6
    Scenario: An approval lists the three things the reviewer checked
      Given the PR reviewer approves on its first review and names these things it checked:
        | checked                                       |
        | Every total includes VAT, in src/totals.ts:12 |
        | A total of zero reads 0.00, by its test       |
        | The PR's description matches the diff         |
      When the cell runs
      Then the first review's body opens with a line that holds these, in this order:
        | part                                                      |
        | "Approved"                                                |
        | the reviewed commit's short SHA, as a link to that commit |
        | "round 1"                                                 |
        | "0 new findings, 0 earlier threads still open"            |
      And after that line the first review's body has exactly 3 bullets, one for each thing the reviewer checked, in its order
      And the item moves to InReview

    @ac-7
    Scenario: An approval that names nothing it checked is still an approval
      Given the PR reviewer approves on its first review and names nothing it checked
      When the cell runs
      Then the factory asked the PR reviewer for no restate
      And the first review's body is one line that opens with "Approved" and says "round 1" and "0 new findings, 0 earlier threads still open"
      And the item moves to InReview

  Rule: When GitHub refuses the edit that adds the links, the review stands without them and the stage goes on

    @ac-8
    Scenario Outline: GitHub refuses the edit with a <status>
      Given GitHub refuses every edit of a posted review with a <status>
      And the PR reviewer reports these findings in the layout on its first review:
        | severity | kind        | title                        | path          | line |
        | High     | Correctness | The total leaves out the VAT | src/totals.ts | 12   |
        | Low      | Standards   | The variable's name is vague | src/totals.ts | 40   |
      And the PR addresser fixes both with a new commit
      And the PR reviewer finds both fixed on its second review, with no new finding
      When the cell runs
      Then the factory tried to edit the first review to add its links
      And the first review's body on the PR lists "The total leaves out the VAT" and then "The variable's name is vague", neither with a link
      And each of those findings has its own line comment on the PR, holding its whole text
      And the factory posted one review per round on the PR
      And the PR addresser was handed both findings
      And the item moves to InReview

      Examples:
        | status |
        | 403    |
        | 422    |
