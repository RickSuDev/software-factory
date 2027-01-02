@pbi-620
Feature: Self-review marks a criterion failed only when it cites a specific breach, and passes it otherwise
  The self-reviewer ends each round with a passed or failed verdict on each numbered criterion its brief lists. Today
  a failed verdict needs no evidence. On #564 the reviewer marked criterion 4 failed though it had found no breach,
  and that cost a whole extra review round.
  With this item, a failed verdict must cite a breach: a file and line, or a behaviour, that contradicts the
  criterion, plus one sentence on why. An answer with a failed verdict that cites none is malformed. The factory
  rejects it whole and re-asks the reviewer in the same attempt and the same round. A doubt that isn't a breach goes
  in the verdict's notes, which never change the verdict.
  A "review round" is one review whose answer the factory accepts. The "builder" is the agent that gets a round's
  findings to fix or rebut. "Recorded" means kept in the item's policy results, which its page shows.
  The scenarios use a fake reviewer and a fake builder, so cells run them all.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the self-reviewer's brief lists 4 criteria to judge
    And Self-review has at most 5 review rounds
    And the self-reviewer passes every criterion and answers APPROVED, unless a scenario says otherwise

  Rule: A failed verdict that cites a breach is recorded as failed, with its citation

    @ac-1
    Scenario Outline: The reviewer cites <kind> as the breach
      Given the self-reviewer's first answer marks criterion 2 failed and cites the breach "<breach>"
      When Self-review runs to its end on the run
      Then round 1 records criterion 2 as failed, with the citation "<breach>"
      And the self-reviewer is never re-asked to correct an answer
      And the builder is asked to fix the findings of round 1

      Examples:
        | kind            | breach |
        | a file and line | src/totals.ts:12 adds no VAT. The criterion asks for a total that includes it. |
        | a behaviour     | A total of zero shows as an empty cell. The criterion asks for "0.00" in that case. |

  Rule: An answer with a failed verdict that cites no breach is malformed, and starts no new review round

    @ac-2
    Scenario Outline: The breach citation <citation>
      Given the self-reviewer's first answer marks criterion 4 failed, and its breach citation <citation>
      And the self-reviewer's corrected answer passes every criterion and ends with APPROVED
      When Self-review runs to its end on the run
      Then the factory rejects the first answer as malformed for criterion 4
      And no round records criterion 4 as failed
      And the builder is never asked to fix a finding
      And Self-review took 1 review round

      Examples:
        | citation |
        | is empty |
        | holds only spaces |
        | is missing |
        | is missing, though the verdict has a reason and a note |

    @ac-2
    Scenario: One uncited failed verdict makes the whole answer malformed, even beside a cited one
      Given the self-reviewer's first answer marks criterion 2 failed and cites the breach "src/totals.ts:12 adds no VAT. The criterion asks for it."
      And that same answer marks criterion 4 failed and cites no breach
      And the self-reviewer's corrected answer passes every criterion and ends with APPROVED
      When Self-review runs to its end on the run
      Then the factory rejects the first answer as malformed for criterion 4 only
      And nothing from the first answer is recorded
      And the builder is never asked to fix a finding

  Rule: After the rejection, the factory re-asks the reviewer in the same attempt, which uses up no attempt and no round

    @ac-3
    Scenario: The reviewer is told which verdict lacks a breach, and its corrected answer passes the stage
      Given the self-reviewer's first answer marks criterion 4 failed and cites no breach
      And the self-reviewer's corrected answer passes every criterion and ends with APPROVED
      When Self-review runs to its end on the run
      Then the self-reviewer is re-asked 1 time to correct its answer
      And the re-ask says criterion 4 was marked failed with no breach cited
      And the re-ask tells the reviewer to cite the breach, or to mark the criterion passed
      And the run has 1 Self-review attempt, which passed

    @ac-3
    Scenario: The reviewer corrects its answer by citing the breach, and the round goes on with that answer
      Given the self-reviewer's first answer marks criterion 4 failed and cites no breach
      And the self-reviewer's corrected answer marks criterion 4 failed and cites the breach "src/totals.ts:12 adds no VAT. The criterion asks for it."
      And the self-reviewer's answer after the builder's fix passes every criterion and ends with APPROVED
      When Self-review runs to its end on the run
      Then round 1 records criterion 4 as failed, with the citation "src/totals.ts:12 adds no VAT. The criterion asks for it."
      And the builder is asked 1 time to fix findings
      And Self-review took 2 review rounds
      And the run has 1 Self-review attempt, which passed

    @ac-3
    Scenario: An uncited failed verdict in the last round doesn't use that round up
      Given the self-reviewer marks criterion 2 failed with a cited breach in each of rounds 1 to 4
      And the self-reviewer's first answer in round 5 marks criterion 4 failed and cites no breach
      And the self-reviewer's corrected answer in round 5 passes every criterion and ends with APPROVED
      When Self-review runs to its end on the run
      Then the run has 1 Self-review attempt, which passed
      And Self-review took 5 review rounds
      And the owner is asked no question

    @ac-3
    Scenario: A reviewer that never cites a breach is not re-asked for ever
      Given every answer the self-reviewer gives marks criterion 4 failed and cites no breach
      When Self-review runs to its end on the run
      Then the builder is never asked to fix a finding
      And no round records criterion 4 as failed
      And the run has 1 Self-review attempt
      And the item moves to NeedsInput
      And the question says the self-reviewer kept marking criterion 4 failed with no breach cited

  Rule: A concern that is only in a verdict's notes never changes the verdict

    # Today's factory passes such an answer too, so this guards what must stay true.
    @ac-4 @regression
    Scenario: A passed criterion with a concern in its notes sends nothing back
      Given the self-reviewer's first answer marks criterion 3 passed, with the note "The name of this helper may confuse a reader."
      And that answer passes every other criterion and ends with APPROVED
      When Self-review runs to its end on the run
      Then round 1 records criterion 3 as passed
      And the builder is never asked to fix a finding
      And Self-review took 1 review round
      And the run has 1 Self-review attempt, which passed

  Rule: The self-reviewer's brief says when a criterion may be marked failed, for any item and in every round

    @ac-5
    Scenario Outline: The brief of <item> holds the instruction
      Given the run's item is <item>
      When Self-review starts on the run
      Then the self-reviewer's brief says a criterion may be marked failed only when the verdict cites a concrete breach
      And the self-reviewer's brief says a criterion must be marked passed otherwise
      And the self-reviewer's brief says a breach is a file and line, or a behaviour, that contradicts the criterion, plus one sentence on why
      And the self-reviewer's brief says a doubt that isn't a breach goes in the notes, which don't affect the verdict

      Examples:
        | item |
        | a feature with two acceptance criteria |
        | the bug item of a red main |
        | an item whose issue text can't be read |

    @ac-5
    Scenario: A later round's brief holds the instruction too
      Given the self-reviewer's first answer marks criterion 2 failed and cites the breach "src/totals.ts:12 adds no VAT. The criterion asks for it."
      When Self-review runs to its end on the run
      Then the self-reviewer's brief in round 2 says a criterion may be marked failed only when the verdict cites a concrete breach
      And the self-reviewer's brief in round 2 says a criterion must be marked passed otherwise

  Rule: The mistake made on #564 is caught

    @ac-6
    Scenario: The recorded answer modelled on #564 is malformed for criterion 4
      Given the recorded self-review answer modelled on #564, which marks criterion 4 failed and states no breach
      When the factory checks that answer's verdicts
      Then the check reports the answer as malformed for criterion 4
      And the check reports no other criterion
