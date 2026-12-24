@pbi-1074
Feature: Address and PR review run the Definition of Done lines that name no CI check before they push, so a prose-lint failure doesn't wait on a full CI run
  Today, when the PR addresser commits a fix at address or during PR review, the stage pushes that commit and
  waits on CI. A Definition of Done line with a `run:` command and no `ci:` check, such as this repo's prose
  lint, is only run by the Definition of Done check later. A fix that breaks the prose lint is found out only
  after a full CI run, and often a whole claim later.
  With this item, before address or PR review pushes the PR addresser's commit, the cell runs, at that commit,
  every Definition of Done line that has a `run:` command and names no CI check. When one of those lines fails,
  the stage doesn't push the commit. The failed line, with what its command printed, goes back to the PR
  addresser as a finding in the same attempt, and the addresser commits again. When its next commit passes
  every such line, the stage pushes that commit and waits on CI as it does today. The PR addresser gets a failed
  line at most 2 times in one attempt. When its commit after that still fails, nothing is pushed and the attempt
  ends as failed, with the failed line and what its command printed as the reason. The stage's own retries and
  its question to the owner then apply as they do today. A line that names a CI check,
  such as `ci: ci`, isn't run in the cell before the push: CI judges it on the pushed commit, as today.
  A commit "pushed" is one the item's branch on GitHub holds. A line "fails" when its command exits non-zero.
  These scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host and a fake
  clock. The repo's commands leave a mark in the checkout when they run, so a scenario can tell which commands
  the cell ran, at which commit, and whether before or after a push.

  Background:
    Given a run for item 482 whose PR is in review
    And the item's PR 57 is open at commit "c0ffee1"
    And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
    And the repo's Definition of Done line 2 is "Prose rules hold. `run: node scripts/prose-lint.mjs $(git ls-files '*.md' '*.html')`"
    And CI passes on every commit unless a scenario says otherwise

  Rule: At address, a commit that fails a Definition of Done line naming no CI check isn't pushed, and the failed line goes back to the PR addresser as a finding in the same attempt

    Background:
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address

    @ac-1
    Scenario: A fix that fails the prose lint isn't pushed, and the PR addresser gets the failed line in the same attempt
      Given the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1, printing "README.md:3 says \"PBI 376\" where it should say \"#376\""
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the cell ran line 2's command at "f1x0001" before address pushed anything
      And address didn't push "f1x0001" on its own
      And the PR addresser ran 2 times in address's first attempt
      And the PR addresser's second brief names Definition of Done line 2 as a finding
      And the PR addresser's second brief holds "README.md:3 says \"PBI 376\" where it should say \"#376\""

    @ac-1
    Scenario: The failed line doesn't use up an address attempt or ask the owner anything
      Given the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then address ran 1 attempt
      And no address attempt ended as failed
      And the owner is asked no question
      And the item doesn't move to Failed

    @ac-1
    Scenario: A second fix that also fails the line isn't pushed either, and the line goes back to the PR addresser again
      Given the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command fails at "f1x0002" with exit code 1, printing "docs/notes.md:9 uses a closing word before an issue number"
      And given the failed line again, the PR addresser commits "f1x0003" on top of "f1x0002"
      And line 2's command passes at "f1x0003"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the item's branch on GitHub never had "f1x0001" or "f1x0002" as its head
      And the PR addresser ran 3 times in address's first attempt
      And the PR addresser's third brief holds "docs/notes.md:9 uses a closing word before an issue number"

    @ac-1
    Scenario: The finding names the failed line and not a line that passed
      Given the repo's Definition of Done line 3 is "Types check. `run: npm run typecheck`"
      And the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And line 3's command passes at "f1x0001"
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the PR addresser's second brief names Definition of Done line 2 as a finding
      And the PR addresser's second brief doesn't name Definition of Done line 3 as a finding

    @ac-1
    Scenario: A third fix that still fails the line isn't pushed, and address's attempt ends as failed with the failed line as its reason
      Given the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command fails at "f1x0002" with exit code 1
      And given the failed line again, the PR addresser commits "f1x0003" on top of "f1x0002"
      And line 2's command fails at "f1x0003" with exit code 1, printing "docs/notes.md:9 uses a closing word before an issue number"
      When the next claim's cell runs from address
      Then the item's branch on GitHub never had "f1x0001", "f1x0002" or "f1x0003" as its head
      And the PR addresser ran 3 times in address's first attempt
      And address attempt 1 ended as failed
      And the failure reason of address attempt 1 contains "Prose rules hold"
      And the failure reason of address attempt 1 contains "docs/notes.md:9 uses a closing word before an issue number"
      And address attempt 1 counts against the address stage's retries

  Rule: During PR review, the PR addresser's fix that fails a Definition of Done line naming no CI check isn't pushed, and the failed line goes back to the PR addresser as a finding

    Background:
      Given the run resumes from "pr-review"
      And the PR reviewer finds "Rename this variable." on its first review

    @ac-2
    Scenario: The PR addresser's fix that fails the prose lint isn't pushed, and the PR addresser gets the failed line
      Given the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1, printing "README.md:3 says \"PBI 376\" where it should say \"#376\""
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the PR reviewer finds nothing on its next review
      When the next claim's cell runs from pr-review
      Then the cell ran line 2's command at "f1x0001" before pr-review pushed anything
      And pr-review didn't push "f1x0001" on its own
      And the PR addresser ran 2 times before the PR reviewer's second review
      And the PR addresser's second brief names Definition of Done line 2 as a finding
      And the PR addresser's second brief holds "README.md:3 says \"PBI 376\" where it should say \"#376\""

    @ac-2
    Scenario: The PR reviewer never reviews a fix that failed the line
      Given the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the PR reviewer finds nothing on its next review
      When the next claim's cell runs from pr-review
      Then the PR reviewer never reviewed "f1x0001" as the PR's head
      And the PR reviewer's second brief names "f1x0002" as the head to review

    @ac-2
    Scenario: The failed line doesn't use up a PR review round or ask the owner anything
      Given the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the PR reviewer finds nothing on its next review
      When the next claim's cell runs from pr-review
      Then the PR reviewer ran 2 times
      And no pr-review attempt ended as failed
      And the owner is asked no question
      And the item doesn't move to NeedsInput

    @ac-2
    Scenario: A third fix that still fails the line isn't pushed, and pr-review's attempt ends as failed with the failed line as its reason
      Given the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command fails at "f1x0002" with exit code 1
      And given the failed line again, the PR addresser commits "f1x0003" on top of "f1x0002"
      And line 2's command fails at "f1x0003" with exit code 1, printing "docs/notes.md:9 uses a closing word before an issue number"
      When the next claim's cell runs from pr-review
      Then the item's branch on GitHub never had "f1x0001", "f1x0002" or "f1x0003" as its head
      And the PR addresser ran 3 times in pr-review's first attempt
      And the PR reviewer ran 1 time in pr-review's first attempt
      And pr-review attempt 1 ended as failed
      And the failure reason of pr-review attempt 1 contains "Prose rules hold"
      And the failure reason of pr-review attempt 1 contains "docs/notes.md:9 uses a closing word before an issue number"
      And pr-review attempt 1 counts against the pr-review stage's retries

  Rule: A commit that passes every Definition of Done line naming no CI check is pushed, and the stage waits on CI as today

    @ac-3
    Scenario: At address, the PR addresser's next commit that passes the line is pushed, and address waits on CI for it
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the check "ci" is still running on "f1x0002" when address reads CI on it
      When the next claim's cell runs from address
      Then address pushed "f1x0002" to the item's branch
      And the cell ran line 2's command at "f1x0002" before address pushed it
      And the factory read CI on "f1x0002"
      And the cell ended its claim while CI on "f1x0002" was still running
      And the item moves to Queued
      And the item's run resumes from "address"

    @ac-3
    Scenario: At address, a first fix that passes the line is pushed after the line ran at it
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command passes at "f1x0001"
      And the check "ci" is still running on "f1x0001" when address reads CI on it
      When the next claim's cell runs from address
      Then the cell ran line 2's command once at "f1x0001" before address pushed it
      And address pushed "f1x0001" to the item's branch
      And the PR addresser ran 1 time
      And the cell ended its claim while CI on "f1x0001" was still running

    @ac-3
    Scenario: During PR review, the PR addresser's next commit that passes the line is pushed, and pr-review waits on CI for it
      Given the run resumes from "pr-review"
      And the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And the check "ci" is still running on "f1x0002" when pr-review reads CI on it
      When the next claim's cell runs from pr-review
      Then pr-review pushed "f1x0002" to the item's branch
      And the cell ran line 2's command at "f1x0002" before pr-review pushed it
      And the cell ended its claim while CI on "f1x0002" was still running
      And the item moves to Queued
      And the item's run resumes from "pr-review"
      And the PR reviewer never reviewed the PR addresser's fix

    @ac-3
    Scenario: During PR review, a pushed commit whose CI passes goes on to the PR reviewer's next review
      Given the run resumes from "pr-review"
      And the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 2's command fails at "f1x0001" with exit code 1
      And given the failed line, the PR addresser commits "f1x0002" on top of "f1x0001"
      And line 2's command passes at "f1x0002"
      And CI reports the check "ci" passed on "f1x0002" at "https://github.com/acme/widgets/actions/runs/7501"
      And the PR reviewer finds nothing on its next review
      When the next claim's cell runs from pr-review
      Then pr-review pushed "f1x0002" to the item's branch
      And the factory read CI on "f1x0002" before the PR reviewer's second review
      And the PR reviewer reviewed "f1x0002"
      And the item moves to InReview

  Rule: A Definition of Done line that names a CI check isn't run in the cell before the push, and CI judges it as today

    @ac-4
    Scenario: At address, only the line that names no CI check runs before the push
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 2's command passes at "f1x0001"
      And the check "ci" is still running on "f1x0001" when address reads CI on it
      When the next claim's cell runs from address
      Then the cell ran line 2's command at "f1x0001" before address pushed it
      And the cell didn't run "npm test" at "f1x0001"

    @ac-4
    Scenario: During PR review, only the line that names no CI check runs before the push
      Given the run resumes from "pr-review"
      And the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 2's command passes at "f1x0001"
      And the check "ci" is still running on "f1x0001" when pr-review reads CI on it
      When the next claim's cell runs from pr-review
      Then the cell ran line 2's command at "f1x0001" before pr-review pushed it
      And the cell didn't run "npm test" at "f1x0001"

    @ac-4 @regression
    Scenario: At address, a line that names a CI check is never run in the cell, even when its command would fail there
      Given the repo's Definition of Done has only line 1, "Tests pass. `run: npm test` `ci: ci`"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser fixes the person's thread with the commit "f1x0001"
      And line 1's command fails in the checkout with exit code 1
      And the check "ci" is still running on "f1x0001" when address reads CI on it
      When the next claim's cell runs from address
      Then address pushed "f1x0001" to the item's branch
      And the cell didn't run "npm test" at "f1x0001"
      And the PR addresser ran 1 time

    @ac-4 @regression
    Scenario: During PR review, a line that names a CI check is never run in the cell, even when its command would fail there
      Given the repo's Definition of Done has only line 1, "Tests pass. `run: npm test` `ci: ci`"
      And the run resumes from "pr-review"
      And the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser fixes "Rename this variable." with the commit "f1x0001"
      And line 1's command fails in the checkout with exit code 1
      And the check "ci" is still running on "f1x0001" when pr-review reads CI on it
      When the next claim's cell runs from pr-review
      Then pr-review pushed "f1x0001" to the item's branch
      And the cell didn't run "npm test" at "f1x0001"
      And the PR addresser ran 1 time

    @ac-4 @regression
    Scenario: CI failing the line that names a CI check on address's pushed commit sends the item back to Green, as today
      Given the repo's Definition of Done has only line 1, "Tests pass. `run: npm test` `ci: ci`"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "f1x0001" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "f1x0001" at "https://github.com/acme/widgets/actions/runs/7601", failing the test "parses the config"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And the next claim's first stages, in order, were:
        | stage   |
        | address |
        | green   |
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7601"
