@pbi-553
Feature: The address prompt reminds the agent to make the spec and plan updates the Definition of Done requires
  The PR addresser once fixed the code a reviewer asked about and left the spec and the plan as they were. The
  Definition of Done check failed for that, and a second address attempt did nothing but change docs.
  With this item, the prompt of every address attempt reminds the agent that, before it finishes, it must make the doc
  updates the Definition of Done requires, in the same attempt as the code fix. Nothing else about address changes.
  The "PR addresser" is the agent address runs, and its "brief" is the whole prompt the factory gives it. The
  "reminder" is an instruction in the brief's own words: a review comment, the item's text, or a failed line carried
  from an earlier attempt never counts as one, even when it mentions the spec. The scenarios hold the reminder to what
  it tells the agent, not to exact wording.
  Every scenario runs the cell engine against a fake control plane, a fake agent, a fake judge and a fake repo host,
  so cells run them all.

  Rule: The first address attempt's brief holds the reminder, before any Definition of Done check has failed

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread with a new commit
      And the PR reviewer finds nothing on its first review

    @ac-1
    Scenario: The first attempt's brief asks for the doc updates before the agent finishes
      When the cell runs
      Then the reminder in address's first attempt tells the PR addresser to make every doc update the Definition of Done requires before it finishes

    @ac-3
    Scenario: The reminder names the spec and the plan, to be updated along with the code fix
      When the cell runs
      Then the reminder in address's first attempt names both the spec and the plan as docs to update
      And the reminder in address's first attempt tells the PR addresser to update them in the same attempt as the code fix

    @ac-3
    Scenario: The reminder asks for the parts of the docs that cover the changed behaviour
      When the cell runs
      Then the reminder in address's first attempt tells the PR addresser to update the parts of the spec and the plan that cover the behaviour it changed

  Rule: Every later address attempt's brief holds the same reminder

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And CI passes on every commit unless a scenario says otherwise
      And the repo's Definition of Done has these lines:
        | line | text                                               |
        | 1    | Tests pass. `run: npm test`                        |
        | 3    | The spec describes any behaviour this change adds. |
      And line 1's command passes in the checkout
      And address may retry 2 times
      And address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And the PR addresser commits a change that leaves the spec as it was, each time it runs
      And on every ask about line 3 the judge answers "failed" with the reason "the spec still doesn't mention the retry"

    @ac-2
    Scenario Outline: The <nth> attempt's brief holds the reminder the first attempt's brief held
      Given "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      When the cell runs
      Then the reminder in address's <nth> attempt tells the PR addresser to make every doc update the Definition of Done requires before it finishes
      And the reminder in address's <nth> attempt has the same words as in address's first attempt

      Examples:
        | nth    |
        | second |
        | third  |

    @ac-2
    Scenario: A later attempt with only a failed line to work on, and no review comment, still gets the reminder
      Given no trusted review text waits on the run's PR 57
      When the cell runs
      Then the reminder in address's second attempt tells the PR addresser to make every doc update the Definition of Done requires before it finishes
      And the reminder in address's second attempt names both the spec and the plan as docs to update

  Rule: What address takes in, what it does with the answer and where the item goes next stay as they were

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer finds nothing on its first review

    @ac-4 @regression
    Scenario: A code fix still resolves its thread and takes the item through PR review to InReview
      Given "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the address stage's last attempt ends passed
      And the factory resolved the thread "Why not use the tax table?"
      And the cell ran these stages, in order:
        | stage     |
        | address   |
        | pr-review |
      And the owner is asked no question
      And the item moves to InReview

    @ac-4 @regression
    Scenario: A reply with no change to the code or the docs still passes address
      Given "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser replies "The tax table has no rate for this region, so the flat rate stays." on that thread, with no code change
      When the cell runs
      Then the address stage's last attempt ends passed
      And the factory posted the reply "The tax table has no rate for this region, so the flat rate stays." in the thread "Why not use the tax table?"
      And the factory resolved the thread "Why not use the tax table?" after posting that reply
      And the item moves to InReview

    @ac-4 @regression
    Scenario: Address with nothing to answer still runs no PR addresser and goes on to PR review
      Given no trusted review text waits on the run's PR 57
      When the cell runs
      Then the PR addresser never ran
      And the address stage's last attempt ends passed
      And the cell ran these stages, in order:
        | stage     |
        | address   |
        | pr-review |
      And the item moves to InReview
