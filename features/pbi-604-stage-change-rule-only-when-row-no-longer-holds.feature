@pbi-604
Feature: Readiness counts a stage change as a rule change only when the stage table's row no longer holds
  This repo's Definition of Ready has a line about items that change the factory's own rules. Among those rules it
  lists "what a stage in the §6 stage table does". The readiness judge reads that line in its prompt, and today it
  names any change to how a stage works as a change to spec §6, even one that leaves every row of the stage table
  true as worded. Such an item then fails readiness until it carries a "Changes the factory's rules" section for a
  rule it doesn't change.
  With this item, the line says that a change leaving the words of every stage table row true changes no rule. The
  line is still the one the engine reads as the rules line, and every other line of the file stays as it is on main.
  How the engine holds a rules section's Before to main doesn't change: a Before that quotes `.factory/dor.md` word
  for word passes, as it does today.
  The scenarios read this repo's own ".factory/dor.md" and build the judge's prompt from it. The board and the
  readiness judge are fakes, so no scenario needs a model or the network.

  Rule: The judge's prompt tells it that a change leaving every stage table row true changes no rule

    @ac-1
    Scenario: The rules line in the judge's prompt says a change that leaves every stage table row true changes no rule
      Given this repo's ".factory/dor.md"
      When the readiness judge's prompt is built from it for an item
      Then the prompt's line about the factory's own rules says that a change which leaves the words of every row of the stage table true changes no rule

    @ac-1
    Scenario: The rules line still counts a change to what a stage in the stage table does as a rule change
      Given this repo's ".factory/dor.md"
      When the readiness judge's prompt is built from it for an item
      Then the prompt's line about the factory's own rules says that a change which leaves the words of every row of the stage table true changes no rule
      And that line still lists what a stage in the §6 stage table does among the factory's rules

    @ac-1
    Scenario: The engine still reads the new line as the Definition of Ready's rules line
      Given this repo's ".factory/dor.md"
      When the factory reads it as a Definition of Ready
      Then exactly one of its lines is the one the engine reads as the line about the factory's own rules
      And that line says that a change which leaves the words of every row of the stage table true changes no rule

    @ac-1
    Scenario: The rules line is the only line of the Definition of Ready that differs from main
      When this repo's ".factory/dor.md" is compared with its copy on main
      Then exactly one line of the file differs
      And the line that differs is the line about the factory's own rules
      And the Definition of Ready still has 4 lines

  Rule: A rules section whose Before quotes .factory/dor.md word for word passes that entry, as today

    Background:
      Given item "604" titled "Cheaper reviews" is an issue in the factory's own repo
      And main holds this repo's ".factory/dor.md"

    @ac-2 @regression
    Scenario: A Before that quotes the rules line of .factory/dor.md word for word passes its entry
      Given item "604"'s rules section changes ".factory/dor.md" with a Before that quotes its line about the factory's own rules word for word, and an After
      And the readiness judge passes every line and finds the item changes ".factory/dor.md"
      When the readiness check checks item "604"
      Then the readiness check finds no problem with the entry for ".factory/dor.md"
      And the readiness check recorded the line about the factory's own rules as passed for item "604"
      And item "604" is waiting for the owner's approval of its change to ".factory/dor.md"

    @ac-2 @regression
    Scenario: A Before that quotes another line of .factory/dor.md word for word passes its entry
      Given item "604"'s rules section changes ".factory/dor.md" with the Before "The item fits one Sprint." and an After
      And the readiness judge passes every line and finds the item changes ".factory/dor.md"
      When the readiness check checks item "604"
      Then the readiness check finds no problem with the entry for ".factory/dor.md"
      And item "604" is waiting for the owner's approval of its change to ".factory/dor.md"

    @ac-2 @regression
    Scenario: A Before that differs from .factory/dor.md by one word fails its entry, as today
      Given item "604"'s rules section changes ".factory/dor.md" with the Before "The item fits one week." and an After
      And the readiness judge passes every line and finds the item changes ".factory/dor.md"
      When the readiness check checks item "604"
      Then the board item has a new readiness comment saying the Before quoted for ".factory/dor.md" doesn't match main
      And the factory holds item "604" in state "NotReady"
      And item "604" isn't waiting for the owner's approval
