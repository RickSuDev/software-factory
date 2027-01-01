@pbi-652
Feature: The repo tells whoever writes code that the docs change in the same commit as the behaviour, and a guard test keeps that guidance
  Commits keep changing behaviour and leaving the spec or the Phase 0 plan doc describing the old one. The
  Definition of Done check finds it late, and each time costs another attempt and another CI run for a docs-only
  commit. Nothing in the repo tells the agent writing the code to change the docs with it.
  With this item, `CLAUDE.md` has a section headed `## Docs move with behaviour`, and the pull request template has
  a checkbox for the same rule. A guard test in the unit suite fails when either is missing.
  "The docs guidance section" is the text of `CLAUDE.md` from the heading `## Docs move with behaviour` to the next
  heading of the same level or higher, or to the end of the file.
  "The docs checkbox line" is, word for word:
  `- [ ] If this changes behaviour, the spec and Phase 0 plan doc are updated in this same commit.`
  "The docs guidance guard" is the new guard test. The scenarios where something is missing run it over a scratch
  folder that holds copies of `CLAUDE.md` and `.github/pull_request_template.md`, so the repo's own files never change.

  Rule: CLAUDE.md has a section on moving the docs with the behaviour

    @ac-1
    Scenario: CLAUDE.md has the docs guidance section
      When the repo's "CLAUDE.md" is read for its docs guidance
      Then exactly one of its headings is "## Docs move with behaviour"
      And there is text under that heading

  Rule: A commit that changes observable behaviour updates the spec and the Phase 0 plan doc in that same commit

    @ac-2
    Scenario: The section asks for both documents in the same commit as the behaviour
      When the docs guidance section of the repo's "CLAUDE.md" is read
      Then it says that a commit that changes observable behaviour must update the docs in that same commit
      And it says that this covers every passage that describes the behaviour
      And it names both the spec and the Phase 0 plan doc as the docs to update

    @ac-2
    Scenario Outline: The section says what counts as observable behaviour
      When the docs guidance section of the repo's "CLAUDE.md" is read
      Then it lists "<kind>" as observable behaviour

      Examples:
        | kind           |
        | engine logic   |
        | clamps         |
        | defaults       |
        | thresholds     |
        | state handling |

    @ac-2
    Scenario: The section asks for a search of both documents before the commit
      When the docs guidance section of the repo's "CLAUDE.md" is read
      Then it says to search the spec and the Phase 0 plan doc, before committing, for the changed function, field or concept
      And it says to correct any passage that no longer matches

  Rule: A docs-only commit afterwards doesn't make up for a behaviour change without its docs

    @ac-3
    Scenario: The section turns down a follow-up docs-only commit
      When the docs guidance section of the repo's "CLAUDE.md" is read
      Then it says that a follow-up docs-only commit is not an acceptable substitute

  Rule: The section shows what goes wrong with a real example

    @ac-4
    Scenario: The section gives the future-since clamp as its example
      When the docs guidance section of the repo's "CLAUDE.md" is read
      Then it names commit "8567cd8" and the future-`since` clamp together as its example
      And it says that the commit changed behaviour without updating the docs

  Rule: The pull request template asks whether the docs moved with the behaviour

    @ac-5
    Scenario: The template has the docs checkbox line, not yet ticked
      When the repo's ".github/pull_request_template.md" is read
      Then exactly one of its lines is "- [ ] If this changes behaviour, the spec and Phase 0 plan doc are updated in this same commit."

  Rule: The guard fails when CLAUDE.md lacks the section, and says so

    @ac-6
    Scenario Outline: The guard fails when <what is wrong>
      Given a scratch folder whose CLAUDE.md has the docs guidance section and whose template has the docs checkbox line
      And in the scratch folder <what is wrong>
      When the docs guidance guard runs over the scratch folder
      Then the docs guidance guard fails
      And its failure names "CLAUDE.md" and "## Docs move with behaviour"

      Examples:
        | what is wrong                                                |
        | CLAUDE.md has no docs guidance section                       |
        | CLAUDE.md has the section's text but not its heading         |
        | CLAUDE.md names the heading only in the middle of a sentence |
        | CLAUDE.md doesn't exist                                      |

  Rule: The guard fails when the pull request template lacks the checkbox line, and says so

    @ac-7
    Scenario Outline: The guard fails when <what is wrong>
      Given a scratch folder whose CLAUDE.md has the docs guidance section and whose template has the docs checkbox line
      And in the scratch folder <what is wrong>
      When the docs guidance guard runs over the scratch folder
      Then the docs guidance guard fails
      And its failure names ".github/pull_request_template.md" and the docs checkbox line

      Examples:
        | what is wrong                                             |
        | the template has no docs checkbox line                    |
        | the template has the line's words but no checkbox         |
        | the template's docs checkbox line leaves out the plan doc |
        | the template doesn't exist                                |

  Rule: The guard is part of the unit suite and passes with both files in place

    @ac-8
    Scenario: The guard passes over the repo as part of the unit suite
      Given the test files that "npm test" runs
      When the docs guidance guard among them runs over the repo
      Then the docs guidance guard passes
      And it ran at least one test and skipped none

    @ac-8
    Scenario: The guard passes when other text surrounds the section and the checkbox line
      Given a scratch folder whose CLAUDE.md has the docs guidance section and whose template has the docs checkbox line
      And in the scratch folder both files have other sections and lines before and after the guidance
      When the docs guidance guard runs over the scratch folder
      Then the docs guidance guard passes
