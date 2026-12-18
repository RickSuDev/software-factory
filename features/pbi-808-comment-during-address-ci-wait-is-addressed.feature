@pbi-808
Feature: A review comment left while address waits on CI is addressed by the next claim, not marked seen and passed over
  Under #515, when address pushes a commit and CI on it is still running, the claim ends and the item goes back to
  Queued at address. Once CI finishes, the next claim goes on from where address stopped: it reads CI on that
  commit, and on a pass, address passes without the PR addresser running again.
  Today a trusted reviewer can comment in an open thread on the PR while that CI runs, before the next claim. The
  next claim then marks every review and comment older than it as seen, so the comment counts as dealt with. Its CI
  read passes, address passes with nothing done, and the item reaches InReview with the comment unanswered. The
  poller never sends it back, because the comment is older than the claim that "saw" it.
  With this item, a claim that resumes address after CI passes answers a trusted comment left since the attempt that
  pushed. The PR addresser fixes it or replies in its thread, as for any comment that sends an item to address. And
  if an item reaches InReview with such a comment still unanswered, the next poll sends it back to address. When no
  review or comment came since the attempt that pushed, the resumed claim passes as it does today.
  A comment is "unanswered" when the factory has neither replied after it in its thread nor resolved its thread.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. In those,
  the board, GitHub and the cells are fakes. The rest run the cell engine against a fake control plane, a fake agent,
  a fake repo host and a fake clock, so cells run them all.

  Rule: A claim that resumes address after CI passes answers a trusted comment left in an open thread while CI ran

    Background:
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And CI passes on every commit unless a scenario says otherwise

    @ac-1
    Scenario: A comment in a new thread left while CI ran is fixed by the PR addresser in the next claim
      Given while CI on "m3rge01" ran, "octo" commented "Round the total to two decimals." on line 40 of "src/totals.ts" in a new thread
      And CI has since passed on "m3rge01"
      And in the next claim the PR addresser fixes the thread "Round the total to two decimals." with a new commit
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 1 time
      And in the next claim the PR addresser's brief holds "Round the total to two decimals."
      And in the next claim address pushed a new commit on top of "m3rge01"
      And the factory resolved the thread "Round the total to two decimals." after CI passed on that new commit
      And the item moves to InReview

    @ac-1
    Scenario: A comment the PR addresser answers with a reply gets that reply posted in its thread
      Given while CI on "m3rge01" ran, "octo" commented "Why is the rounding done here?" on line 40 of "src/totals.ts" in a new thread
      And CI has since passed on "m3rge01"
      And in the next claim the PR addresser replies "Rounding here keeps every caller's total the same." on the thread "Why is the rounding done here?", with no code change
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 1 time
      And the factory posted the reply "Rounding here keeps every caller's total the same." in the thread "Why is the rounding done here?"
      And the item moves to InReview

    @ac-1
    Scenario: A person's reply in the thread the earlier claim answered is answered too
      Given the earlier claim posted the reply "The tax table has no rate for this region, so the flat rate stays." in the thread "Why not use the tax table?"
      And while CI on "m3rge01" ran, "octo" replied "It does now, the table gained the region last week." in the thread "Why not use the tax table?"
      And CI has since passed on "m3rge01"
      And in the next claim the PR addresser fixes the thread "Why not use the tax table?" with a new commit
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 1 time
      And in the next claim the PR addresser's brief holds "It does now, the table gained the region last week."
      And in the next claim address pushed a new commit on top of "m3rge01"
      And the item moves to InReview

    @ac-1
    Scenario: The resumed address doesn't pass with nothing done while a comment left during CI is unanswered
      Given while CI on "m3rge01" ran, "octo" commented "Round the total to two decimals." on line 40 of "src/totals.ts" in a new thread
      And CI has since passed on "m3rge01"
      And in the next claim the PR addresser replies "Done in the next commit." on the thread "Round the total to two decimals.", with no code change
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the next claim's address attempt didn't pass before the PR addresser ran
      And no thread with an unanswered comment by "octo" is left on the PR when the item moves to InReview

    @ac-1
    Scenario: The next claim doesn't count a comment left during CI as seen until address has answered it
      Given while CI on "m3rge01" ran, "octo" commented "Round the total to two decimals." on line 40 of "src/totals.ts" in a new thread
      And CI has since passed on "m3rge01"
      And in the next claim the PR addresser neither fixes nor replies to the thread "Round the total to two decimals."
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the factory didn't resolve the thread "Round the total to two decimals."
      And the run doesn't count "octo"'s comment "Round the total to two decimals." as seen

  Rule: An item that reaches InReview with a comment from the CI wait still unanswered goes back to address on the next poll

    Background:
      Given the control plane is running with a fake board

    @ac-2 @db
    Scenario: The poll sends an item back to address for a comment left during the CI wait that the next claim left unanswered
      Given item "A" has an open factory PR whose head is "m3rge01"
      And item "A"'s address pushed "m3rge01" and ended its claim at "2026-12-06 09:00" UTC while CI on it was still running
      And "octo" commented "Round the total to two decimals." in an open thread on item "A"'s PR at "2026-12-06 09:10" UTC
      And item "A"'s next claim began at "2026-12-06 09:20" UTC, after CI passed on "m3rge01"
      And that claim passed address without answering "octo"'s comment, and item "A" is "InReview"
      When the poller polls once
      Then item "A" is "Queued"
      And item "A"'s run resumes from "address"
      And item "A"'s event log holds a "changes_requested" transition whose cause names "octo"'s comment "Round the total to two decimals."

    @ac-2 @db
    Scenario: Only the item whose comment from the CI wait is unanswered goes back to address
      Given item "A" has an open factory PR whose head is "m3rge01"
      And item "A"'s address pushed "m3rge01" and ended its claim at "2026-12-06 09:00" UTC while CI on it was still running
      And "octo" commented "Round the total to two decimals." in an open thread on item "A"'s PR at "2026-12-06 09:10" UTC
      And item "A"'s next claim began at "2026-12-06 09:20" UTC, after CI passed on "m3rge01"
      And that claim passed address without answering "octo"'s comment, and item "A" is "InReview"
      And item "B" has an open factory PR whose head is "m3rge02"
      And item "B"'s address pushed "m3rge02" and ended its claim at "2026-12-06 09:00" UTC while CI on it was still running
      And "octo" commented "Name the retry limit." in an open thread on item "B"'s PR at "2026-12-06 09:10" UTC
      And item "B"'s next claim began at "2026-12-06 09:20" UTC, after CI passed on "m3rge02"
      And that claim's address replied to "octo"'s comment and resolved its thread, and item "B" is "InReview"
      When the poller polls once
      Then item "A" is "Queued"
      And item "A"'s run resumes from "address"
      And item "B" is "InReview"

  Rule: With no review or comment since the attempt that pushed, the resumed address passes as it does today

    Background:
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And CI passes on every commit unless a scenario says otherwise

    @ac-3 @regression
    Scenario: The resumed address passes on CI without the PR addresser running again
      Given the PR addresser answers the person's thread with a reply and no new commit
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And no review or comment came on the PR since that claim's address attempt
      And CI has since passed on "m3rge01"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And in the next claim address pushed no commit
      And in the next claim the factory read CI on "m3rge01"
      And the item moves to InReview

    @ac-3 @regression
    Scenario: The resumed address resolves the thread the earlier claim's addresser fixed, once CI passes
      Given the PR addresser fixes the person's thread with the commit "f1x0001"
      And address pushed the commit "f1x0001" and ended its claim while CI on it was still running
      And no review or comment came on the PR since that claim's address attempt
      And CI has since passed on "f1x0001"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And the factory resolved the thread "Why not use the tax table?"
      And the item moves to InReview

    @ac-3 @regression
    Scenario: A comment by someone the repo doesn't trust, left while CI ran, doesn't make the resumed address run the addresser
      Given the PR addresser answers the person's thread with a reply and no new commit
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And while CI on "m3rge01" ran, "stranger", whom the repo doesn't trust, commented "Rewrite this in Rust." in a new thread
      And CI has since passed on "m3rge01"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And the item moves to InReview
