@pbi-540
Feature: Readiness checks that no acceptance criterion contradicts what an earlier shipped PBI already made the repo do
  Readiness judges an item against each line of the repo's Definition of Ready. Today it asks whether each acceptance
  criterion can be tested, and never whether the criterion fits what earlier PBIs shipped. #435's first criterion
  contradicted a scenario of PBI 376, passed Readiness, and was caught only at Specify, at more cost.
  With this item, this repo's Definition of Ready has a line for it, "the earlier-behaviour line" here. To judge it,
  the readiness judge is given the scenarios of the PBIs the repo already shipped. When the line fails, the result
  names the earlier PBI, so the author can change the criterion or say that the item replaces that behaviour.

  A PBI is "shipped" when its scenarios are on the repo's default branch. An item's own scenarios are never an earlier
  PBI's. A scenario belongs to the PBI whose tag its feature file carries. A result names PBI 41 when it says "PBI 41"
  or "#41".

  The board, the repo and the readiness judge are fakes, so no scenario needs a model or the network. The stand-in
  judge knows only what Readiness gives it. It fails the earlier-behaviour line, naming the earlier PBI, when it was
  given both a criterion and the shipped scenario a test says that criterion contradicts, unless the item's text says
  it replaces that PBI's behaviour. It passes every other line. So a conflict is found only when Readiness gives the
  judge the shipped scenario. How well the real model spots a conflict isn't something these scenarios show.

  The first criterion, @ac-1, also asks that every other line of the Definition of Ready is unchanged. No scenario checks that, since only
  this item's own diff can show it: its PR review does.

  Rule: This repo's Definition of Ready asks that no criterion contradicts an earlier shipped PBI's scenario, right after the Given/When/Then line

    @ac-1
    Scenario: The earlier-behaviour line comes directly after the Given/When/Then line
      Given this repo's ".factory/dor.md"
      Then the line directly after its Given/When/Then line is exactly:
        """
        - [ ] No acceptance criterion contradicts behaviour that a scenario of an earlier shipped PBI checks, unless the item says it replaces that behaviour and names that PBI.
        """

  Rule: An item that contradicts a shipped scenario without saying it replaces that behaviour stays NotReady, and the result names the earlier PBI

    Background:
      Given item 61 is an issue in a repo with this repo's Definition of Ready
      And PBI 41 shipped the scenario "An export of an empty month is refused"
      And item 61 has the criterion "An export of an empty month gives an empty file", which contradicts that scenario

    @ac-2
    Scenario: The item stays NotReady and the result names the earlier PBI
      Given item 61's text doesn't say it replaces any earlier behaviour
      When Readiness runs on item 61
      Then item 61 is in NotReady
      And the earlier-behaviour line failed for item 61, with a reason that names PBI 41
      And the readiness comment on item 61's issue names PBI 41

    @ac-2
    Scenario: Saying that it replaces another PBI's behaviour doesn't excuse the conflict
      Given PBI 40 shipped the scenario "An export has one row per day"
      And item 61's text says it replaces the behaviour of PBI 40
      When Readiness runs on item 61
      Then item 61 is in NotReady
      And the earlier-behaviour line failed for item 61, with a reason that names PBI 41

    @ac-2
    Scenario: Mentioning the earlier PBI without saying it replaces the behaviour doesn't excuse the conflict
      Given item 61's text says only that PBI 41 is related
      When Readiness runs on item 61
      Then item 61 is in NotReady
      And the earlier-behaviour line failed for item 61, with a reason that names PBI 41

    @ac-2
    Scenario: Conflicts with two earlier PBIs are both named
      Given PBI 44 shipped the scenario "An export always holds at least one row"
      And item 61's criterion "An export of an empty month gives an empty file" contradicts that scenario too
      And item 61's text doesn't say it replaces any earlier behaviour
      When Readiness runs on item 61
      Then item 61 is in NotReady
      And the earlier-behaviour line failed for item 61, with a reason that names PBI 41 and PBI 44

    @ac-2
    Scenario: The conflict is found in a repo with more shipped scenarios than one judge call can hold
      Given the repo also holds the scenarios of so many other shipped PBIs that one judge call can't hold them all
      And item 61's text doesn't name PBI 41
      When Readiness runs on item 61
      Then item 61 is in NotReady
      And the earlier-behaviour line failed for item 61, with a reason that names PBI 41

    @ac-2
    Scenario: The judge is told to name the earlier PBI when it fails a line for a conflict
      When Readiness runs on item 61
      Then the judge was given PBI 41's scenario "An export of an empty month is refused", marked as PBI 41's
      And the judge was told to name the earlier PBI in its reason when a criterion contradicts a shipped scenario

    @ac-2
    Scenario: An item isn't accepted while the shipped scenarios can't be read
      Given item 61's text doesn't say it replaces any earlier behaviour
      And the repo's shipped scenarios can't be read
      When Readiness runs on item 61
      Then item 61 isn't Queued
      When the repo's shipped scenarios can be read again and Readiness next runs on item 61
      Then item 61 is in NotReady
      And the earlier-behaviour line failed for item 61, with a reason that names PBI 41

  Rule: An item that says it replaces the earlier behaviour and names the PBI doesn't fail the earlier-behaviour line

    Background:
      Given item 61 is an issue in a repo with this repo's Definition of Ready
      And PBI 41 shipped the scenario "An export of an empty month is refused"
      And item 61 has the criterion "An export of an empty month gives an empty file", which contradicts that scenario

    @ac-3
    Scenario: A declared replacement passes the line
      Given item 61's text says it replaces the behaviour of PBI 41
      When Readiness runs on item 61
      Then the judge was given PBI 41's scenario "An export of an empty month is refused", marked as PBI 41's
      And the earlier-behaviour line passed for item 61
      And item 61 is in Queued

    @ac-3
    Scenario: The author clears the failure by declaring the replacement
      Given Readiness failed item 61 on the earlier-behaviour line, naming PBI 41
      When the author edits item 61 to say it replaces the behaviour of PBI 41
      And Readiness runs on item 61
      Then the earlier-behaviour line passed for item 61
      And item 61 is in Queued

  Rule: An item that contradicts no earlier shipped PBI's scenario passes the earlier-behaviour line

    Background:
      Given item 61 is an issue in a repo with this repo's Definition of Ready
      And every acceptance criterion of item 61 can be tested

    @ac-4
    Scenario: An item whose criteria fit the shipped scenarios passes the line
      Given PBI 41 shipped the scenario "An export of an empty month is refused"
      And item 61 has the criterion "An export names its month in the file name", which contradicts no shipped scenario
      When Readiness runs on item 61
      Then the judge was given PBI 41's scenario "An export of an empty month is refused", marked as PBI 41's
      And the earlier-behaviour line passed for item 61
      And item 61 is in Queued

    @ac-4
    Scenario: An item in a repo with no shipped scenarios passes the line
      Given the repo has no feature files
      When Readiness runs on item 61
      Then the earlier-behaviour line passed for item 61
      And item 61 is in Queued

    @ac-4
    Scenario: A conflict with a PBI that hasn't shipped doesn't fail the line
      Given PBI 42's scenario "An export of an empty month is refused" is only on PBI 42's own branch
      And item 61 has the criterion "An export of an empty month gives an empty file", which contradicts that scenario
      When Readiness runs on item 61
      Then the earlier-behaviour line passed for item 61
      And item 61 is in Queued

    @ac-4
    Scenario: An item's own scenarios on the default branch aren't an earlier PBI's
      Given item 61's own scenario "An export of an empty month is refused" is on the default branch
      And item 61 has the criterion "An export of an empty month gives an empty file", which contradicts that scenario
      When Readiness runs on item 61
      Then the earlier-behaviour line passed for item 61
      And item 61 is in Queued

  Rule: The item from #435 with its original first criterion stays NotReady, and the result names PBI 376

    @ac-5
    Scenario: Readiness turns #435 away for its conflict with PBI 376
      Given an item with the title, text and original criteria of #435, in a repo that holds this repo's Definition of Ready and feature files
      And its first criterion says the standby takes over within 30 seconds "with each fault the PBI 376 steps inject"
      And that criterion contradicts PBI 376's scenario "The takeover scenario fails on every run when the standby never takes over"
      When Readiness runs on the item from #435
      Then the item from #435 is in NotReady
      And the earlier-behaviour line failed for the item from #435, with a reason that names PBI 376
      And the readiness comment on the issue of the item from #435 names PBI 376
