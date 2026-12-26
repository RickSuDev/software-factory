@pbi-980
Feature: Address runs the PR addresser on a Definition of Done line it carries, and never passes with that line unread
  A Definition of Done line with no command and no CI check is judged: the cell asks the judge whether the branch
  meets it, and asks once more before the line counts as failed (#382). When an address attempt fails on such a
  line and address has retries left, the next attempt carries the line's finding, with the judge's answers.
  Today, when that next attempt finds no trusted review comment and no merge conflict, it runs no agent. It says
  the findings it carried went unread, and it can still pass, so the line nobody worked on reaches PR review.
  With this item, an address attempt that carries a failed line runs the PR addresser on it even when no trusted
  review comment waits. The PR addresser's brief holds the line's finding and the judge's answers. The attempt
  passes only when the Definition of Done check at its head passes every line that failed. If that check still
  fails the line, the attempt fails with the finding. When address has no retries left, the item moves to
  NeedsInput with a question that quotes the line and the judge's answers. An address attempt with no trusted
  review text, no merge conflict and nothing carried still passes with no agent run, as #258 set.
  Every scenario runs the cell engine against a fake control plane, a fake agent, a fake judge and a fake repo
  host, so cells run them all. The fake judge answers each ask with the replies a scenario gives it, in order.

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

  Rule: An address attempt that carries a failed judged line runs the PR addresser with that line's finding and the judge's answers

    Background:
      Given address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And no trusted review text waits on the run's PR 57

    @ac-1
    Scenario: The next attempt runs the PR addresser even though no trusted review comment waits
      Given the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser ran in address's second attempt

    @ac-1
    Scenario: The PR addresser's brief names the failed line and quotes both of the judge's answers
      Given the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser's brief in address's second attempt names Definition of Done line 3 as a finding
      And the PR addresser's brief in address's second attempt holds "the spec doesn't mention the retry"
      And the PR addresser's brief in address's second attempt holds "section 11 still describes one ask"

    @ac-1
    Scenario: The brief names only the line that failed, not a line that passed
      Given the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser's brief in address's second attempt names Definition of Done line 3 as a finding
      And the PR addresser's brief in address's second attempt doesn't name Definition of Done line 1 as a finding

    @ac-1
    Scenario: With no trusted review comment, the PR addresser posts nothing on the PR
      Given the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And no reply is posted on PR 57

  Rule: The attempt doesn't pass while the Definition of Done check at its head still fails a line it carried

    Background:
      Given address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And no trusted review text waits on the run's PR 57

    @ac-2
    Scenario: The line still failing at the attempt's head fails the attempt with that line's finding
      Given the PR addresser commits a change that leaves the spec as it was
      And on every ask about line 3 the judge answers "failed" with the reason "the spec still doesn't mention the retry"
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And address's second attempt ends failed
      And address's second attempt's findings name Definition of Done line 3
      And address's second attempt's findings hold "the spec still doesn't mention the retry"

    @ac-2
    Scenario: An attempt whose PR addresser changes nothing still fails while the line fails
      Given the PR addresser ends its attempt with no commit
      And on every ask about line 3 the judge answers "failed" with the reason "the spec still doesn't mention the retry"
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And address's second attempt ends failed
      And address's second attempt's findings name Definition of Done line 3

    @ac-2
    Scenario: A line that still fails keeps the run from PR review
      Given the PR addresser commits a change that leaves the spec as it was
      And on every ask about line 3 the judge answers "failed" with the reason "the spec still doesn't mention the retry"
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And the PR reviewer never ran
      And the item never moved to InReview

  Rule: The attempt passes once the Definition of Done check at its head passes every line that failed, and the run goes on to PR review

    Background:
      Given address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And no trusted review text waits on the run's PR 57

    @ac-3
    Scenario: The PR addresser's fix passes the line, the attempt passes, and the PR review runs
      Given the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And address's second attempt ends passed
      And the cell ran these stages, in order:
        | stage     |
        | address   |
        | pr-review |
      And the owner is asked no question
      And the item moves to InReview

    @ac-3
    Scenario: The Definition of Done check that passes the line runs at the head the PR addresser pushed
      Given the PR addresser fixes the spec with the commit "f1x0001"
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the cell checked the Definition of Done at "f1x0001" in address's second attempt
      And address's second attempt ends passed
      And the PR reviewer's brief names "f1x0001" as the head to review

    @ac-3
    Scenario: Two carried lines must both pass before the attempt passes
      Given the repo's Definition of Done line 4 is "No secret appears in the diff."
      And address's first attempt also failed on Definition of Done line 4, judged, not run, where the judge answered "failed" with the reason "a token appears in config.yml" both times
      And the PR addresser fixes the spec and removes the token with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the judge answers line 4 "passed" with the reason "the value is a placeholder"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser's brief in address's second attempt names Definition of Done line 3 as a finding
      And the PR addresser's brief in address's second attempt names Definition of Done line 4 as a finding
      And address's second attempt ends passed
      And the item moves to InReview

    @ac-3 @ac-2
    Scenario: One of two carried lines passing isn't enough, so the attempt fails on the other
      Given the repo's Definition of Done line 4 is "No secret appears in the diff."
      And address's first attempt also failed on Definition of Done line 4, judged, not run, where the judge answered "failed" with the reason "a token appears in config.yml" both times
      And the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And on every ask about line 4 the judge answers "failed" with the reason "a token still appears in config.yml"
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And address's second attempt ends failed
      And address's second attempt's findings name Definition of Done line 4
      And address's second attempt's findings don't name Definition of Done line 3

  Rule: With address's retries spent and a carried line still failing, the item moves to NeedsInput on a question that quotes the line and the judge's answers

    Background:
      Given address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"
      And no trusted review text waits on the run's PR 57

    @ac-4
    Scenario: The last attempt still failing the line moves the item to NeedsInput with a question quoting the line and the judge's answers
      Given the PR addresser commits a change that leaves the spec as it was, each time it runs
      And the judge first answers line 3 "failed" with the reason "the spec omits the retry" at every check, then, asked again, answers "failed" with the reason "section 11 describes one ask only"
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And address ran 3 attempts
      And the item moves to NeedsInput
      And the owner's question quotes Definition of Done line 3 "The spec describes any behaviour this change adds."
      And the owner's question holds "the spec omits the retry"
      And the owner's question holds "section 11 describes one ask only"
      And the owner's question says the line was judged, not run

    @ac-4
    Scenario: Every attempt after the first runs the PR addresser before the question is asked
      Given the PR addresser commits a change that leaves the spec as it was, each time it runs
      And on every ask about line 3 the judge answers "failed" with the reason "the spec omits the retry"
      When the cell runs
      Then the PR addresser ran in address's second attempt
      And the PR addresser ran in address's third attempt
      And the item moves to NeedsInput
      And the item never moved to InReview

    @ac-4
    Scenario: A carried line that passes on the last attempt asks the owner nothing
      Given the PR addresser commits a change that leaves the spec as it was, the first time it runs
      And the PR addresser fixes the spec with a new commit, the second time it runs
      And the judge answers line 3 "failed" with the reason "the spec omits the retry" at address's second attempt, and "passed" with the reason "section 11 describes the retry" at its third
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser ran in address's third attempt
      And address's third attempt ends passed
      And the owner is asked no question
      And the item moves to InReview

  Rule: An address attempt with nothing to address and nothing carried still passes with no agent run

    @ac-5 @regression
    Scenario: Address with no review text, no conflict and no carried finding passes without running any agent
      Given no trusted review text waits on the run's PR 57
      And address's attempt carries no finding from an earlier attempt
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the address stage's last attempt ends passed
      And the PR addresser never ran
      And no reply is posted on PR 57
      And the owner is asked no question
      And the item moves to InReview

    @ac-5 @regression
    Scenario: Address with nothing to address and nothing carried goes straight on to PR review
      Given no trusted review text waits on the run's PR 57
      And address's attempt carries no finding from an earlier attempt
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the cell ran these stages, in order:
        | stage     |
        | address   |
        | pr-review |
      And the item doesn't move to NeedsInput
      And the cell ends done

  Rule: An attempt that passes with carried findings never says those findings went unread

    Background:
      Given address's first attempt failed on Definition of Done line 3, judged, not run, where the judge first answered "failed" with the reason "the spec doesn't mention the retry", then, asked again, answered "failed" with the reason "section 11 still describes one ask"

    @ac-6
    Scenario: A passing attempt with no trusted review comment doesn't say its carried findings went unread
      Given no trusted review text waits on the run's PR 57
      And the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then address's second attempt ends passed
      And address's second attempt's message doesn't say "went unread"
      And address's second attempt's message doesn't say "no agent ran"

    @ac-6 @regression
    Scenario: A passing attempt that also answers a trusted comment doesn't say its carried findings went unread
      Given "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread and the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then address's second attempt ends passed
      And address's second attempt's message doesn't say "went unread"

    @ac-6
    Scenario: No message the address stage records while the run passes says the carried findings went unread
      Given no trusted review text waits on the run's PR 57
      And the PR addresser fixes the spec with a new commit
      And the judge answers line 3 "passed" with the reason "section 11 describes the retry"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the item moves to InReview
      And no message the address stage recorded says "went unread"
