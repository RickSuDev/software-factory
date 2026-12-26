@pbi-1106
Feature: The factory asks GitHub again with the last answer's ETag, so a CI read that finds nothing new doesn't count against the API limit
  While an item waits on CI, the scheduler reads CI on its commit at every tick. Today each read asks GitHub for the
  whole answer, and each answer counts against the installation's hourly API limit, even when CI hasn't changed
  since the last read. Ten items waiting on slow CI spend that limit on answers the factory already holds.
  With this item, the factory remembers each answer GitHub gave to a read, with its ETag. When it reads the same URL
  again, on the same installation or token, it sends that ETag in `If-None-Match`. GitHub answers 304 when nothing
  changed, which doesn't count against the limit, and the factory uses the answer it remembered. When something did
  change, GitHub answers 200 with the new answer, and the factory remembers that one instead.
  The factory remembers at most 500 answers. Reading a new URL when it holds 500 drops the answer used longest ago.
  An answer remembered for one installation or token is never used for another, and only plain reads carry
  `If-None-Match`: a POST, PUT, PATCH, DELETE or GraphQL request never does.
  These scenarios run the factory's own GitHub adapter and scheduler against a stand-in for GitHub that the test
  controls. The stand-in gives each answer an ETag that changes when the answer does, answers 304 to a read whose
  `If-None-Match` matches the current ETag, and records every request with its headers and the status it answered,
  so cells and CI both run them.

  Background:
    Given the factory reads GitHub as the installation "acme-install"
    And item 482 waits on CI on the commit "c0ffee1" in the repo "acme/widgets"
    And CI on "c0ffee1" is pending, with the check "ci" still running

  Rule: A second read of CI that hasn't changed asks with the first answer's ETag, gets 304, and reads the same CI state

    @ac-1
    Scenario: The scheduler's second read of unchanged CI carries the first answer's ETag and GitHub answers 304
      Given the scheduler has read CI on "c0ffee1" once
      And CI on "c0ffee1" hasn't changed since
      When the scheduler reads CI on "c0ffee1" again
      Then each request of the second read carries `If-None-Match` with the ETag GitHub gave the same URL on the first read
      And GitHub answered 304 to each request of the second read
      And the scheduler reads CI on "c0ffee1" as pending, with the check "ci" still running

    @ac-1
    Scenario: Unchanged CI that had failed is still read as failed after a 304
      Given CI on "c0ffee1" failed, with the check "ci" failed at "https://github.com/acme/widgets/actions/runs/7201"
      And the scheduler has read CI on "c0ffee1" once
      And CI on "c0ffee1" hasn't changed since
      When the scheduler reads CI on "c0ffee1" again
      Then GitHub answered 304 to each request of the second read
      And the scheduler reads CI on "c0ffee1" as failed, with the check "ci" failed at "https://github.com/acme/widgets/actions/runs/7201"

    @ac-1
    Scenario: A third read of unchanged CI still asks with the ETag and still reads the same state
      Given the scheduler has read CI on "c0ffee1" twice
      And CI on "c0ffee1" hasn't changed since the first read
      When the scheduler reads CI on "c0ffee1" again
      Then each request of the third read carries `If-None-Match` with the ETag GitHub gave the same URL on the first read
      And GitHub answered 304 to each request of the third read
      And the scheduler reads CI on "c0ffee1" as pending, with the check "ci" still running

  Rule: A read of CI that has changed gets 200 and reads the new state

    @ac-2
    Scenario: CI that passed since the last read is read as passed
      Given the scheduler has read CI on "c0ffee1" once
      And the check "ci" on "c0ffee1" has since passed
      When the scheduler reads CI on "c0ffee1" again
      Then the second read of the check runs on "c0ffee1" carried `If-None-Match` with the ETag GitHub gave it on the first read
      And GitHub answered 200 to the second read of the check runs on "c0ffee1"
      And the scheduler reads CI on "c0ffee1" as passed

    @ac-2
    Scenario: After CI changes, the next read asks with the new answer's ETag, not the old one
      Given the scheduler has read CI on "c0ffee1" once
      And the check "ci" on "c0ffee1" has since failed at "https://github.com/acme/widgets/actions/runs/7201"
      And the scheduler has read CI on "c0ffee1" again
      And CI on "c0ffee1" hasn't changed since
      When the scheduler reads CI on "c0ffee1" a third time
      Then the third read of the check runs on "c0ffee1" carries `If-None-Match` with the ETag GitHub gave it on the second read
      And GitHub answered 304 to the third read of the check runs on "c0ffee1"
      And the scheduler reads CI on "c0ffee1" as failed, with the check "ci" failed at "https://github.com/acme/widgets/actions/runs/7201"

  Rule: Many items waiting on unchanged CI cost one full answer per URL, however many ticks pass

    @ac-3
    Scenario: 10 items waiting on unchanged CI over 20 ticks get at most one 200 per URL and 304 for the rest
      Given 10 items wait on CI, each on its own commit in the repo "acme/widgets"
      And CI on none of those commits changes
      When the scheduler ticks 20 times
      Then GitHub answered 200 at most once for each URL the scheduler read
      And GitHub answered 304 to every other request the scheduler sent
      And GitHub answered 304 to at least one request for each of the 10 commits

    @ac-3
    Scenario: When one of the 10 items' CI changes mid-way, only its URL gets a second 200
      Given 10 items wait on CI, each on its own commit in the repo "acme/widgets"
      And CI on none of those commits changes, except item 482's check "ci" on "c0ffee1" passes after the 10th tick
      When the scheduler ticks 20 times
      Then GitHub answered 200 to the check runs on "c0ffee1" exactly twice
      And GitHub answered 200 at most once for each other URL the scheduler read
      And GitHub answered 304 to every other request the scheduler sent

  Rule: The factory remembers at most 500 answers, and drops the one used longest ago

    @ac-4
    Scenario: Reading a new URL when 500 answers are remembered drops the one used longest ago
      Given the factory has remembered answers for 500 URLs, read one after another, the first being "/repos/acme/widgets/commits/a0001/check-runs"
      When the factory reads a new URL "/repos/acme/widgets/commits/b0001/check-runs"
      And the factory reads the second of the 500 URLs again
      And the factory reads "/repos/acme/widgets/commits/a0001/check-runs" again
      Then the read of "/repos/acme/widgets/commits/a0001/check-runs" carried no `If-None-Match`
      And GitHub answered 200 to it
      And the read of the second of the 500 URLs carried `If-None-Match` with the ETag GitHub gave it before

    @ac-4
    Scenario: An answer used again recently isn't the one dropped, even if it was read first
      Given the factory has remembered answers for 500 URLs, read one after another, the first being "/repos/acme/widgets/commits/a0001/check-runs"
      And the factory has read "/repos/acme/widgets/commits/a0001/check-runs" again and GitHub answered 304
      When the factory reads a new URL "/repos/acme/widgets/commits/b0001/check-runs"
      And the factory reads "/repos/acme/widgets/commits/a0001/check-runs" again
      And the factory reads the second of the 500 URLs again
      Then the read of "/repos/acme/widgets/commits/a0001/check-runs" carried `If-None-Match` with the ETag GitHub gave it before
      And GitHub answered 304 to it
      And the read of the second of the 500 URLs carried no `If-None-Match`

    @ac-4
    Scenario: Below 500 remembered answers, reading a new URL drops none
      Given the factory has remembered answers for 499 URLs, read one after another, the first being "/repos/acme/widgets/commits/a0001/check-runs"
      When the factory reads a new URL "/repos/acme/widgets/commits/b0001/check-runs"
      And the factory reads "/repos/acme/widgets/commits/a0001/check-runs" again
      Then the read of "/repos/acme/widgets/commits/a0001/check-runs" carried `If-None-Match` with the ETag GitHub gave it before
      And GitHub answered 304 to it

  Rule: An answer remembered for one installation or token is never used for another

    @ac-5
    Scenario: Another installation reading the same URL sends no ETag and gets its own answer
      Given the installation "acme-install" has read the check runs on "c0ffee1" and GitHub answered with the check "ci" still running
      And GitHub shows the installation "other-install" the check runs on "c0ffee1" with the check "ci" passed
      When the installation "other-install" reads the check runs on "c0ffee1"
      And the installation "acme-install" reads the check runs on "c0ffee1" again
      Then the read by "other-install" carried no `If-None-Match`
      And GitHub answered 200 to the read by "other-install"
      And "other-install" reads the check "ci" on "c0ffee1" as passed
      And the read by "acme-install" carried `If-None-Match` with the ETag GitHub gave it before
      And "acme-install" reads the check "ci" on "c0ffee1" as still running

    @ac-5
    Scenario: A cell's token reading a URL the installation read sends no ETag and never gets the installation's answer
      Given the installation "acme-install" has read the check runs on "c0ffee1" and GitHub answered with the check "ci" still running
      And GitHub answers the cell token for run 482 with a 404 for the check runs on "c0ffee1"
      When the cell token for run 482 reads the check runs on "c0ffee1"
      And the installation "acme-install" reads the check runs on "c0ffee1" again
      Then the read by the cell token carried no `If-None-Match`
      And the cell token's read fails as not found, not with the installation's answer
      And the read by "acme-install" carried `If-None-Match` with the ETag GitHub gave it before

    @ac-5
    Scenario: A 304 GitHub sends to a token it never answered isn't filled with another token's answer
      Given the installation "acme-install" has read the check runs on "c0ffee1" and GitHub answered with the check "ci" still running
      And GitHub answers the next read by the installation "other-install" of the check runs on "c0ffee1" with 304 and no body
      When the installation "other-install" reads the check runs on "c0ffee1"
      Then "other-install" doesn't read the check "ci" on "c0ffee1" as still running
      And the installation "acme-install" reading the check runs on "c0ffee1" again carries `If-None-Match` with the ETag GitHub gave it before

  Rule: Only plain reads carry If-None-Match; requests that change things, and GraphQL, never do

    @ac-6
    Scenario Outline: A <method> request to a URL the factory has read carries no If-None-Match, and the next read still does
      Given the factory has read "/repos/acme/widgets/issues/482/comments" and GitHub gave it an ETag
      When the factory sends a <method> request to "/repos/acme/widgets/issues/482/comments"
      And the factory reads "/repos/acme/widgets/issues/482/comments" again
      Then the <method> request carried no `If-None-Match`
      And the read after it carried `If-None-Match` with the ETag GitHub gave it before

      Examples:
        | method |
        | POST   |
        | PUT    |
        | PATCH  |
        | DELETE |

    @ac-6
    Scenario: A GraphQL request carries no If-None-Match, even when the same query was sent before
      Given the factory has sent the board query for "acme" project 7 to GitHub's GraphQL endpoint and GitHub gave the answer an ETag
      And the factory has read the check runs on "c0ffee1" and GitHub gave it an ETag
      When the factory sends the same board query again
      And the factory reads the check runs on "c0ffee1" again
      Then the second GraphQL request carried no `If-None-Match`
      And the second read of the check runs on "c0ffee1" carried `If-None-Match` with the ETag GitHub gave it before
