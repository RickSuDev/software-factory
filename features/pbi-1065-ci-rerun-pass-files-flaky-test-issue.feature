@pbi-1065
Feature: When a CI re-run passes, the factory names the tests the first run failed and files them as a flaky-test issue
  When CI fails on a commit a stage pushed, the factory re-runs the failed checks once before it charges the failure
  (PBI 233). If the re-run passes, the commit counts as green, and the stage's message says only that the check was
  re-run and passed. The test that failed the first time is forgotten, so a flaky test fails again and again and
  nobody looks into it.
  With this item, the stage's message also names the test the first run's log named, or says that log named none.
  The factory then makes sure the flake gets looked into. If no open issue labelled `flaky` names that test, it files
  one in the item's repo. If one does, it comments there with the new occurrence. Each check run is filed or
  commented on once at most, however many times the same re-run result is read. A re-run that fails again is a real
  failure, so nothing is filed for it.
  Item 482 is an issue in the repo "acme/widgets". These scenarios run the cell engine against a fake control plane,
  a fake agent, a fake repo host and a fake clock, so cells run them all. "The next claim's cell" is a second cell
  run for the same item, resuming where the first claim ended.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise

  Rule: The stage's message about a re-run that passed names the check, the commit and the test the first run failed

    @ac-1
    Scenario: open-pr's message names the check, the commit, the passed re-run and the failing test
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the open-pr stage's last attempt's message says the check "ci" was re-run on "c0ffee1"
      And the open-pr stage's last attempt's message says the check "ci" passed on the re-run
      And the open-pr stage's last attempt's message says the first run of the check "ci" failed the test "totals include VAT"

    @ac-1
    Scenario: address's message names the failing test from the first run's log
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser answers the person's thread with a reply and no new commit
      And address pushes the commit "m3rge01"
      And CI reports the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And the check "ci" passes when it is re-run on "m3rge01", at "https://github.com/acme/widgets/actions/runs/7111"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the address attempt's message says the check "ci" was re-run on "m3rge01"
      And the address attempt's message says the check "ci" passed on the re-run
      And the address attempt's message says the first run of the check "ci" failed the test "parses the config"

    @ac-1
    Scenario: A first run that failed two tests has both named in the message
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT" and "rounds to cents"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the open-pr stage's last attempt's message says the first run of the check "ci" failed the test "totals include VAT"
      And the open-pr stage's last attempt's message says the first run of the check "ci" failed the test "rounds to cents"

    @ac-1
    Scenario: When two checks pass on the re-run, each one's failing test is named with its own check
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests      |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7202 | signs in           |
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the check "e2e" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7212"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the open-pr stage's last attempt's message says the first run of the check "ci" failed the test "totals include VAT"
      And the open-pr stage's last attempt's message says the first run of the check "e2e" failed the test "signs in"
      And the open-pr stage's last attempt's message doesn't say the first run of the check "ci" failed the test "signs in"

    @ac-1
    Scenario: A re-run that passes after the claim ended through ci_pending has the failing test named by the next claim
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the re-run of the check "ci" on "c0ffee1" is still running when the cell reads CI on it
      And the re-run of the check "ci" on "c0ffee1" has passed at "https://github.com/acme/widgets/actions/runs/7211" when the next claim's cell reads CI on it
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from open-pr
      Then the open-pr stage's last attempt's message says the check "ci" passed on the re-run
      And the open-pr stage's last attempt's message says the first run of the check "ci" failed the test "totals include VAT"

  Rule: When the first run's log named no failing test, the message says so and no flaky issue is filed

    @ac-2
    Scenario: A re-run that passes for a check whose log named no test says the log named no failing test
      Given CI reports the check "build" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7204"
      And the log of the check "build" on "c0ffee1" names no failing test
      And the check "build" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7214"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the open-pr stage's last attempt's message says the check "build" passed on the re-run
      And the open-pr stage's last attempt's message says the first run of the check "build" named no failing test
      And no issue labelled "flaky" was filed in "acme/widgets"

    @ac-2
    Scenario: A log that named no test leaves an open flaky issue alone
      Given an open issue #900 labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "build" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7204"
      And the log of the check "build" on "c0ffee1" names no failing test
      And the check "build" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7214"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the open-pr stage's last attempt's message says the first run of the check "build" named no failing test
      And no issue labelled "flaky" was filed in "acme/widgets"
      And issue #900 has no new comment

    @ac-2
    Scenario: Of two checks that pass on the re-run, only the one whose log named a test is filed as flaky
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests      |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT |
        | build | failed | https://github.com/acme/widgets/actions/runs/7204 |                    |
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the check "build" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7214"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the open-pr stage's last attempt's message says the first run of the check "build" named no failing test
      And exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the check "ci"
      And that flaky issue doesn't name the check "build"

  Rule: A test the first run failed, with no open flaky issue naming it, gets one flaky issue filed in the item's repo

    @ac-3
    Scenario: The factory files one flaky issue naming the test, the check, the commit, both runs and the item
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And no open issue labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the test "totals include VAT"
      And that flaky issue names the check "ci"
      And that flaky issue names the commit "c0ffee1"
      And that flaky issue links the first run "https://github.com/acme/widgets/actions/runs/7201"
      And that flaky issue links the re-run "https://github.com/acme/widgets/actions/runs/7211"
      And that flaky issue names the item as "#482"

    @ac-3
    Scenario: The flaky issue goes to the item's repo when the item lives in another repo
      Given a run for item 77 in the repo "acme/gadgets" whose scenarios were signed off
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/gadgets/actions/runs/8201", failing the test "lists gadgets"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/gadgets/actions/runs/8211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly one issue labelled "flaky" was filed in "acme/gadgets"
      And that flaky issue names the test "lists gadgets"
      And no issue labelled "flaky" was filed in "acme/widgets"

    @ac-3
    Scenario: A flaky issue that is closed doesn't count, so a new one is filed
      Given a closed issue #890 labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the test "totals include VAT"
      And issue #890 has no new comment

    @ac-3
    Scenario: An open issue that names the test but isn't labelled flaky doesn't count, so a flaky issue is filed
      Given an open issue #895 labelled "bug" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the test "totals include VAT"
      And issue #895 has no new comment

    @ac-3
    Scenario: An open flaky issue for a different test doesn't count, so a flaky issue is filed for this one
      Given an open issue #900 labelled "flaky" in "acme/widgets" names the test "parses the config"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the test "totals include VAT"
      And issue #900 has no new comment

    @ac-3
    Scenario: Each of two tests the first run failed gets its own flaky issue
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT" and "rounds to cents"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then exactly 2 issues labelled "flaky" were filed in "acme/widgets"
      And one flaky issue names the test "totals include VAT"
      And one flaky issue names the test "rounds to cents"

    @ac-3
    Scenario: A re-run that passes after the claim ended through ci_pending is filed by the next claim
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the re-run of the check "ci" on "c0ffee1" is still running when the cell reads CI on it
      And the re-run of the check "ci" on "c0ffee1" has passed at "https://github.com/acme/widgets/actions/runs/7211" when the next claim's cell reads CI on it
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then no issue labelled "flaky" was filed in "acme/widgets"
      When the next claim's cell runs from open-pr
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue links the re-run "https://github.com/acme/widgets/actions/runs/7211"

    @ac-3
    Scenario: When filing the flaky issue fails, the stage still goes on as after a pass and its message says the issue wasn't filed
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the repo host refuses to file issues in "acme/widgets", answering 403 with the message "Resource not accessible by integration"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then no attempt in the run says CI failed on "c0ffee1"
      And the item moves to InReview
      And the open-pr stage's last attempt's message says the flaky issue for the test "totals include VAT" couldn't be filed

  Rule: A test that already has an open flaky issue gets a comment there with the new occurrence, and no new issue

    @ac-4
    Scenario: The factory comments on the open flaky issue naming the test, and files no new issue
      Given an open issue #900 labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then issue #900 has exactly one new comment
      And no issue labelled "flaky" was filed in "acme/widgets"

    @ac-4
    Scenario: The comment names the check, the commit, both runs and the item
      Given an open issue #900 labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the new comment on issue #900 names the check "ci"
      And the new comment on issue #900 names the commit "c0ffee1"
      And the new comment on issue #900 links the first run "https://github.com/acme/widgets/actions/runs/7201"
      And the new comment on issue #900 links the re-run "https://github.com/acme/widgets/actions/runs/7211"
      And the new comment on issue #900 names the item as "#482"

    @ac-4
    Scenario: A flaky issue filed by an earlier item gets the comment when another item's re-run passes
      Given the factory filed issue #900 labelled "flaky" in "acme/widgets" for the test "totals include VAT" in an earlier run for item 470
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then issue #900 has exactly one new comment
      And the new comment on issue #900 names the item as "#482"
      And no issue labelled "flaky" was filed in "acme/widgets"

    @ac-4
    Scenario: Of two tests the first run failed, the one with an open flaky issue gets a comment and the other gets a new issue
      Given an open issue #900 labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the tests "totals include VAT" and "rounds to cents"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then issue #900 has exactly one new comment
      And exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the test "rounds to cents"
      And that flaky issue doesn't name the test "totals include VAT"

    @ac-4
    Scenario: A second commit whose re-run passes after failing the same test comments on the issue the first commit filed
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser's fix is the commit "f1x0001"
      And CI reports the check "ci" failed on "f1x0001" at "https://github.com/acme/widgets/actions/runs/7301", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "f1x0001", at "https://github.com/acme/widgets/actions/runs/7311"
      When the cell runs
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the commit "c0ffee1"
      And that flaky issue has exactly one new comment
      And that comment names the commit "f1x0001"
      And that comment links the first run "https://github.com/acme/widgets/actions/runs/7301"

  Rule: The same re-run result is filed or commented on once, however many times it is handled

    @ac-5
    Scenario: A re-run result read again by the next claim files no second issue
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the cell's claim ends right after the factory files the flaky issue for the check "ci" on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from open-pr
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue has no new comment

    @ac-5
    Scenario: A re-run result read again by the next claim makes no second comment
      Given an open issue #900 labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the cell's claim ends right after the factory comments on issue #900 for the check "ci" on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from open-pr
      Then issue #900 has exactly one new comment
      And no issue labelled "flaky" was filed in "acme/widgets"

    @ac-5
    Scenario: A re-run result read again after the flaky issue it filed was closed files nothing new
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the cell's claim ends right after the factory files the flaky issue for the check "ci" on "c0ffee1"
      And that flaky issue is closed before the next claim
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from open-pr
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"

  Rule: A re-run that fails again is charged as a failure, and nothing is filed or commented on as flaky

    @ac-6
    Scenario: A re-run that fails again files nothing, and only a later re-run that passes is filed
      Given CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" fails again when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211", failing the test "totals include VAT"
      And Green's fix is the commit "g00d002"
      And CI reports the check "ci" failed on "g00d002" at "https://github.com/acme/widgets/actions/runs/7401", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "g00d002", at "https://github.com/acme/widgets/actions/runs/7411"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the open-pr attempt that read CI on "c0ffee1" says CI failed on "c0ffee1"
      And exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the commit "g00d002"
      And that flaky issue doesn't name the commit "c0ffee1"
      And that flaky issue doesn't link "https://github.com/acme/widgets/actions/runs/7201"

    @ac-6
    Scenario: A re-run that fails again makes no comment on the open flaky issue naming the test
      Given an open issue #900 labelled "flaky" in "acme/widgets" names the test "totals include VAT"
      And CI reports the check "ci" failed on the PR's first head "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" fails again when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211", failing the test "totals include VAT"
      And Green's fix is the commit "g00d002"
      And CI reports the check "ci" failed on "g00d002" at "https://github.com/acme/widgets/actions/runs/7401", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "g00d002", at "https://github.com/acme/widgets/actions/runs/7411"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then issue #900 has exactly one new comment
      And the new comment on issue #900 names the commit "g00d002"
      And no comment on issue #900 names the commit "c0ffee1"

    @ac-6
    Scenario: When one check passes on the re-run and another fails again, only the one that passed is filed
      Given these checks report on the PR's first head "c0ffee1":
        | check | status | url                                               | failing tests      |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 | totals include VAT |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7202 | signs in           |
      And the check "ci" passes when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7211"
      And the check "e2e" fails again when it is re-run on "c0ffee1", at "https://github.com/acme/widgets/actions/runs/7212", failing the test "signs in"
      When the cell runs
      Then exactly one issue labelled "flaky" was filed in "acme/widgets"
      And that flaky issue names the test "totals include VAT"
      And no issue labelled "flaky" in "acme/widgets" names the test "signs in"

  Rule: The worker says at startup that it files flaky-test issues for CI re-runs that pass

    @ac-7
    Scenario: The worker prints one line at startup saying it files flaky-test issues for re-runs that pass
      Given the worker's environment sets every setting it needs
      When the worker starts
      Then the worker's output since it started has exactly one line saying it files flaky-test issues for CI re-runs that pass
