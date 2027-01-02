@pbi-534
Feature: Green is told the project-wide rules up front, and its changes pass those checks before the full test suite starts
  A project-wide check is a fast static check that holds for a whole repo, such as #278's rule that the SPA's
  code names no full web address. Today Green isn't told of such a rule. It learns of it when the full suite
  fails, which costs a whole extra attempt.
  With this item, Green's context has a "Project-wide rules" block. It gives each check the repo defines: its
  rule in one line, and the command that enforces it. The block is read from the repo's check definitions each
  time the context is built.
  Once Green's agent hands over its commit, the checks run on the files the item's branch changed, before the
  full test suite. Each violation goes back to the agent in the same attempt, with its rule, file and line. The
  full suite starts only once every check passes. The attempt's stage record says how the checks went and how
  long they took.
  "The full test suite" is the repo's `bdd.run` and `commands.test`. It runs in the cell, or in CI on Green's
  pushed commit when the Definition of Done names a CI check. "Told" means the factory gave Green's agent the
  text in a prompt of that attempt.
  The scenarios run the cell engine on a scratch repo, with a fake control plane, a fake agent, a fake repo host
  and a fake clock. The one tagged @db needs Postgres, which it starts for itself.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo defines these project-wide checks:
      | rule                                   | command               |
      | The web code names no full web address | npm run check:address |
      | Every source file starts with a header | npm run check:header  |
    And the repo's Definition of Done names no CI check

  Rule: Green's context lists each project-wide rule with the command that enforces it

    @ac-1
    Scenario: The first green attempt's context lists every rule with its command
      When the engine builds the context for a green attempt
      Then the context has one "Project-wide rules" block
      And the block lists exactly these rules, each on one line with its command:
        | rule                                   | command               |
        | The web code names no full web address | npm run check:address |
        | Every source file starts with a header | npm run check:header  |

    @ac-1
    Scenario: A retry's context lists the rules too
      Given the first green attempt failed in the full test suite
      When the engine builds the context for the second green attempt
      Then the "Project-wide rules" block lists the rule "The web code names no full web address" with the command "npm run check:address"
      And the "Project-wide rules" block lists the rule "Every source file starts with a header" with the command "npm run check:header"

    @ac-1
    Scenario: The factory's own repo defines the no-full-web-address rule and the prose rules as project-wide checks
      Given a scratch copy of the factory's own repo
      When the engine builds the context for a green attempt in the scratch copy
      Then the "Project-wide rules" block lists a rule that the SPA's code names no full web address, with its command
      And the "Project-wide rules" block lists a rule that the prose rules hold in Markdown and HTML files, with its command

    @ac-1 @regression
    Scenario: A repo that defines no project-wide check gets no block, and its full test suite runs as before
      Given the repo defines no project-wide check
      And every scenario and unit test passes on Green's commit
      When the cell runs green once
      Then Green's context has no "Project-wide rules" block
      And the full test suite ran on Green's commit
      And the green attempt ends as passed

  Rule: The block follows the repo's check definitions, with no manual edit

    @ac-2
    Scenario: A check added to the definitions is in the next context
      Given the engine has built a green context that lists the repo's 2 project-wide checks
      When the check "No test sleeps for a fixed time" with the command "npm run check:sleep" is added to the repo's check definitions
      And the engine builds the next green context
      Then the block lists exactly these rules, each on one line with its command:
        | rule                                   | command               |
        | The web code names no full web address | npm run check:address |
        | Every source file starts with a header | npm run check:header  |
        | No test sleeps for a fixed time        | npm run check:sleep   |

    @ac-2
    Scenario: A check removed from the definitions is gone from the next context
      Given the engine has built a green context that lists the repo's 2 project-wide checks
      When the check "Every source file starts with a header" is removed from the repo's check definitions
      And the engine builds the next green context
      Then the block lists exactly these rules, each on one line with its command:
        | rule                                   | command               |
        | The web code names no full web address | npm run check:address |

    @ac-2
    Scenario: A check whose command changed is listed with its new command
      Given the engine has built a green context that lists the repo's 2 project-wide checks
      When the command of the check "Every source file starts with a header" becomes "npm run check:licence" in the repo's check definitions
      And the engine builds the next green context
      Then the block lists exactly these rules, each on one line with its command:
        | rule                                   | command               |
        | The web code names no full web address | npm run check:address |
        | Every source file starts with a header | npm run check:licence |

  Rule: The project-wide checks run on the changed files first, and a failure keeps the full test suite from starting

    @ac-3
    Scenario: A full web address in Green's changes keeps the full test suite from starting in the cell
      Given Green's commit puts a full web address in "web/src/page.test.ts"
      And Green's agent commits nothing more once it's told of the violation
      When the cell runs green once
      Then the project-wide checks ran on Green's commit
      And the full test suite never started

    @ac-3
    Scenario: A full web address in Green's changes keeps the full test suite from starting in CI
      Given the repo's Definition of Done names the CI check "ci"
      And Green's commit puts a full web address in "web/src/page.test.ts"
      And Green's agent commits nothing more once it's told of the violation
      When the cell runs green once
      Then the project-wide checks ran on Green's commit
      And Green's gate never pushed a commit for CI to run on

    @ac-3
    Scenario: The checks look only at the files the item's branch changed
      Given "web/src/old-page.ts" held a full web address before the item's branch began
      And Green's commit changes "web/src/page.ts" alone and breaks no rule in it
      When the cell runs green once
      Then the project-wide checks ran on "web/src/page.ts"
      And the project-wide checks didn't run on "web/src/old-page.ts"
      And Green's agent was told of no violation

  Rule: Green gets each violation's rule, file and line in the same attempt

    @ac-4
    Scenario: Every violation of every failed check goes back to Green in the same attempt
      Given Green's commit breaks these rules:
        | rule                                   | file                 | line |
        | The web code names no full web address | web/src/page.test.ts | 12   |
        | The web code names no full web address | web/src/page.test.ts | 40   |
        | Every source file starts with a header | src/totals.ts        | 1    |
      And Green's agent fixes every violation in a second commit once it's told of them
      When the cell runs green once
      Then Green's agent was told of exactly these violations in green attempt 1:
        | rule                                   | file                 | line |
        | The web code names no full web address | web/src/page.test.ts | 12   |
        | The web code names no full web address | web/src/page.test.ts | 40   |
        | Every source file starts with a header | src/totals.ts        | 1    |
      And the run has 1 green attempt

    @ac-4
    Scenario: The full test suite starts once Green's fix passes the checks
      Given Green's commit puts a full web address in "web/src/page.test.ts"
      And Green's agent fixes every violation in a second commit once it's told of them
      And every scenario and unit test passes on the second commit
      When the cell runs green once
      Then the project-wide checks failed on Green's first commit and then passed on its second
      And the full test suite ran on the second commit alone
      And green attempt 1 ends as passed

    @ac-4
    Scenario: An attempt whose agent leaves the violation as it is ends as failed, with the violation as its reason
      Given Green's commit puts a full web address on line 12 of "web/src/page.test.ts"
      And Green's agent commits nothing more once it's told of the violation
      When the cell runs green once
      Then green attempt 1 ends as failed
      And its failure reason names the rule "The web code names no full web address", the file "web/src/page.test.ts" and line 12

    @ac-4
    Scenario: A check that breaks without naming a violation goes back to Green with its rule and its output
      Given the command "npm run check:header" exits with an error and prints "header template not found"
      And Green's agent commits nothing more once it's told of the failure
      When the cell runs green once
      Then Green's agent was told in green attempt 1 that the check "Every source file starts with a header" failed, with "header template not found"
      And the full test suite never started

    @ac-4
    Scenario: The factory's own check reports a full web address in a page test by rule, file and line
      Given a scratch copy of the factory's own repo
      And Green's commit in the scratch copy puts "https://github.com/acme/widgets/issues/1" on line 3 of the new file "web/src/scratch.test.ts"
      When the cell runs the scratch copy's project-wide checks on Green's commit
      Then the no-full-web-address rule is reported broken in "web/src/scratch.test.ts" at line 3

  Rule: Once every project-wide check passes, the full test suite runs as before and decides the attempt

    @ac-5
    Scenario Outline: The full test suite in the cell decides the attempt after the checks pass
      Given Green's commit breaks no project-wide rule
      And the full test suite <suite> on Green's commit
      When the cell runs green once
      Then every project-wide check passed on Green's commit before the full test suite started
      And the full test suite ran on Green's commit
      And green attempt 1 ends as <result>

      Examples:
        | suite  | result |
        | passes | passed |
        | fails  | failed |

    @ac-5
    Scenario Outline: The full test suite in CI decides the attempt after the checks pass
      Given the repo's Definition of Done names the CI check "ci"
      And Green's commit breaks no project-wide rule
      And the check "ci" <suite> on Green's commit
      When the cell runs green once
      Then every project-wide check passed on Green's commit before Green's gate pushed it
      And green attempt 1 ends as <result>

      Examples:
        | suite  | result |
        | passes | passed |
        | fails  | failed |

  Rule: The green attempt's stage record shows how the project-wide checks went and how long they took

    @ac-6
    Scenario: Checks that passed are on the record with the time they took
      Given Green's commit breaks no project-wide rule
      And the project-wide checks take 4 seconds on the fake clock
      When the cell runs green once
      Then the green attempt's stage record says the project-wide checks passed
      And the green attempt's stage record says they took 4 seconds

    @ac-6
    Scenario: Checks that failed are on the record with the time they took
      Given Green's commit puts a full web address in "web/src/page.test.ts"
      And Green's agent commits nothing more once it's told of the violation
      And the project-wide checks take 4 seconds on the fake clock
      When the cell runs green once
      Then the green attempt's stage record says the project-wide checks failed
      And the green attempt's stage record says they took 4 seconds

    @ac-6
    Scenario: A failure that Green fixed in the same attempt stays on the record beside the pass
      Given Green's commit puts a full web address in "web/src/page.test.ts"
      And Green's agent fixes every violation in a second commit once it's told of them
      And the project-wide checks take 4 seconds on the fake clock the first time and 3 seconds the second
      When the cell runs green once
      Then the green attempt's stage record lists these runs of the project-wide checks, in order:
        | result | seconds |
        | failed | 4       |
        | passed | 3       |

    @ac-6 @db
    Scenario: The Retro can read how the checks went
      Given a closed item whose green attempt 1 recorded a failed run of the project-wide checks that took 4 seconds, then a passed run that took 3 seconds
      When the factory gathers the run's records for the item's Retro
      Then the record of green attempt 1 says the project-wide checks failed after 4 seconds and then passed after 3 seconds
