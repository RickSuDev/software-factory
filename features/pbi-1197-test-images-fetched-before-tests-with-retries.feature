@pbi-1197
Feature: The test suite's Docker images are downloaded before the tests, with tries again when Docker Hub fails
  Today a test that needs `postgres:17` downloads it from Docker Hub when that test starts. When Docker Hub answers
  that one download with an error, such as a 502, the test fails and CI turns red, though nothing in the code is wrong.
  With this item, `npm test` and `npm run bdd` first fetch every Docker image the suite uses, before any test starts.
  An image the machine already has is not downloaded again. A download Docker Hub fails is tried again after a wait,
  each wait longer than the one before, up to 4 tries in all. When the 4th try fails too, the run stops with an error
  before any test runs, and its message names the image and Docker's last error.

  The scenarios run the suite's image fetch, and `npm test` and `npm run bdd`, with a stand-in for Docker in place of
  the real one. The stand-in knows which images the machine has, answers each download as the scenario sets, and
  records each download try and when it happened. Its waits are shortened, so no scenario waits on real back-off.
  Where a scenario starts `npm test` or `npm run bdd`, the tests are narrowed to one stand-in test that records when
  it starts.

  Rule: A download Docker Hub fails is tried again, after a longer wait each time

    @ac-1
    Scenario: Two 502s and then a success take 3 tries, each wait longer than the last, and the tests start
      Given a machine without "postgres:17"
      And Docker Hub answers the first two downloads of "postgres:17" with a 502 and the third with the image
      When the images are fetched before the tests
      Then "postgres:17" was downloaded in 3 tries
      And the wait before the 3rd try was longer than the wait before the 2nd
      And the machine has "postgres:17"
      And the tests start

    @ac-1
    Scenario: One 502 and then a success take 2 tries, and the tests start
      Given a machine without "postgres:17"
      And Docker Hub answers the first download of "postgres:17" with a 502 and the second with the image
      When the images are fetched before the tests
      Then "postgres:17" was downloaded in 2 tries
      And the tests start

  Rule: After 4 failed tries the run stops before any test, naming the image and Docker's last error

    @ac-2
    Scenario: Every download answered with a 502 stops npm run bdd after 4 tries, before any scenario runs
      Given a machine without "postgres:17"
      And Docker Hub answers every download of "postgres:17" with a 502
      When "npm run bdd" starts
      Then "postgres:17" was tried 4 times and no more
      And "npm run bdd" exits with an error
      And no scenario ran
      And the error message names "postgres:17"
      And the error message holds the error Docker gave for the 4th try

  Rule: An image the machine already has is not downloaded again

    @ac-3
    Scenario: With every image already on the machine, nothing is downloaded and the tests start
      Given a machine that already has every Docker image the suite uses
      When the images are fetched before the tests
      Then Docker Hub was asked for no download
      And the fetch reports each of the suite's images as already on the machine
      And the tests start

  Rule: npm test and npm run bdd each fetch the images before their first test

    @ac-4
    Scenario Outline: <command> downloads postgres:17 before its first test starts
      Given a machine without "postgres:17"
      And Docker Hub answers every download of "postgres:17" with the image
      When "<command>" starts
      Then "postgres:17" was downloaded
      And the download finished before the first test started

      Examples:
        | command     |
        | npm test    |
        | npm run bdd |
