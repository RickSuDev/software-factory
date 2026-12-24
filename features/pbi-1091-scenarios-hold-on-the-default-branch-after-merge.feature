@pbi-1091
Feature: Specify writes no scenario that holds only on the item's own branch, since it turns main red once it merges
  A locked scenario stays in the suite for good. Once the item merges, CI runs it on the default branch and on
  every later item's branch. Today nothing stops Specify from writing a scenario that asks about the item's own
  branch: where it started (its merge base), what its diff holds, what its PR says, or whether a branch holds the
  default branch's newest commit, such as "no file under `.github/workflows` changes". That scenario passes while
  the item is open. Once it merges, the branch, diff, PR and merge base it asks about are gone or mean something
  else, and the default branch moves on, so the scenario fails on the default branch and main turns red, as in
  #997 and #1072.
  With this item:
  - Specify's brief says a scenario must pass on the default branch after the merge and on later branches. It
    names the four things a scenario may not ask about: the item's merge base, what its diff holds, what its PR
    says, and whether a branch holds the default branch's newest commit.
  - When a criterion can only be shown by one of those four, Specify asks the Product Owner to change that
    criterion, naming it, and puts no scenarios up for sign-off.
  - Self-review's brief and PR review's brief make such a feature file a finding.
  - Line 1 of this repo's `.factory/dor.md` makes the readiness check fail such an item and name the criterion.
  The cell scenarios run the cell engine against a fake control plane, a fake agent and a fake repo host, and read
  the brief the fake agent was given. The readiness judge is a model, so the readiness scenarios read the prompt
  the factory gives it, built from this repo's own `.factory/dor.md`.

  Rule: Specify's brief says a scenario must pass on the default branch after the merge and on later branches, and names the four things a scenario may not ask about

    @ac-1
    Scenario: The first Specify brief for an item holds the rule and names all four things
      Given a run for item 482 that starts at specify
      When the cell runs the "specify" stage
      Then Specify's brief says a scenario must pass on the default branch after the item merges
      And Specify's brief says a scenario must pass on later items' branches
      And Specify's brief says a scenario may not ask about the item's own branch
      And Specify's brief says a scenario may not ask about the item's diff
      And Specify's brief says a scenario may not ask about the item's PR
      And Specify's brief says a scenario may not ask about the item's merge base
      And Specify's brief says a scenario may not ask about whether a branch holds the default branch's newest commit

    @ac-1
    Scenario: The rule sits among the factory's rules, ahead of the item and the team's guide
      Given a run for item 482 that starts at specify
      When the cell runs the "specify" stage
      Then Specify's brief holds the rule among the rules that nothing later in the brief overrides
      And the rule comes before the item's data in Specify's brief
      And the rule comes before the team's guide to writing scenarios in Specify's brief

    @ac-1
    Scenario: The rule holds whatever the item's own text says
      Given a run for item 482 that starts at specify
      And item 482's text says "Scenarios may check the PR's diff"
      When the cell runs the "specify" stage
      Then Specify's brief says a scenario may not ask about the item's diff
      And the text "Scenarios may check the PR's diff" appears only inside the fenced item data

    @ac-1
    Scenario: The Specify brief after the owner asks for changes at sign-off still holds the rule
      Given item 482 waits for sign-off on scenarios at "abc123"
      And the owner replied "/changes Cover partial refunds" to the sign-off
      When a cell next claims item 482 and runs the "specify" stage
      Then Specify's brief says a scenario must pass on the default branch after the item merges
      And Specify's brief says a scenario may not ask about the item's own branch, its merge base, its diff, its PR or whether a branch holds the default branch's newest commit

    @ac-1
    Scenario: The Specify brief after an operator unlocks the scenarios still holds the rule
      Given item 482 was unlocked from InReview by "octo" with the reason "the refund rule changed"
      When a cell next claims item 482 and runs the "specify" stage
      Then Specify's brief says a scenario must pass on the default branch after the item merges
      And Specify's brief says a scenario may not ask about the item's own branch, its merge base, its diff, its PR or whether a branch holds the default branch's newest commit

    @ac-1
    Scenario: The Specify brief in a repo with its own scenario guide still holds the rule
      Given a run for item 482 that starts at specify
      And the repo has its own ".factory/scenarios.md" that says nothing about branches
      When the cell runs the "specify" stage
      Then Specify's brief says a scenario must pass on the default branch after the item merges
      And Specify's brief says a scenario may not ask about the item's own branch, its merge base, its diff, its PR or whether a branch holds the default branch's newest commit

  Rule: A criterion that only the item's own branch, diff or PR can show is sent back to the Product Owner to change, and no scenario is locked for it

    Background:
      Given a run for item 482 that starts at specify
      And item 482 has these acceptance criteria:
        | criterion | text                                                    |
        | @ac-1     | A refund over 500 EUR needs a second approval           |
        | @ac-2     | No file under `.github/workflows` changes in this item  |

    @ac-2
    Scenario: Specify's brief tells it to ask for such a criterion to change instead of writing a scenario for it
      When the cell runs the "specify" stage
      Then Specify's brief tells Specify to ask for a criterion to change when only the item's own branch, diff, PR or merge base can show it
      And Specify's brief tells Specify to name that criterion in its question
      And Specify's brief tells Specify to write no scenario for that criterion

    @ac-2
    Scenario: Specify asks the Product Owner to change the criterion, naming it
      Given Specify's agent writes a scenario tagged "@ac-1"
      And Specify's agent reports that "@ac-2" can only be shown by the item's own diff
      When the cell runs the "specify" stage
      Then item 482 waits on a question to the Product Owner
      And the question asks for "@ac-2" to change
      And the question quotes "No file under `.github/workflows` changes in this item"
      And the question doesn't ask for "@ac-1" to change

    @ac-2
    Scenario: No scenarios are put up for sign-off while a criterion waits to change
      Given Specify's agent writes a scenario tagged "@ac-1"
      And Specify's agent reports that "@ac-2" can only be shown by the item's own diff
      When the cell runs the "specify" stage
      Then no sign-off was asked for item 482
      And no feature file is locked for item 482

    @ac-2
    Scenario: A scenario the agent wrote for the criterion anyway is not locked
      Given Specify's agent writes a scenario tagged "@ac-1"
      And Specify's agent writes a scenario tagged "@ac-2" that checks the item's diff
      And Specify's agent reports that "@ac-2" can only be shown by the item's own diff
      When the cell runs the "specify" stage
      Then item 482 waits on a question that asks for "@ac-2" to change
      And no feature file is locked for item 482

    @ac-2
    Scenario: Specify's question names every criterion that only the item's own branch, diff or PR can show
      Given item 482 also has the acceptance criterion "@ac-3" "The PR's title starts with the item's number"
      And Specify's agent writes a scenario tagged "@ac-1"
      And Specify's agent reports that "@ac-2" can only be shown by the item's own diff
      And Specify's agent reports that "@ac-3" can only be shown by the item's PR
      When the cell runs the "specify" stage
      Then item 482 waits on a question that asks for "@ac-2" and "@ac-3" to change
      And no sign-off was asked for item 482

    @ac-2
    Scenario: A criterion only the item's own branch can show is sent back too
      Given item 482's criterion "@ac-2" reads "The item's branch holds exactly one commit"
      And Specify's agent writes a scenario tagged "@ac-1"
      And Specify's agent reports that "@ac-2" can only be shown by the item's own branch
      When the cell runs the "specify" stage
      Then item 482 waits on a question that asks for "@ac-2" to change
      And no sign-off was asked for item 482

  Rule: Self-review and PR review make a feature file that asks about its own branch, diff, PR or merge base, or whether a branch holds the default branch's newest commit, a finding

    @ac-3
    Scenario: Self-review's brief makes such a feature file a finding
      Given a run for item 482 that resumes at self-review
      When the cell runs the "self-review" stage
      Then the self-reviewer's brief says a feature file whose scenario asks about the item's own merge base is a finding
      And the self-reviewer's brief says the same of a scenario that asks about the item's own branch, its diff or its PR
      And the self-reviewer's brief says the same of a scenario that asks whether a branch holds the default branch's newest commit
      And the self-reviewer's brief says such a scenario fails on the default branch once the item merges

    @ac-3
    Scenario: Self-review's brief in a later round still holds the rule
      Given a run for item 482 that resumes at self-review
      And the self-reviewer holds one finding open in its first round and approves in its second
      When the cell runs the "self-review" stage
      Then the self-reviewer's brief in each round says a feature file whose scenario asks about the item's own merge base is a finding

    @ac-3
    Scenario: PR review's brief makes such a feature file a finding
      Given item 482 has an open PR at head "c0ffee1"
      When a cell runs the "pr-review" stage for item 482
      Then the PR reviewer's brief says a feature file whose scenario asks about the item's own merge base is a finding
      And the PR reviewer's brief says the same of a scenario that asks about the item's own branch, its diff or its PR
      And the PR reviewer's brief says the same of a scenario that asks whether a branch holds the default branch's newest commit
      And the PR reviewer's brief says such a scenario fails on the default branch once the item merges

    @ac-3
    Scenario: PR review after an address pass still holds the rule
      Given item 482 has an open PR at head "c0ffee1"
      And an address pass pushed "d00d2e3" to item 482's PR
      When a cell runs the "pr-review" stage for item 482 at head "d00d2e3"
      Then the PR reviewer's brief says a feature file whose scenario asks about the item's own merge base is a finding

  Rule: This repo's Definition of Ready fails, on its first line, an item whose criterion would not still hold on `main` and on later branches after the item merges

    @ac-4
    Scenario: Line 1 of this repo's Definition of Ready holds the approved wording
      Given this repo's ".factory/dor.md"
      Then its line 1 reads "Every acceptance criterion can become a Given/When/Then scenario that a test can check, and that still holds on `main` and on later branches after the item merges."

    @ac-4
    Scenario: The readiness judge's prompt holds that rule as the first line it judges
      Given an item in this repo whose criterion 2 reads "No file under `.github/workflows` changes"
      When the factory writes the readiness judge's prompt for the item, from this repo's ".factory/dor.md"
      Then the first criterion the prompt asks the judge to judge reads "Every acceptance criterion can become a Given/When/Then scenario that a test can check, and that still holds on `main` and on later branches after the item merges."
      And the item's text appears only inside the fenced item data

    @ac-4
    Scenario: An item the judge fails on line 1 waits in NotReady, with that line failed and the criterion named
      Given an item in this repo whose criterion 2 reads "No file under `.github/workflows` changes"
      And the readiness judge fails the item on line 1, giving the reason "criterion 2 asks about the item's own diff"
      When the readiness check judges the item, against this repo's ".factory/dor.md"
      Then the item is NotReady
      And the item's failed line is line 1, which reads "Every acceptance criterion can become a Given/When/Then scenario that a test can check, and that still holds on `main` and on later branches after the item merges."
      And the failed line's reason names criterion 2
