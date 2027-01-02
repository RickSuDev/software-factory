@pbi-538
Feature: A retro PBI says which of the factory's rules it changes, and is checked before it is filed
  An item that changes one of the factory's own rules has to say so under "## Changes the factory's rules", with each
  rule's Before and After. Retro PBIs keep reaching Readiness without that section, or with a Before that isn't on
  `main`, and each miss costs a failed readiness round.
  With this item, the request to write a retro PBI says which changes are changes to the factory's rules, with #426 as
  its worked example. Before a retro PBI is filed, the factory checks the draft against `main`. A draft that fails goes
  back to the PBI writer once, with the reason. A second draft that still fails is filed as written, and its readiness
  check fails it as before.
  The check also holds a draft to the Definition of Ready's criterion that an item names the plan task or spec section
  it implements, in a repo whose Definition of Ready has that criterion.
  A "readiness round" is one check of an item by the readiness judge. A "draft" is one reply of the PBI writer.
  The #426 request is the fixture here: a split parent counts a child closed by hand as Done. The rules it changes are
  written out below as they read before #426 shipped, so these scenarios don't depend on what the real spec says now.
  The board, the repos, the Retro agent, the PBI writer and the readiness judge are fakes. The fake PBI writer knows
  only what its request tells it, and each scenario says what it does when its request doesn't tell it.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"
    And a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
      | stage       | record                       |
      | Specify     | Specify attempt 1 transcript |
      | Green       | Green attempt 1 transcript   |
      | Self Review | Self Review round 1 findings |
    And "acme/factory" and "acme/shop" each already have a `retro` label
    And the Definition of Ready of "acme/factory" has these criteria:
      | text                                                                                                   |
      | The item names the plan task or spec section it implements.                                            |
      | An item that changes the factory's own rules says so under a `## Changes the factory's rules` section. |
    And on main of "acme/factory", the spec holds these rules:
      | section | rule                                                                                                          |
      | §5      | Split --> Done: every filed child Done                                                                        |
      | §6      | Once every child the factory filed for the parent is Done, the next poll moves the parent from Split to Done. |
      | §6      | A lease lasts ten minutes and the worker renews it every minute.                                              |
      | §6      | Green writes the code until every scenario passes.                                                            |
      | §7      | At most three items are in progress at once.                                                                  |
      | §8      | The floor lists each item with its state.                                                                     |
    And on main of "acme/factory", the policy file "policy/dor.md" holds the rule "The item fits one Sprint."
    And unless a scenario says otherwise, each draft of the PBI writer names the spec section it implements
    And the PBI writer quotes a Before only from the rule's text its request gives it

  Rule: A retro PBI that changes one of the factory's rules has a rules section, with a heading, a Before and an After for each rule

    @ac-1
    Scenario: The #426 request becomes a retro PBI that quotes each rule it changes
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                                                                       | kind    | stage | record                     | about   |
        | A split parent stays at Split after a person finished its last child by hand and closed it | mistake | Green | Green attempt 1 transcript | process |
      And the PBI writer's fix changes how a split parent counts its children as Done
      And the PBI writer takes that for a change to the factory's rules only when its request says it is one
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI's rules section has exactly these entries, each with an After:
        | heading | before                                                                                                        |
        | Spec §5 | Split --> Done: every filed child Done                                                                        |
        | Spec §6 | Once every child the factory filed for the parent is Done, the next poll moves the parent from Split to Done. |

    @ac-1
    Scenario: A retro PBI that changes the policy file format names the policy file by its path
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                           | kind    | stage   | record                       | about   |
        | Specify was handed a PBI far too big to finish | mistake | Specify | Specify attempt 1 transcript | process |
      And the PBI writer's fix changes the format of the policy file "policy/dor.md", where it holds the rule "The item fits one Sprint."
      And the PBI writer takes that for a change to the factory's rules only when its request lists the policy file format as one
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI's rules section has exactly these entries, each with an After:
        | heading       | before                    |
        | policy/dor.md | The item fits one Sprint. |

    @ac-6
    Scenario: A retro PBI that changes what the Green stage does has an entry for spec §6
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                              | kind    | stage | record                     | about   |
        | Green stopped with the code's lint errors unfixed | mistake | Green | Green attempt 1 transcript | process |
      And the PBI writer's fix changes what the Green stage does in the spec's stage table
      And the PBI writer takes that for a change to the factory's rules only when its request lists what a stage does as one
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI's rules section has exactly these entries, each with an After:
        | heading | before                                             |
        | Spec §6 | Green writes the code until every scenario passes. |

    @ac-6
    Scenario: The request to write a retro PBI lists every kind of factory rule
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |
      When "Checkout redesign" closes as Done
      Then the request to write that retro PBI lists each of these as one of the factory's rules:
        | rule                                    |
        | the state machine in spec §5            |
        | states                                  |
        | leases                                  |
        | the scenario lock                       |
        | red proof                               |
        | approval counting                       |
        | path floors                             |
        | what a stage in the §6 stage table does |
        | the policy file format                  |

  Rule: A retro PBI that changes only WIP and scheduling in spec §7, or the dashboard in spec §8, has no rules section

    @ac-5
    Scenario Outline: A retro PBI that changes only spec <section> has no rules section
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                             | kind         | stage | record                     | about   |
        | Green waited a day behind items nobody waited on | inefficiency | Green | Green attempt 1 transcript | process |
      And the PBI writer's fix changes the rule "<rule>" in spec section "<section>"
      And the PBI writer adds an entry for it unless its request says a change to spec section "<section>" changes none of the factory's rules
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI has no "## Changes the factory's rules" section

      Examples:
        | section | rule                                         |
        | §7      | At most three items are in progress at once. |
        | §8      | The floor lists each item with its state.    |

    @ac-5
    Scenario: A retro PBI that changes spec §6 and spec §7 has an entry for §6 alone
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |
      And the PBI writer's fix changes these rules:
        | section | rule                                                             |
        | §6      | A lease lasts ten minutes and the worker renews it every minute. |
        | §7      | At most three items are in progress at once.                     |
      And the PBI writer adds an entry for each unless its request says a change to that section changes none of the factory's rules
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI's rules section has exactly these entries, each with an After:
        | heading | before                                                           |
        | Spec §6 | A lease lasts ten minutes and the worker renews it every minute. |

  Rule: A Before that isn't in the named spec section or policy file on main, word for word, sends the draft back

    Background:
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |

    @ac-2
    Scenario Outline: A draft whose Before for "<heading>" reads "<before>" goes back to the PBI writer
      Given the PBI writer's first draft has a rules section with these entries:
        | heading   | before   | after                 |
        | <heading> | <before> | The rule from now on. |
      And the PBI writer's second draft quotes the rule "A lease lasts ten minutes and the worker renews it every minute." under "Spec §6"
      When "Checkout redesign" closes as Done
      Then the first draft went back to the PBI writer with a reason that names "<heading>" as quoting a Before that isn't on main
      And one retro PBI is filed in "acme/factory"
      And that retro PBI is the PBI writer's second draft

      Examples: The words differ from main
        | heading       | before                                                            |
        | Spec §6       | A lease lasts five minutes and the worker renews it every minute. |
        | policy/dor.md | The item fits two Sprints.                                        |

      Examples: The rule is on main, but in another section
        | heading | before                                       |
        | Spec §6 | At most three items are in progress at once. |

      Examples: The spec has no such section
        | heading  | before                                                           |
        | Spec §99 | A lease lasts ten minutes and the worker renews it every minute. |

    @ac-2
    Scenario: The reason names only the heading whose Before doesn't match
      Given the PBI writer's first draft has a rules section with these entries:
        | heading       | before                                                           | after                        |
        | Spec §6       | A lease lasts ten minutes and the worker renews it every minute. | A lease lasts five minutes.  |
        | policy/dor.md | The item fits two Sprints.                                       | The item fits half a Sprint. |
      And the PBI writer's second draft quotes the rule "A lease lasts ten minutes and the worker renews it every minute." under "Spec §6"
      When "Checkout redesign" closes as Done
      Then the first draft went back to the PBI writer with a reason that names "policy/dor.md" as quoting a Before that isn't on main
      And that reason doesn't name "Spec §6"

  Rule: An entry with no Before or no After sends the draft back

    @ac-3
    Scenario Outline: A draft whose entry for spec §6 has no <missing> goes back to the PBI writer
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |
      And the PBI writer's first draft has an entry "Spec §6" with no <missing>
      And the PBI writer's second draft quotes the rule "A lease lasts ten minutes and the worker renews it every minute." under "Spec §6"
      When "Checkout redesign" closes as Done
      Then the first draft went back to the PBI writer with a reason that names "Spec §6" as having no <missing>
      And one retro PBI is filed in "acme/factory"
      And that retro PBI is the PBI writer's second draft

      Examples:
        | missing |
        | Before  |
        | After   |

  Rule: A heading that names neither a spec section nor a policy file that exists sends the draft back

    @ac-4
    Scenario Outline: A draft with the heading "<heading>" in its rules section goes back to the PBI writer
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |
      And "policy/no-such-file.md" isn't a file on main of "acme/factory"
      And the PBI writer's first draft has a rules section with these entries:
        | heading   | before                                                           | after                       |
        | <heading> | A lease lasts ten minutes and the worker renews it every minute. | A lease lasts five minutes. |
      And the PBI writer's second draft quotes the rule "A lease lasts ten minutes and the worker renews it every minute." under "Spec §6"
      When "Checkout redesign" closes as Done
      Then the first draft went back to the PBI writer with a reason that names "<heading>" as neither a spec section nor an existing policy file
      And one retro PBI is filed in "acme/factory"
      And that retro PBI is the PBI writer's second draft

      Examples:
        | heading                |
        | Leases                 |
        | src/gate/readiness.ts  |
        | README.md              |
        | policy/drafts/dor.md   |
        | policy/no-such-file.md |

  Rule: A draft that fails the check goes back once with the reason, before it is filed, and uses no readiness round

    Background:
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |

    @ac-7
    Scenario: The failed draft is never filed, and the filed PBI's first readiness round is on the corrected draft
      Given the PBI writer's first draft has a rules section with these entries:
        | heading | before                      | after                       |
        | Spec §6 | A lease lasts five minutes. | A lease lasts four minutes. |
      And the PBI writer's second draft quotes the rule "A lease lasts ten minutes and the worker renews it every minute." under "Spec §6"
      When "Checkout redesign" closes as Done
      And the readiness judge checks the filed retro PBI
      Then the PBI writer wrote 2 drafts
      And "acme/factory" never held an issue with the first draft's text
      And exactly one readiness round is recorded for that retro PBI, and it is on the second draft

    @ac-7
    Scenario: A draft with several faults goes back once, with a reason that names each
      Given the PBI writer's first draft has a rules section with these entries:
        | heading       | before                      | after                        |
        | Spec §6       | A lease lasts five minutes. | A lease lasts four minutes.  |
        | policy/dor.md | The item fits two Sprints.  | The item fits half a Sprint. |
        | README.md     | The factory builds items.   | The factory builds all.      |
      And the PBI writer's second draft quotes the rule "A lease lasts ten minutes and the worker renews it every minute." under "Spec §6"
      When "Checkout redesign" closes as Done
      Then the PBI writer wrote 2 drafts
      And the reason the first draft went back with names "Spec §6", "policy/dor.md" and "README.md"

    @ac-7
    Scenario: A second draft that still fails is filed as written, and its readiness check fails it
      Given every draft of the PBI writer quotes the Before "A lease lasts five minutes." under "Spec §6"
      When "Checkout redesign" closes as Done
      And the readiness judge checks the filed retro PBI
      Then the PBI writer wrote 2 drafts
      And one retro PBI is filed in "acme/factory"
      And that retro PBI is the PBI writer's second draft
      And the readiness check fails that retro PBI because its Before for "Spec §6" isn't on main

  Rule: A draft that names no plan task or spec section it implements goes back, in a repo whose Definition of Ready asks for one

    @ac-8
    Scenario Outline: A draft that names <named> goes back to the PBI writer
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |
      And the PBI writer's first draft has no rules section and names <named> as what it implements
      And the PBI writer's second draft names spec section "§6" as what it implements
      When "Checkout redesign" closes as Done
      And the readiness judge checks the filed retro PBI
      Then the first draft went back to the PBI writer with a reason that says the item names nothing it implements
      And one retro PBI is filed in "acme/factory"
      And that retro PBI is the PBI writer's second draft
      And exactly one readiness round is recorded for that retro PBI, and it is on the second draft

      Examples:
        | named               |
        | nothing             |
        | only an issue       |
        | only a feature file |

    @ac-8
    Scenario: A draft that names a plan task or a spec section is filed as first written, and one that names neither goes back
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind         | stage       | record                       | about   |
        | Green lost its lease during a long test run | mistake      | Green       | Green attempt 1 transcript   | process |
        | Specify wrote a scenario nobody could fail  | mistake      | Specify     | Specify attempt 1 transcript | process |
        | Self Review read the same file four times   | inefficiency | Self Review | Self Review round 1 findings | process |
      And the PBI writer's first draft for each problem names this as what it implements:
        | problem                                     | implements     |
        | Green lost its lease during a long test run | a plan task    |
        | Specify wrote a scenario nobody could fail  | a spec section |
        | Self Review read the same file four times   | nothing        |
      When "Checkout redesign" closes as Done
      Then the PBI writer wrote this many drafts for each problem:
        | problem                                     | drafts |
        | Green lost its lease during a long test run | 1      |
        | Specify wrote a scenario nobody could fail  | 1      |
        | Self Review read the same file four times   | 2      |

    @ac-8
    Scenario: A repo whose Definition of Ready doesn't ask for it gets the draft as first written
      Given the Definition of Ready of "acme/shop" has these criteria:
        | text                      |
        | The item fits one Sprint. |
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about   |
        | Green lost its lease during a long test run | mistake | Green | Green attempt 1 transcript | process |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code    |
      And the PBI writer's first draft for each problem names this as what it implements:
        | problem                                     | implements |
        | Green lost its lease during a long test run | nothing    |
        | Green broke the lint rule it was told about | nothing    |
      When "Checkout redesign" closes as Done
      Then the PBI writer wrote this many drafts for each problem:
        | problem                                     | drafts |
        | Green lost its lease during a long test run | 2      |
        | Green broke the lint rule it was told about | 1      |

  Rule: The #426 request passes the rules criterion of the Definition of Ready on its first readiness round

    @ac-9
    Scenario: The retro PBI for the #426 request passes the rules criterion in its first readiness round
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                                                                       | kind    | stage | record                     | about   |
        | A split parent stays at Split after a person finished its last child by hand and closed it | mistake | Green | Green attempt 1 transcript | process |
      And the PBI writer's fix changes how a split parent counts its children as Done
      And the PBI writer takes that for a change to the factory's rules only when its request says it is one
      And the readiness judge finds that the retro PBI changes spec sections "§5" and "§6"
      When "Checkout redesign" closes as Done
      And the readiness judge checks the filed retro PBI
      Then exactly one readiness round is recorded for that retro PBI
      And that round passes the criterion "An item that changes the factory's own rules says so under a `## Changes the factory's rules` section."
      And that retro PBI waits only for the owner to approve its change to "§5" and "§6"
