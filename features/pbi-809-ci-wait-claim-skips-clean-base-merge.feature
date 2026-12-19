@pbi-809
Feature: A claim that resumes a CI wait reads CI on the commit it waited on, and merges the base only when the PR conflicts with it
  Every claim starts by merging the item's base into its branch. Since #515, a stage that pushes a commit
  while CI on it still runs ends its claim, and the item goes back to Queued at that stage through
  `ci_pending`. When main has moved on in the meantime, the next claim merges the newer base first. CI on
  the waited commit passes, so the claim pushes the merge and waits on CI again, this time on a commit
  nobody asked for. A busy main can keep an item going around this loop and never reaching review.
  With this item, a claim at address or pr-review merges the base only when GitHub reports that the PR
  conflicts with its base, or can't yet say whether it does. When GitHub reports that the PR merges
  cleanly, the claim leaves the branch as it is on GitHub. A claim that resumes a CI wait reads CI on the
  commit it waited on and acts on that result. A pass goes on at that commit, and a failure goes back to Green
  with that commit's failed checks. A claim at address that resumes no CI wait builds the addresser's fix on
  the PR's head. A claim at pr-review that resumes no CI wait, such as one a restart cut short, merges the
  base as it does today. Each claim that skips the base merge says so in its attempt's message. The message
  names the commit CI was read on and the base commit that wasn't merged.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake clock and a fake
  repo host, so cells run them all. The fake repo host acts as GitHub does: it holds only the commits the cell
  pushed, and reports whether the PR conflicts with its base. In every scenario the item is 809, its base is
  "main", and its run has open PR 57. CI passes on every commit unless a scenario says otherwise.

  Background:
    Given a run for item 809 whose PR is in review, with open PR 57
    And CI passes on every commit unless a scenario says otherwise

  Rule: A claim at address that resumes a CI wait on a PR that merges cleanly reads CI on the waited commit and merges no base

    @ac-1
    Scenario: CI passed on the waited commit, so address goes on at that commit without a base merge
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since passed on "m3rge01"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the cell merged no base into the branch
      And in the next claim the cell pushed no commit
      And the head of PR 57's branch on the repo host is still "m3rge01"
      And in the next claim the factory read CI on "m3rge01" and on no other commit
      And in the next claim the PR reviewer reviewed "m3rge01"
      And the item moves to InReview

    @ac-1
    Scenario: The claim doesn't wait on CI again after CI passed on the waited commit
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since passed on "m3rge01"
      And CI on any commit the next claim pushes would still be running when the claim reads it
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the next claim didn't end while CI was still running
      And the item's event log holds no second "ci_pending" transition
      And the item moves to InReview

  Rule: A claim at address that resumes a CI wait on a PR that merges cleanly goes back to Green with the waited commit's failed checks when CI failed on it

    @ac-2
    Scenario: CI failed on the waited commit, so the run goes back to Green with that commit's failure and no base merge
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since reported the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the cell merged no base into the branch before Green
      And in the next claim the PR addresser ran 0 times
      And the next claim's first stages, in order, were:
        | stage   |
        | address |
        | green   |
      And Green's brief says CI failed on "m3rge01"
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7101"
      And Green's brief names the test "parses the config"
      And Green's brief doesn't name "b4se002"

    @ac-2
    Scenario: Green starts from the waited commit, not from a merge of the newer base
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since reported the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the branch's head was "m3rge01" when Green began

  Rule: A claim at pr-review that resumes a CI wait on a PR that merges cleanly judges the waited commit without pushing a base merge

    @ac-3
    Scenario: CI passed on the PR addresser's fix, so the PR reviewer judges that fix and no base merge is pushed
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed and pr-review ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since passed on "f1x0001"
      And the PR reviewer finds nothing on its next review
      When the next claim's cell runs from pr-review
      Then in the next claim the cell merged no base into the branch
      And in the next claim the cell pushed no commit
      And in the next claim the PR addresser ran 0 times
      And in the next claim the factory read CI on "f1x0001" and on no other commit
      And in the next claim the PR reviewer reviewed "f1x0001"
      And the head of PR 57's branch on the repo host is still "f1x0001"
      And the item moves to InReview

    @ac-3
    Scenario: The review the PR reviewer posts is at the waited commit
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed and pr-review ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since passed on "f1x0001"
      And the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its next review
      When the next claim's cell runs from pr-review
      Then the factory posted a review with that finding on PR 57 at "f1x0001"
      And in the next claim no commit that merges "b4se002" was pushed

  Rule: A claim that resumes a CI wait at address still merges the base when GitHub reports a conflict or can't yet say

    @ac-4 @regression
    Scenario: The PR conflicts with its base, so the claim merges the base as before
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which conflicts with the branch in "src/app.ts"
      And GitHub reports that PR 57 conflicts with its base
      And the merge agent resolves the conflict in "src/app.ts" and commits the merge
      And CI has since passed on "m3rge01"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the cell merged "b4se002" into the branch
      And the head of PR 57's branch on the repo host merges "b4se002"
      And in the next claim the factory read CI on the merged head
      And the item moves to InReview

    @ac-5 @regression
    Scenario: GitHub can't yet say whether the PR conflicts with its base, so the claim merges the base as before
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub hasn't yet worked out whether PR 57 conflicts with its base
      And CI has since passed on "m3rge01"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the cell merged "b4se002" into the branch
      And the head of PR 57's branch on the repo host merges "b4se002"
      And in the next claim the factory read CI on the merged head
      And the item moves to InReview

  Rule: A claim at address that resumes no CI wait merges no base when the PR merges cleanly, and builds the addresser's fix on the PR's head

    @ac-6
    Scenario: The addresser's fix goes on top of the PR's head, with no base merge, and CI is read on it
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And "main" has gained the commit "b4se002" since the branch last merged it, which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR addresser fixes the thread with the commit "f1x0002"
      And the PR reviewer finds nothing on its first review
      When the cell runs the claim from address
      Then the cell merged no base into the branch
      And the only parent of "f1x0002" is "c0ffee1"
      And the head of PR 57's branch on the repo host is "f1x0002"
      And the factory read CI on "f1x0002"
      And the item moves to InReview

    @ac-6
    Scenario: CI failing on the addresser's fix is handled as for any pushed fix
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And "main" has gained the commit "b4se002" since the branch last merged it, which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR addresser fixes the thread with the commit "f1x0002"
      And the check "ci" fails on "f1x0002"
      When the cell runs the claim from address
      Then the cell merged no base into the branch
      And the factory read CI on "f1x0002"
      And an address attempt says CI failed on "f1x0002"

    @ac-6
    Scenario: An addresser that only replies pushes no commit
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And "main" has gained the commit "b4se002" since the branch last merged it, which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR addresser answers the person's thread with a reply and no new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs the claim from address
      Then the cell merged no base into the branch
      And the cell pushed no commit
      And the head of PR 57's branch on the repo host is still "c0ffee1"
      And the factory posted the addresser's reply on the person's thread

  Rule: A claim at address that resumes no CI wait still merges the base when GitHub reports a conflict or can't yet say

    @ac-7 @regression
    Scenario: The PR conflicts with its base, so the claim at address merges the base as before
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And "main" has gained the commit "b4se002" since the branch last merged it, which conflicts with the branch in "src/app.ts"
      And GitHub reports that PR 57 conflicts with its base
      And the merge agent resolves the conflict in "src/app.ts" and commits the merge
      And the PR addresser answers the person's thread with a reply and no new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs the claim from address
      Then the cell merged "b4se002" into the branch
      And the head of PR 57's branch on the repo host merges "b4se002"

    @ac-7 @regression
    Scenario: GitHub can't yet say whether the PR conflicts, so the claim at address merges the base as before
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And "main" has gained the commit "b4se002" since the branch last merged it, which doesn't conflict with the branch
      And GitHub hasn't yet worked out whether PR 57 conflicts with its base
      And the PR addresser answers the person's thread with a reply and no new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs the claim from address
      Then the cell merged "b4se002" into the branch
      And the head of PR 57's branch on the repo host merges "b4se002"

  Rule: A claim at pr-review that resumes no CI wait merges the base as before

    @ac-8 @regression
    Scenario: A pr-review claim a restart cut short merges the base, even when the PR merges cleanly
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a restart stopped the run's pr-review attempt, and the item went back to Queued at pr-review
      And "main" has gained the commit "b4se002" since the branch last merged it, which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR reviewer finds nothing on its next review
      When the cell runs the claim from pr-review
      Then the cell merged "b4se002" into the branch
      And the head of PR 57's branch on the repo host merges "b4se002"
      And the PR reviewer reviewed the head that merges "b4se002"

    @ac-8 @regression
    Scenario: A pr-review claim a restart cut short merges the base when the PR conflicts with it
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a restart stopped the run's pr-review attempt, and the item went back to Queued at pr-review
      And "main" has gained the commit "b4se002" since the branch last merged it, which conflicts with the branch in "src/app.ts"
      And GitHub reports that PR 57 conflicts with its base
      And the merge agent resolves the conflict in "src/app.ts" and commits the merge
      And the PR reviewer finds nothing on its next review
      When the cell runs the claim from pr-review
      Then the cell merged "b4se002" into the branch
      And the head of PR 57's branch on the repo host merges "b4se002"

  Rule: A claim that skipped the base merge names, in its attempt's message, the commit CI was read on and the base commit it didn't merge

    @ac-9
    Scenario: The address attempt that resumed a CI wait names the waited commit and the unmerged base
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since passed on "m3rge01"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the next claim's address attempt's message names "m3rge01" as the commit CI was read on
      And the next claim's address attempt's message names "b4se002" as the base commit that wasn't merged

    @ac-9
    Scenario: The address attempt that went back to Green names the waited commit and the unmerged base
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since reported the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the next claim's address attempt's message names "m3rge01" as the commit CI was read on
      And the next claim's address attempt's message names "b4se002" as the base commit that wasn't merged

    @ac-9
    Scenario: The pr-review attempt that resumed a CI wait names the waited commit and the unmerged base
      Given the PR reviewer found "Rename this variable." on its first review
      And the PR addresser's fix "f1x0001" was pushed and pr-review ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And CI has since passed on "f1x0001"
      And the PR reviewer finds nothing on its next review
      When the next claim's cell runs from pr-review
      Then the next claim's pr-review attempt's message names "f1x0001" as the commit CI was read on
      And the next claim's pr-review attempt's message names "b4se002" as the base commit that wasn't merged

    @ac-9
    Scenario: The address attempt that resumed no CI wait names the addresser's fix and the unmerged base
      Given the head of PR 57's branch on the repo host is "c0ffee1"
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And "main" has gained the commit "b4se002" since the branch last merged it, which doesn't conflict with the branch
      And GitHub reports that PR 57 merges cleanly with its base
      And the PR addresser fixes the thread with the commit "f1x0002"
      And the PR reviewer finds nothing on its first review
      When the cell runs the claim from address
      Then the address attempt's message names "f1x0002" as the commit CI was read on
      And the address attempt's message names "b4se002" as the base commit that wasn't merged
