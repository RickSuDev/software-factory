@pbi-717 @db
Feature: Floor names each item with its PR as "#N / PR #M title", the PR open or closed
  Floor names an item by its issue number and title. Only an item in review also shows its PR, at the end of its row.
  The owner who wants the PR of an item in any other state has to open Run detail to find it.
  With this item, each row in Floor's three lists, "Waiting on you", "Production Line" and "Failed", names the item's
  PR between the issue number and the title, as "#547 / PR #665 Export orders". The issue number links to the issue on
  GitHub, the PR number links to the pull request, and the title opens Run detail, each as its own link.
  The PR is the one the item's newest run with a PR holds, whether that run is still open or has ended and whether the
  PR is open, merged or closed. A later run that has opened no PR yet doesn't hide it. An item whose runs never opened
  a PR keeps its row as it was. So does one whose newest PR has a number but no address, since a guessed link may point
  at the wrong PR, and an older run's PR doesn't stand in for it.
  Floor's banners aren't rows in a list, and this item doesn't change how they name an item.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub
  and the cells are fakes. The repo is "acme/widgets", and a run's PR has its address on GitHub unless a scenario says
  the run holds none. The operator is the owner. A row "reads" the text it starts with.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  # ---------------------------------------------------------------------------------------------------------------
  # AC-1: an InProgress item
  # ---------------------------------------------------------------------------------------------------------------

  Rule: An InProgress item's row in "Production Line" names its PR between its issue number and its title, each number with its own link

    @ac-1
    Scenario: An InProgress item whose run opened a PR reads "#N / PR #M" before its title
      Given item 547 "Export orders" is InProgress in stage "green"
      And item 547's open run holds PR 665
      When the operator opens Floor
      Then item 547's row in "Production Line" reads "#547 / PR #665 Export orders"
      And in item 547's row in "Production Line", "#547" links to "https://github.com/acme/widgets/issues/547"
      And in item 547's row in "Production Line", "PR #665" links to "https://github.com/acme/widgets/pull/665"

    @ac-1
    Scenario: Each InProgress item's row names its own PR
      Given item 547 "Export orders" is InProgress in stage "green"
      And item 547's open run holds PR 665
      And item 548 "Add filters" is InProgress in stage "address"
      And item 548's open run holds PR 666
      When the operator opens Floor
      Then item 547's row in "Production Line" reads "#547 / PR #665 Export orders"
      And item 548's row in "Production Line" reads "#548 / PR #666 Add filters"
      And in item 548's row in "Production Line", "PR #666" links to "https://github.com/acme/widgets/pull/666"

  # ---------------------------------------------------------------------------------------------------------------
  # AC-2: a Queued item
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A Queued item's row in "Production Line" names its PR beside its issue number

    @ac-2
    Scenario: A Queued item waiting on CI shows its PR beside its issue number
      Given item 520 "Import a year" is Queued, waiting on CI on the head of its PR 674
      When the operator opens Floor
      Then item 520's row in "Production Line" reads "#520 / PR #674 Import a year"
      And item 520's row in "Production Line" says it is waiting on CI
      And in item 520's row in "Production Line", "PR #674" links to "https://github.com/acme/widgets/pull/674"

  # ---------------------------------------------------------------------------------------------------------------
  # AC-3: an item that waits on the owner
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A row in "Waiting on you" names the item's PR before its title

    @ac-3
    Scenario: An InReview item reads "#N / PR #M" before its title
      Given item 614 "Fix login" is InReview with PR 682 open
      When the operator opens Floor
      Then item 614's row in "Waiting on you" reads "#614 / PR #682 Fix login"
      And in item 614's row in "Waiting on you", "#614" links to "https://github.com/acme/widgets/issues/614"
      And in item 614's row in "Waiting on you", "PR #682" links to "https://github.com/acme/widgets/pull/682"

    @ac-3
    Scenario: An item that waits on an answer, with its PR open, names its PR too
      Given item 615 "Export CSV" is in NeedsInput, waiting on the question "Should the export include archived rows?"
      And item 615's open run holds PR 683
      When the operator opens Floor
      Then item 615's row in "Waiting on you" reads "#615 / PR #683 Export CSV"
      And in item 615's row in "Waiting on you", "PR #683" links to "https://github.com/acme/widgets/pull/683"

  # ---------------------------------------------------------------------------------------------------------------
  # AC-4: a PR whose run has ended
  # ---------------------------------------------------------------------------------------------------------------

  Rule: An item still names the PR of its newest run with a PR after that run has ended and the PR has closed

    @ac-4
    Scenario: A Failed item names its closed PR in "Failed"
      Given item 482 "Broken import" is Failed after the event "retries_exhausted"
      And item 482's newest run has ended, holding PR 640, which is closed
      When the operator opens Floor
      Then item 482's row in "Failed" reads "#482 / PR #640 Broken import"
      And in item 482's row in "Failed", "PR #640" links to "https://github.com/acme/widgets/pull/640"

    @ac-4
    Scenario: An item that failed on main names its merged PR in both lists that show it
      Given item 483 "Broke main" is Failed after the event "dod_failed"
      And item 483's newest run has ended, holding PR 641, which is merged
      When the operator opens Floor
      Then item 483's row in "Waiting on you" reads "#483 / PR #641 Broke main"
      And item 483's row in "Failed" reads "#483 / PR #641 Broke main"
      And in item 483's row in "Waiting on you", "PR #641" links to "https://github.com/acme/widgets/pull/641"
      And in item 483's row in "Failed", "PR #641" links to "https://github.com/acme/widgets/pull/641"

    @ac-4
    Scenario: A later run that has opened no PR yet doesn't hide the closed PR
      Given item 484 "Add search" is InProgress in stage "green"
      And item 484 had an earlier run, now ended, holding PR 642, which is closed
      And item 484's open run holds no PR
      When the operator opens Floor
      Then item 484's row in "Production Line" reads "#484 / PR #642 Add search"
      And in item 484's row in "Production Line", "PR #642" links to "https://github.com/acme/widgets/pull/642"

    @ac-4
    Scenario: Of two ended runs with a PR, the row names the newer one's
      Given item 485 "Sort rows" is Failed after the event "retries_exhausted"
      And item 485 had an earlier run, now ended, holding PR 643, which is closed
      And item 485's newest run has ended, holding PR 644, which is closed
      When the operator opens Floor
      Then item 485's row in "Failed" reads "#485 / PR #644 Sort rows"
      And item 485's row in "Failed" doesn't name PR 643

  # ---------------------------------------------------------------------------------------------------------------
  # AC-5: no PR
  # ---------------------------------------------------------------------------------------------------------------

  Rule: An item whose runs never opened a PR reads "#N title", even beside items that have one

    @ac-5
    Scenario: An InProgress item with no PR reads "#N title" beside one that names its PR
      Given item 547 "Export orders" is InProgress in stage "green"
      And item 547's open run holds PR 665
      And item 549 "Add a footer" is InProgress in stage "red"
      And item 549's open run holds no PR
      When the operator opens Floor
      Then item 547's row in "Production Line" reads "#547 / PR #665 Export orders"
      And item 549's row in "Production Line" reads "#549 Add a footer"
      And item 549's row in "Production Line" has no PR link

    @ac-5
    Scenario: A Failed item whose ended runs never opened a PR reads "#N title" beside one that names its PR
      Given item 482 "Broken import" is Failed after the event "retries_exhausted"
      And item 482's newest run has ended, holding PR 640, which is closed
      And item 486 "Dark mode" is Failed after the event "retries_exhausted"
      And item 486's newest run has ended, holding no PR
      When the operator opens Floor
      Then item 482's row in "Failed" reads "#482 / PR #640 Broken import"
      And item 486's row in "Failed" reads "#486 Dark mode"
      And item 486's row in "Failed" has no PR link

  # ---------------------------------------------------------------------------------------------------------------
  # AC-6: a PR number with no address
  # ---------------------------------------------------------------------------------------------------------------

  Rule: An item whose PR number is known but whose PR address isn't reads "#N title", with no PR link

    @ac-6
    Scenario: An item whose PR has no address reads "#N title" beside one whose PR has one
      Given item 547 "Export orders" is InProgress in stage "green"
      And item 547's open run holds PR 665
      And item 550 "Print labels" is InProgress in stage "address"
      And item 550's open run holds PR 667 with no address
      When the operator opens Floor
      Then item 547's row in "Production Line" reads "#547 / PR #665 Export orders"
      And item 550's row in "Production Line" reads "#550 Print labels"
      And item 550's row in "Production Line" has no PR link

    @ac-6
    Scenario: An older run's PR doesn't stand in for a newer PR with no address
      Given item 547 "Export orders" is InProgress in stage "green"
      And item 547's open run holds PR 665
      And item 551 "Archive rows" is InProgress in stage "address"
      And item 551 had an earlier run, now ended, holding PR 645, which is closed
      And item 551's open run holds PR 668 with no address
      When the operator opens Floor
      Then item 547's row in "Production Line" reads "#547 / PR #665 Export orders"
      And item 551's row in "Production Line" reads "#551 Archive rows"
      And item 551's row in "Production Line" has no PR link

  # ---------------------------------------------------------------------------------------------------------------
  # AC-7: the title still opens Run detail
  # ---------------------------------------------------------------------------------------------------------------

  Rule: In every list, the title of a row that names a PR opens the item's Run detail

    @ac-7
    Scenario: The title opens Run detail from "Production Line"
      Given item 547 "Export orders" is InProgress in stage "green"
      And item 547's open run holds PR 665
      When the operator opens Floor
      Then item 547's row in "Production Line" reads "#547 / PR #665 Export orders"
      And the title "Export orders" in item 547's row in "Production Line" opens item 547's Run detail

    @ac-7
    Scenario: The title opens Run detail from "Waiting on you"
      Given item 614 "Fix login" is InReview with PR 682 open
      When the operator opens Floor
      Then item 614's row in "Waiting on you" reads "#614 / PR #682 Fix login"
      And the title "Fix login" in item 614's row in "Waiting on you" opens item 614's Run detail

    @ac-7
    Scenario: The title opens Run detail from "Failed"
      Given item 482 "Broken import" is Failed after the event "retries_exhausted"
      And item 482's newest run has ended, holding PR 640, which is closed
      When the operator opens Floor
      Then item 482's row in "Failed" reads "#482 / PR #640 Broken import"
      And the title "Broken import" in item 482's row in "Failed" opens item 482's Run detail
