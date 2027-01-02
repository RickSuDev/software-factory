@pbi-1713
Feature: Approved rule text is compared with main before Green or address applies it, and main's newer wording is kept
  An item that changes the factory's rules quotes each rule's current text as a Before and its new text as an After,
  and the owner approves them. By the time the item is built, main may have reworded a sentence they quote. Today
  Green's brief only says to use the approved text word for word, so Green puts the old wording back.
  With this item, the cell compares each Before and After with the same spec section or policy file on main, as the
  claim fetched it, before the agent runs. A sentence has changed when main held it earlier and no longer does, unless
  the Before quotes the wording main holds in its place now. For each changed sentence, the brief quotes the approved
  wording beside main's current wording, or says main removed it, and tells the agent to keep main's newer words there
  and add only what the After adds. The attempt's message names where each changed sentence is.
  The scenarios run the cell engine against a fake control plane, a fake agent and a fake repo host, and read the
  briefs the agents were given and the messages recorded for their attempts. Main and the item's branch are built in a
  scratch repo. Each row of "has read, oldest first" is a commit of its own on main, and its last row is what main
  holds now. The item's branch holds all of those commits unless a scenario says otherwise.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise

  Rule: A sentence of the After that main has reworded is quoted beside main's current wording, with the instruction to keep main's newer words

    @ac-1
    Scenario: The After holds a sentence as it stood before main reworded it
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                                 |
        | A retry starts at once. A retried attempt keeps the same deadline. Then it waits.    |
        | A retry starts at once. A retried attempt keeps a deadline that may grow. Then it waits. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                  | after                                                                      |
        | Spec §6 | A retry starts at once. | A retry starts after a minute. A retried attempt keeps the same deadline.  |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §6", the approved sentence "A retried attempt keeps the same deadline." beside main's current wording "A retried attempt keeps a deadline that may grow."
      And Green's brief tells the agent to keep main's newer words there and add only what the After adds

    @ac-1
    Scenario: Main reworded the sentence twice, so the brief quotes the newest wording
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                                 |
        | A retry starts at once. A retried attempt keeps the same deadline. Then it waits.    |
        | A retry starts at once. A retried attempt keeps its first deadline. Then it waits.   |
        | A retry starts at once. A retried attempt keeps a deadline that may grow. Then it waits. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                  | after                                                                      |
        | Spec §6 | A retry starts at once. | A retry starts after a minute. A retried attempt keeps the same deadline.  |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §6", the approved sentence "A retried attempt keeps the same deadline." beside main's current wording "A retried attempt keeps a deadline that may grow."

    @ac-1
    Scenario: The spec is read as prose, so markup and line breaks don't hide a reworded sentence
      Given section §6 of the design spec on main first held this HTML:
        """
        <p>A retry starts at once. A retried attempt keeps
          the <b>same</b> deadline. Then it waits.</p>
        """
      And main has since changed section §6 of the design spec to this HTML:
        """
        <p>A retry starts at once. A retried attempt keeps
          a deadline that <b>may grow</b>. Then it waits.</p>
        """
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                  | after                                                                      |
        | Spec §6 | A retry starts at once. | A retry starts after a minute. A retried attempt keeps the same deadline.  |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §6", the approved sentence "A retried attempt keeps the same deadline." beside main's current wording "A retried attempt keeps a deadline that may grow."

  Rule: A sentence of the Before that main has reworded since the approval is quoted the same way

    @ac-2
    Scenario: The Before quotes a sentence that main has since reworded
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                        |
        | Leases are short. A lease lasts ten minutes. Then it lapses.                |
        | Leases are short. A lease lasts ten minutes from its renewal. Then it lapses. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                     | after                                         |
        | Spec §6 | A lease lasts ten minutes. | A lease lasts ten minutes, or five on a retry. |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §6", the approved sentence "A lease lasts ten minutes." beside main's current wording "A lease lasts ten minutes from its renewal."
      And Green's brief tells the agent to keep main's newer words there and add only what the After adds

  Rule: A sentence main has removed with nothing in its place is quoted, and the brief says main removed it

    @ac-3
    Scenario Outline: Main removed a sentence that the <part> holds
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                         |
        | A retry starts at once. The owner is told of each retry. Then it waits.      |
        | A retry starts at once. Then it waits.                                       |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before   | after   |
        | Spec §6 | <before> | <after> |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §6", the approved sentence "The owner is told of each retry." and says main removed it

      Examples:
        | part   | before                           | after                                                            |
        | After  | A retry starts at once.          | A retry starts after a minute. The owner is told of each retry.  |
        | Before | The owner is told of each retry. | The owner is told of each second retry.                          |

  Rule: Approved text with no changed sentence is used word for word, and its brief names no changed sentence

    @ac-4 @regression
    Scenario: Main reworded only a sentence the approved text doesn't hold
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                          |
        | A lease lasts ten minutes. A lapsed item waits.               |
        | A lease lasts ten minutes. A lapsed item is queued again.     |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                     | after                                                                  |
        | Spec §6 | A lease lasts ten minutes. | A lease lasts *five* minutes — renewed every `60 s`. It never pauses.  |
      When the cell runs from green
      Then Green's brief holds, under the label "Spec §6", the text "A lease lasts *five* minutes — renewed every `60 s`. It never pauses." character for character
      And Green's brief says owner-approved text must be used word for word, not reworded
      And Green's brief names no changed sentence

    @ac-4 @regression
    Scenario: Main changed only the markup of a sentence the approved text holds
      Given section §6 of the design spec on main first held this HTML:
        """
        <p>A lease lasts ten minutes. Then it lapses.</p>
        """
      And main has since changed section §6 of the design spec to this HTML:
        """
        <p>A lease lasts <b>ten minutes</b>.
          Then it lapses.</p>
        """
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                     | after                                             |
        | Spec §6 | A lease lasts ten minutes. | A lease lasts ten minutes. Each renewal is logged. |
      When the cell runs from green
      Then Green's brief holds, under the label "Spec §6", the text "A lease lasts ten minutes. Each renewal is logged." character for character
      And Green's brief names no changed sentence

    @ac-4 @regression
    Scenario: Main reworded a sentence and then put the approved wording back
      Given section §6 of the design spec on main has read, oldest first:
        | text                                          |
        | A lease lasts ten minutes. Then it lapses.    |
        | A lease lasts nine minutes. Then it lapses.   |
        | A lease lasts ten minutes. Then it lapses.    |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                     | after                                             |
        | Spec §6 | A lease lasts ten minutes. | A lease lasts ten minutes. Each renewal is logged. |
      When the cell runs from green
      Then Green's brief holds, under the label "Spec §6", the text "A lease lasts ten minutes. Each renewal is logged." character for character
      And Green's brief names no changed sentence

    @ac-4 @regression
    Scenario: The same sentence was reworded only in a section the entry doesn't name
      Given section §6 of the design spec on main has read, oldest first:
        | text                                       |
        | A lease lasts ten minutes. Then it lapses. |
      And section §10 of the design spec on main has read, oldest first:
        | text                                         |
        | A lease lasts ten minutes. Then it ends.     |
        | A lease lasts nine minutes. Then it ends.    |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                     | after                                             |
        | Spec §6 | A lease lasts ten minutes. | A lease lasts ten minutes. Each renewal is logged. |
      When the cell runs from green
      Then Green's brief holds, under the label "Spec §6", the text "A lease lasts ten minutes. Each renewal is logged." character for character
      And Green's brief names no changed sentence

    @ac-1 @ac-4
    Scenario: Of two entries, only the one with a changed sentence is reported
      Given section §6 of the design spec on main has read, oldest first:
        | text                                       |
        | A lease lasts ten minutes. Then it lapses. |
      And section §10 of the design spec on main has read, oldest first:
        | text                                                                      |
        | A failed stage retries once. The owner is asked. Then it waits.           |
        | A failed stage retries once. The owner is asked by comment. Then it waits. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading  | before                       | after                                          |
        | Spec §6  | A lease lasts ten minutes.   | A lease lasts five minutes.                    |
        | Spec §10 | A failed stage retries once. | A failed stage retries twice. The owner is asked. |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §10", the approved sentence "The owner is asked." beside main's current wording "The owner is asked by comment."
      And Green's brief names no changed sentence for "Spec §6"
      And Green's brief holds, under the label "Spec §6", the text "A lease lasts five minutes." character for character

  Rule: A sentence the item replaces on purpose isn't reported, even when the After goes back to wording main held earlier

    @ac-5 @regression
    Scenario: The Before quotes main's current wording and the After brings the earlier wording back
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                          |
        | Leases are short. A lease lasts ten minutes. Then it lapses.  |
        | Leases are short. A lease lasts five minutes. Then it lapses. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                      | after                      |
        | Spec §6 | A lease lasts five minutes. | A lease lasts ten minutes. |
      When the cell runs from green
      Then Green's brief holds, under the label "Spec §6", the text "A lease lasts ten minutes." character for character
      And Green's brief says owner-approved text must be used word for word, not reworded
      And Green's brief names no changed sentence

    @ac-1 @ac-5
    Scenario: The same After brings one wording back on purpose and holds another that is out of date
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                                     |
        | A lease lasts ten minutes. Renewals are logged. A lapsed item waits. Then it ends.       |
        | A lease lasts five minutes. Renewals are logged. A lapsed item waits. Then it ends.      |
        | A lease lasts five minutes. Renewals are logged. A lapsed item is queued again. Then it ends. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                      | after                                                                |
        | Spec §6 | A lease lasts five minutes. | A lease lasts ten minutes. Renewals are logged. A lapsed item waits. |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §6", the approved sentence "A lapsed item waits." beside main's current wording "A lapsed item is queued again."
      And Green's brief doesn't report the approved sentence "A lease lasts ten minutes." as changed

  Rule: The comparison reads main as the claim fetched it, not as the item's branch holds it

    @ac-6
    Scenario: Main reworded the sentence in a commit the item's branch doesn't hold
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                                 |
        | A retry starts at once. A retried attempt keeps the same deadline. Then it waits.    |
        | A retry starts at once. A retried attempt keeps a deadline that may grow. Then it waits. |
      And the item's branch doesn't hold main's last commit
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                  | after                                                                      |
        | Spec §6 | A retry starts at once. | A retry starts after a minute. A retried attempt keeps the same deadline.  |
      When the cell runs from green
      Then Green's brief quotes, for "Spec §6", the approved sentence "A retried attempt keeps the same deadline." beside main's current wording "A retried attempt keeps a deadline that may grow."

  Rule: Approved text for a policy file is compared with that file on main

    @ac-7
    Scenario Outline: Main reworded a sentence of <file> that the approved text holds
      Given the policy file "<file>" on main has read, oldest first:
        | text                                                                       |
        | The item has a goal. The item fits one Sprint. Then it can be claimed.     |
        | The item has a goal. The item fits one Sprint of a week. Then it can be claimed. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before               | after                                                    |
        | <file>  | The item has a goal. | The item has a goal and a Size. The item fits one Sprint. |
      When the cell runs from green
      Then Green's brief quotes, for "<file>", the approved sentence "The item fits one Sprint." beside main's current wording "The item fits one Sprint of a week."
      And Green's brief tells the agent to keep main's newer words there and add only what the After adds

      Examples:
        | file            |
        | policy/dor.md   |
        | .factory/dor.md |

  Rule: The PR addresser's brief holds the same comparison and instruction as Green's

    Background:
      Given the run resumes at address with PR 57 open
      And a trusted review comment waits on PR 57

    @ac-8
    Scenario: The PR addresser's brief quotes a reworded sentence beside main's current wording
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                                 |
        | A retry starts at once. A retried attempt keeps the same deadline. Then it waits.    |
        | A retry starts at once. A retried attempt keeps a deadline that may grow. Then it waits. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                  | after                                                                      |
        | Spec §6 | A retry starts at once. | A retry starts after a minute. A retried attempt keeps the same deadline.  |
      When the cell runs
      Then the PR addresser's brief quotes, for "Spec §6", the approved sentence "A retried attempt keeps the same deadline." beside main's current wording "A retried attempt keeps a deadline that may grow."
      And the PR addresser's brief tells the agent to keep main's newer words there and add only what the After adds
      And the address attempt's recorded message names "spec section §6" as holding a changed sentence

    @ac-8
    Scenario: The PR addresser's brief says main removed a sentence
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                         |
        | A retry starts at once. The owner is told of each retry. Then it waits.      |
        | A retry starts at once. Then it waits.                                       |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                  | after                                                           |
        | Spec §6 | A retry starts at once. | A retry starts after a minute. The owner is told of each retry. |
      When the cell runs
      Then the PR addresser's brief quotes, for "Spec §6", the approved sentence "The owner is told of each retry." and says main removed it

    @ac-8 @regression
    Scenario: The PR addresser's brief names no changed sentence when none has changed
      Given section §6 of the design spec on main has read, oldest first:
        | text                                       |
        | A lease lasts ten minutes. Then it lapses. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                     | after                       |
        | Spec §6 | A lease lasts ten minutes. | A lease lasts five minutes. |
      When the cell runs
      Then the PR addresser's brief holds, under the label "Spec §6", the text "A lease lasts five minutes." character for character
      And the PR addresser's brief names no changed sentence

  Rule: The attempt's recorded message names the spec section or policy file of each changed sentence

    @ac-9
    Scenario: A Green attempt that passes names each place that holds a changed sentence
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                                 |
        | A retry starts at once. A retried attempt keeps the same deadline. Then it waits.    |
        | A retry starts at once. A retried attempt keeps a deadline that may grow. Then it waits. |
      And the policy file "policy/dor.md" on main has read, oldest first:
        | text                                                                       |
        | The item has a goal. The item fits one Sprint. Then it can be claimed.     |
        | The item has a goal. The item fits one Sprint of a week. Then it can be claimed. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading       | before                  | after                                                                      |
        | Spec §6       | A retry starts at once. | A retry starts after a minute. A retried attempt keeps the same deadline.  |
        | policy/dor.md | The item has a goal.    | The item has a goal and a Size. The item fits one Sprint.                  |
      When the cell runs from green
      Then the passed green attempt's recorded message names "spec section §6" as holding a changed sentence
      And the passed green attempt's recorded message names "policy/dor.md" as holding a changed sentence

    @ac-9
    Scenario: A Green attempt that fails its gate names the place too
      Given section §6 of the design spec on main has read, oldest first:
        | text                                                                                 |
        | A retry starts at once. A retried attempt keeps the same deadline. Then it waits.    |
        | A retry starts at once. A retried attempt keeps a deadline that may grow. Then it waits. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                  | after                                                                      |
        | Spec §6 | A retry starts at once. | A retry starts after a minute. A retried attempt keeps the same deadline.  |
      And a scenario fails in Green's gate on the first attempt and passes on the second
      When the cell runs from green
      Then the failed green attempt's recorded message names "spec section §6" as holding a changed sentence
      And the passed green attempt's recorded message names "spec section §6" as holding a changed sentence

    @ac-9 @regression
    Scenario: A Green attempt whose brief reported no changed sentence names no place
      Given section §6 of the design spec on main has read, oldest first:
        | text                                       |
        | A lease lasts ten minutes. Then it lapses. |
      And item 482's body has a "## Changes the factory's rules" section with these entries:
        | heading | before                     | after                       |
        | Spec §6 | A lease lasts ten minutes. | A lease lasts five minutes. |
      When the cell runs from green
      Then the passed green attempt's recorded message names no place as holding a changed sentence

  Rule: The worker says at startup that approved rule text is compared with main

    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker prints its start lines
      Then exactly one start line says approved rule text is compared with main before Green or the PR addresser applies it
      And that start line ends with "(#1713)"
