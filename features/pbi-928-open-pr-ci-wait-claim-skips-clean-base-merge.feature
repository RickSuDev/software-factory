@pbi-928
Feature: A claim at Open PR with no PR yet that resumes a CI wait reads CI on the commit it waited on, and merges the base only when it conflicts
  Since #807, Open PR pushes the item's head and reads CI on it before it checks the Definition of Done. While CI
  on that head still runs, the cell ends its claim, and the item goes back to Queued at Open PR. Every claim at
  Open PR starts by merging the item's base into its branch (#754). So when "main" has moved on while CI ran, the
  next claim merges the newer base, pushes the merge and waits on CI again, this time on a commit nobody asked for.
  A busy main can keep an item going around this loop and never opening its PR. #809 stopped this loop for an item
  whose PR is open, but an item with no PR yet still goes round it.
  With this item, a claim at Open PR on an item with no PR, that resumes a CI wait, leaves the branch as it is
  when the base merges cleanly into it. The claim pushes nothing, reads CI on the commit it waited on, and acts on
  that result: a pass opens the PR from that commit, and a failure goes back to Green with that commit's failed
  checks. When the base conflicts with the branch, the claim merges it as it does today. A claim at Open PR that
  resumes no CI wait merges the base before the PR opens, as today. A claim that skips the merge says so in its
  attempt's message, naming the commit CI was read on and the base commit it didn't merge.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake clock and a fake repo host,
  so cells run them all. The fake repo host holds only the commits the cell pushed. In every scenario the item is
  928 and its base is "main". The earlier claim's merge of "main" brought in commit "b4se001", and "beef002" is
  the head that merge made. The scenarios that only check that a merge still happens where it happens today are
  tagged @regression.

  Background:
    Given a run for item 928 whose scenarios were signed off
    And the repo's "commands.test" is "npm test"
    And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
    And no PR exists for the item

  Rule: A claim at Open PR with no PR that resumes a CI wait, on a base that merges cleanly, pushes nothing and reads CI on the waited commit

    @ac-1
    Scenario: CI passed on the waited commit, so the claim merges no base and pushes nothing
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI has since reported the check "ci" passed on "beef002"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then in the next claim the cell merged no base into the branch
      And in the next claim the cell pushed no commit
      And the head of the item's branch on the repo host is still "beef002"
      And in the next claim the factory read CI on "beef002" and on no other commit

    @ac-1
    Scenario: CI is still running on the waited commit, so the claim waits on that same commit again rather than on a new merge
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And the check "ci" is still running on "beef002" when Open PR reads CI on it
      When the next claim's cell runs from open-pr
      Then in the next claim the cell merged no base into the branch
      And in the next claim the cell pushed no commit
      And the cell ended its claim while CI on "beef002" was still running
      And the item moves to Queued

    @ac-1
    Scenario: CI failed on the waited commit, so the run goes back to Green with that commit's failure and no base merge
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI has since reported the check "ci" failed on "beef002" at "https://github.com/acme/widgets/actions/runs/7401", failing the test "parses the config"
      And the check "ci" fails again when it is re-run on "beef002"
      When the next claim's cell runs from open-pr
      Then in the next claim the cell merged no base into the branch before Green
      And in the next claim the factory read CI on "beef002"
      And Definition of Done line 1 fails
      And line 1's reason names the check "ci" and "https://github.com/acme/widgets/actions/runs/7401"
      And the next claim's first stages, in order, were:
        | stage   |
        | open-pr |
        | green   |
      And the branch's head was "beef002" when Green began
      And Green's brief says CI failed on "beef002"
      And Green's brief doesn't name "b4se002"

  Rule: A pass on the waited commit opens the PR from that commit

    @ac-2
    Scenario: The PR opens with the waited commit as its head
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI has since reported the check "ci" passed on "beef002" at "https://github.com/acme/widgets/actions/runs/7301"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then a PR is opened for the item with "beef002" as its head
      And Open PR checked the Definition of Done at "beef002"
      And Definition of Done line 1 passes
      And line 1's reason names the check "ci" and "https://github.com/acme/widgets/actions/runs/7301"
      And the PR body shows Definition of Done line 1 passed at "beef002"
      And the item moves to InReview

    @ac-2
    Scenario: The PR reviewer reviews the waited commit, not a merge of the newer base
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI has since reported the check "ci" passed on "beef002"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then in the next claim the PR reviewer reviewed "beef002"
      And in the next claim no commit that merges "b4se002" was pushed

  Rule: A claim at Open PR with no PR that resumes a CI wait still merges a base that conflicts with the branch, as today

    @ac-3 @regression
    Scenario: The moved base conflicts with the branch, so the claim merges it and reads CI on the merged head
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which conflicts with the branch in "src/app.ts"
      And the merge agent resolves the conflict in "src/app.ts" and commits the merge
      And CI has since passed on "beef002"
      And CI passes on every commit the next claim pushes
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then in the next claim the cell merged "b4se002" into the branch
      And the head of the item's branch on the repo host merges "b4se002"
      And in the next claim the factory read CI on the merged head
      And a PR is opened for the item with the head that merges "b4se002"

    @ac-3 @regression
    Scenario: A conflict the merge agent can't resolve sends the item to Needs input, as today
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which conflicts with the branch in "src/app.ts"
      And the merge agent leaves conflict markers in "src/app.ts"
      And CI has since passed on "beef002"
      When the next claim's cell runs from open-pr
      Then the item moves to Needs input with the question "Merging main left conflicts in: src/app.ts"
      And no PR is opened for the item

    @ac-3 @ac-1
    Scenario: Of two items resuming a CI wait at Open PR, only the one whose base conflicts merges it
      Given item 482 with no PR had an earlier claim at Open PR push "beef002" and end while CI on it was still running
      And item 483 with no PR had an earlier claim at Open PR push "beef003" and end while CI on it was still running
      And CI has since passed on "beef002" and on "beef003"
      And "main" has since gained the commit "b4se002", which conflicts with item 482's branch in "src/app.ts" and not with item 483's branch
      And the merge agent resolves the conflict in "src/app.ts" and commits the merge
      When the cells run both items' next claims from open-pr
      Then in item 482's next claim the cell merged "b4se002" into the branch
      And in item 483's next claim the cell merged no base into the branch
      And item 483's PR is opened with "beef003" as its head

  Rule: A claim at Open PR that resumes no CI wait merges the base before the PR opens, as today

    @ac-4 @regression
    Scenario: The first claim at Open PR merges a moved base that merges cleanly before the PR opens
      Given the self-reviewer approved "c0ffee1"
      And the run reaches open-pr for the first time in a new claim
      And "main" has gained the commit "b4se002" since "c0ffee1" was made, which doesn't conflict with the branch
      And CI passes on every commit the claim pushes
      And the PR reviewer finds nothing on its first review
      When the cell runs the claim from open-pr
      Then when the open-pr stage begins, the item's branch head is a merge commit
      And one of that merge's parents is commit "b4se002" of "main"
      And a PR is opened for the item with the head that merges "b4se002"

    @ac-4 @regression
    Scenario: The first claim at Open PR merges a moved base that conflicts, with the merge agent's help, before the PR opens
      Given the self-reviewer approved "c0ffee1"
      And the run reaches open-pr for the first time in a new claim
      And "main" has gained the commit "b4se002" since "c0ffee1" was made, which conflicts with the branch in "src/app.ts"
      And the merge agent resolves the conflict in "src/app.ts" and commits the merge
      And CI passes on every commit the claim pushes
      And the PR reviewer finds nothing on its first review
      When the cell runs the claim from open-pr
      Then the "merge" attempt ends as passed
      And a PR is opened for the item with the head that merges "b4se002"

  Rule: A claim at Open PR that skipped the base merge names, in its attempt's message, the commit CI was read on and the base commit it didn't merge

    @ac-5
    Scenario: The Open PR attempt that opened the PR names the waited commit and the unmerged base
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI has since reported the check "ci" passed on "beef002"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then the next claim's open-pr attempt's message names "beef002" as the commit CI was read on
      And the next claim's open-pr attempt's message names "b4se002" as the base commit that wasn't merged

    @ac-5
    Scenario: The Open PR attempt that went back to Green names the waited commit and the unmerged base
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And CI has since reported the check "ci" failed on "beef002" at "https://github.com/acme/widgets/actions/runs/7401", failing the test "parses the config"
      And the check "ci" fails again when it is re-run on "beef002"
      When the next claim's cell runs from open-pr
      Then the next claim's open-pr attempt's message names "beef002" as the commit CI was read on
      And the next claim's open-pr attempt's message names "b4se002" as the base commit that wasn't merged

    @ac-5
    Scenario: The Open PR attempt that waits on CI again names the waited commit and the unmerged base
      Given an earlier claim's Open PR pushed "beef002", the head its merge of "main" made, and ended its claim while CI on it was still running
      And "main" has since gained the commit "b4se002", which doesn't conflict with the branch
      And the check "ci" is still running on "beef002" when Open PR reads CI on it
      When the next claim's cell runs from open-pr
      Then the next claim's open-pr attempt's message names "beef002" as the commit CI was read on
      And the next claim's open-pr attempt's message names "b4se002" as the base commit that wasn't merged
