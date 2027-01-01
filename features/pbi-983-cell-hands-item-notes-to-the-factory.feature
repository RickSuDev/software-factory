@pbi-983
Feature: A cell hands its item notes to the factory to post, and its GitHub token can't write to issues
  A stage's agent sometimes has something to record on its item, such as a finding or the result of a check.
  Today the cell API takes no such record, so it reaches the item's issue only when someone copies it there.
  Yet the cell's GitHub token may write to every issue in the repo, which is more than a cell's work needs.
  With this item, a stage sends an item note, a short text, through its cell to the cell API. The factory posts it
  as a comment on the item's own issue, once, and names the stage and attempt it came from. A cell whose claim was
  lost is refused, as on every other cell route. The cell's GitHub token then holds write on contents and
  pull requests only.
  The factory's App itself keeps its write permission on issues, since the factory posts the notes with it.
  "The factory handles the item notes it holds" means that whatever the factory does to post an accepted note has
  been done, whether at once or later.
  The board, GitHub, the agents and the clock are fakes. Scenarios tagged @db need Postgres, which each test starts
  for itself, so cells and CI both run them.

  Rule: The factory posts a live cell's item note on the item's issue once, naming its stage and attempt

    @ac-1 @db
    Scenario Outline: A note from a cell with a live claim becomes one comment that names where it came from
      Given a cell holds a live claim on item 983 and runs attempt <attempt> of the "<stage>" stage
      When the cell sends the item note "The export drops the last row."
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 1 comment holding "The export drops the last row."
      And that item note's comment names the stage "<stage>" and attempt <attempt>

      Examples:
        | stage     | attempt |
        | green     | 1       |
        | pr-review | 2       |

    @ac-1 @db
    Scenario: A note of several lines is posted with its whole text
      Given a cell holds a live claim on item 983 and runs attempt 1 of the "green" stage
      When the cell sends this item note:
        """
        The export drops the last row.

        - Seen with: `npm run export`
        - Cost: a second attempt
        """
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 1 comment holding that whole item note
      And that item note's comment names the stage "green" and attempt 1

    @ac-1 @db
    Scenario: A note goes to the item of the cell that sent it and to no other issue
      Given a cell holds a live claim on item 983 and runs attempt 1 of the "green" stage
      And another cell holds a live claim on item 984 and runs attempt 1 of the "green" stage
      When the cell on item 983 sends the item note "The export drops the last row."
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 1 comment holding "The export drops the last row."
      And the issue of item 984 has no comment holding "The export drops the last row."

    @ac-1 @db
    Scenario: A note the factory accepted is still posted when the claim ends right after
      Given a cell holds a live claim on item 983 and runs attempt 1 of the "green" stage
      When the cell sends the item note "The export drops the last row."
      And the cell's claim on item 983 then ends
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 1 comment holding "The export drops the last row."
      And that item note's comment names the stage "green" and attempt 1

  Rule: A cell whose claim was lost can't put a note on the issue

    @ac-2 @db
    Scenario Outline: A note sent after the claim was lost is refused with 409 and never posted
      Given a cell held a claim on item 983 and lost it because <reason>
      When the cell sends the item note "Left over from the old claim."
      And the factory handles the item notes it holds
      Then the cell API refuses the item note with 409
      And the issue of item 983 has no comment holding "Left over from the old claim."

      Examples:
        | reason                                              |
        | its lease expired and another cell claimed the item |
        | the item was withdrawn                              |
        | the cell itself moved the item on to its next state |

    @ac-2 @db
    Scenario: Only the cell that holds the claim now gets its note posted
      Given a cell held a claim on item 983 and lost it because its lease expired and another cell claimed the item
      When the cell sends the item note "Left over from the old claim."
      And the cell that holds the claim now sends the item note "From the live claim."
      And the factory handles the item notes it holds
      Then the cell API refuses the first cell's item note with 409
      And the issue of item 983 has no comment holding "Left over from the old claim."
      And the issue of item 983 has exactly 1 comment holding "From the live claim."

  Rule: The same note from the same attempt is posted once, however often it's sent

    @ac-3 @db
    Scenario Outline: The same note sent twice for one attempt leaves one comment
      Given a cell holds a live claim on item 983 and runs attempt 1 of the "green" stage
      When the cell sends the item note "The export drops the last row." twice, <how>
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 1 comment holding "The export drops the last row."

      Examples:
        | how                                                 |
        | both before the factory handles either               |
        | the second after the factory has handled the first  |
        | both at the same moment                             |

    @ac-3 @db
    Scenario: Two different notes from one attempt are both posted
      Given a cell holds a live claim on item 983 and runs attempt 1 of the "green" stage
      When the cell sends the item note "The export drops the last row."
      And the cell sends the item note "The import skips blank lines."
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 1 comment holding "The export drops the last row."
      And the issue of item 983 has exactly 1 comment holding "The import skips blank lines."

    @ac-3 @db
    Scenario: The same note from a later attempt is posted again, so each time it happened is on record
      Given a cell holds a live claim on item 983 and runs attempt 1 of the "green" stage
      When the cell sends the item note "The export drops the last row."
      And the cell goes on to attempt 2 of the "green" stage
      And the cell sends the item note "The export drops the last row."
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 2 comments holding "The export drops the last row."
      And one of those comments names the stage "green" and attempt 1, and the other attempt 2

  Rule: A cell's GitHub token can write code and pull requests, and holds nothing on issues

    @ac-4
    Scenario: The token the control plane mints for a cell holds exactly two permissions
      Given a GitHub App whose token requests are recorded
      When the factory asks for a cell token for the repo "ricksu978/software-factory"
      Then the token request asks for exactly these permissions:
        | permission    | access |
        | contents      | write  |
        | pull_requests | write  |

  Rule: What a brief asks a stage's agent to record on the item reaches the item's issue with no person in between

    @ac-5 @db
    Scenario Outline: An agent records something on the item through its cell
      Given item 983 asks the agent of the "<stage>" stage to record on the item how many rows the export wrote
      And the "<stage>" stage's agent sends the record "The export wrote 42 rows." in the way its brief gives
      When a cell runs the "<stage>" stage of item 983 against the cell API
      And the factory handles the item notes it holds
      Then the brief of the "<stage>" stage's agent says how to send a note to the item
      And the issue of item 983 has exactly 1 comment holding "The export wrote 42 rows."
      And that item note's comment names the stage "<stage>" and attempt 1
      And no question on item 983 asks a person to post "The export wrote 42 rows."

      Examples:
        | stage      |
        | understand |
        | green      |
        | pr-review  |

    @ac-5 @db
    Scenario: A record still reaches the issue when GitHub refuses the first try to post it
      Given item 983 asks the agent of the "green" stage to record on the item how many rows the export wrote
      And the "green" stage's agent sends the record "The export wrote 42 rows." in the way its brief gives
      And GitHub refuses the first comment on the issue of item 983 with status 502 and takes the next
      When a cell runs the "green" stage of item 983 against the cell API
      And the factory handles the item notes it holds
      Then the issue of item 983 has exactly 1 comment holding "The export wrote 42 rows."
      And no question on item 983 asks a person to post "The export wrote 42 rows."
