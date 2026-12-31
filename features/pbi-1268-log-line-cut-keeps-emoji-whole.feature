@pbi-1268
Feature: A long CI log line is cut without splitting an emoji, so Green's findings are stored and passed on undamaged
  When a CI check fails, the factory keeps the end of its log for Green's findings, and cuts each line of over 500
  characters to 500 with "…" after it. Today the cut can fall in the middle of an emoji and leave half of it. The
  database refuses half a character. The factory now puts "�", the replacement character, in its place before it stores
  the findings, so the report is stored but the findings hold a damaged character.
  With this item, an emoji the cut would split is left out whole, so nothing downstream has half a character to refuse
  or replace.
  Characters are counted as the 500 limit counts them today: a letter is one and an emoji such as "🤖" is two. So an
  emoji across the 500th character has its first half at 500 and its second at 501. An emoji built by joining several,
  such as a family, counts as the separate emoji it's built from, and a cut may fall between those.
  In every scenario the repo is "acme/widgets", the failed check is "unit", and GitHub, the board and the agent are
  fakes. The scenario tagged @db needs Postgres, which it starts for itself. Lines of 500 characters or fewer are already
  kept unchanged, so the scenarios that check only that are tagged @regression.

  Rule: A Green attempt that fails with such a log is stored with its findings, and the item's next attempt gets them undamaged

    @ac-1 @db
    Scenario: The findings of a failed Green attempt are stored and reach the next claim's Green with no damaged character
      Given item 482 is at Green, and Green has retries left
      And the check "unit" failed on Green's commit with a log of these lines:
        | line                                       |
        | 499 letters, then "🤖", then 20 letters    |
        | AssertionError: expected 3 to equal 4      |
      And the factory is draining, so a failed attempt ends its cell's claim
      When Green's attempt 1 fails with that log in its findings
      And the drain is cleared and item 482 is claimed again
      Then Green's attempt 1 is stored as failed
      And the stored findings of attempt 1 hold the log line of 499 letters and "…"
      And the stored findings of attempt 1 hold the log line "AssertionError: expected 3 to equal 4"
      And the stored findings of attempt 1 hold no half character and no "�"
      And the brief of Green's next attempt holds the log line of 499 letters and "…"
      And the brief of Green's next attempt holds the log line "AssertionError: expected 3 to equal 4"
      And the brief of Green's next attempt holds no half character and no "�"

  Rule: A cut line keeps only whole characters, at most 500 of them, and ends in "…"

    @ac-2
    Scenario Outline: An emoji across the 500th character is left out whole when <case>
      Given the check "unit" failed with a log whose only line is <line>
      When the factory cuts that log for Green's findings
      Then the line kept is <kept>, then "…"
      And the line kept holds no half character and no "�"
      And the line kept holds no more than 500 characters before the "…"

      Examples:
        | case                                | line                                    | kept                          |
        | more text follows it                | 499 letters, then "🤖", then 20 letters | 499 letters                   |
        | it ends the line                    | 499 letters, then "🤖"                  | 499 letters                   |
        | the line is emoji after one letter  | 1 letter, then 300 of "🤖"              | 1 letter, then 249 of "🤖"    |

    @ac-2
    Scenario: Each long line of a log is cut on its own, and an emoji that ends at the 500th character is kept
      Given the check "unit" failed with a log of these lines:
        | line                                    |
        | 499 letters, then "🤖", then 20 letters |
        | 498 letters, then "🤖", then 20 letters |
        | 520 letters                             |
      When the factory cuts that log for Green's findings
      Then the lines kept are, in order:
        | kept                               |
        | 499 letters, then "…"              |
        | 498 letters, then "🤖", then "…"   |
        | 500 letters, then "…"              |

  Rule: A line of 500 characters or fewer is unchanged, emoji included

    @ac-3 @regression
    Scenario Outline: A line with emoji is unchanged when <case>
      Given the check "unit" failed with a log whose only line is <line>
      When the factory cuts that log for Green's findings
      Then the line kept is the same as the log's line, with no "…" added

      Examples:
        | case                                      | line                                   |
        | it's short                                | 10 letters, then "🤖", then 10 letters |
        | it's one character under the limit        | 497 letters, then "🤖"                 |
        | an emoji ends it at exactly 500           | 498 letters, then "🤖"                 |
        | it's nothing but emoji, exactly 500 long  | 250 of "🤖"                            |

    @ac-3 @regression
    Scenario: Short lines with emoji are unchanged beside a line that is cut
      Given the check "unit" failed with a log of these lines:
        | line                                   |
        | 10 letters, then "🤖", then 10 letters |
        | 520 letters                            |
        | 498 letters, then "🤖"                 |
      When the factory cuts that log for Green's findings
      Then line 1 and line 3 of the log are kept unchanged, with no "…" added
