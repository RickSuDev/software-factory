@pbi-1197
Feature: The test suite's Docker images are downloaded before the tests, with another try when Docker Hub fails, so one bad answer can't fail a scenario
  On CI the test suite starts its Postgres from the Docker image `postgres:17`. Today each test that needs it asks
  Docker for the image as it starts, so when Docker Hub answers that one download with an error such as a 502,
  that test fails, and main turns red for a reason that has nothing to do with the code.
  With this item, `npm test` and `npm run bdd` first fetch every Docker image the suite uses, before the first test
  starts. An image the machine already has isn't downloaded again. When Docker Hub fails a download, the fetch
  waits and tries again, each wait longer than the one before, up to 4 tries in all. When the 4th try fails too,
  the run stops with an error before any test runs, and the message names the image and Docker's last error.
  Where FACTORY_PG_BIN is set, as in a cell, the suite starts its Postgres from those binaries and needs no image,
  so Docker is asked for nothing.

  The scenarios run the fetch, and `npm test` and `npm run bdd`, in a scratch copy of the repo whose tests are two
  small stand-in tests. Docker there is a stand-in that keeps a list of the images it has, records each request it
  is sent, and answers each download of an image as the scenario sets. Its waits pass on a fake clock, so no
  scenario waits in real time. Unless a scenario says otherwise, FACTORY_PG_BIN isn't set.

  Rule: A download Docker Hub fails is tried again, after a wait longer than the one before

    @ac-1
    Scenario: Two failed downloads followed by a good one take 3 tries, and the tests start
      Given the machine has none of the test suite's Docker images
      And Docker Hub answers the first two downloads of "postgres:17" with a 502
      And Docker Hub answers the third download of "postgres:17" with the image
      When the images are fetched before the tests
      Then "postgres:17" was downloaded in 3 tries
      And the wait before the third try was longer than the wait before the second
      And the machine has "postgres:17"
      And the tests start

    @ac-1
    Scenario: One failed download followed by a good one takes 2 tries, after one wait
      Given the machine has none of the test suite's Docker images
      And Docker Hub answers the first download of "postgres:17" with a 502
      And Docker Hub answers the second download of "postgres:17" with the image
      When the images are fetched before the tests
      Then "postgres:17" was downloaded in 2 tries
      And the fetch waited once before trying again
      And the tests start

  Rule: When every try fails, the run stops before any test and says which image failed and why

    @ac-2
    Scenario: Every download answered with a 502 stops `npm run bdd` after 4 tries, before any scenario
      Given the machine has none of the test suite's Docker images
      And Docker Hub answers every download of "postgres:17" with a 502
      When "npm run bdd" starts
      Then "postgres:17" was tried 4 times and no more
      And each wait between those tries was longer than the one before
      And "npm run bdd" exits with an error
      And no scenario ran
      And the error message names "postgres:17"
      And the error message holds Docker's error from the 4th try

    @ac-2
    Scenario: The message gives Docker's last error, not an earlier one
      Given the machine has none of the test suite's Docker images
      And Docker Hub answers the first three downloads of "postgres:17" with a 502
      And Docker Hub answers the fourth download of "postgres:17" with a 503
      When "npm run bdd" starts
      Then "npm run bdd" exits with an error
      And no scenario ran
      And the error message names "postgres:17"
      And the error message holds Docker's 503 error

  Rule: An image the machine already has isn't downloaded again

    @ac-3
    Scenario: With every image on the machine, the fetch downloads nothing and the tests start
      Given the machine has every one of the test suite's Docker images
      When the images are fetched before the tests
      Then Docker was asked whether the machine has "postgres:17"
      And Docker was sent no download
      And the tests start

  Rule: `npm test` and `npm run bdd` download the suite's images before their first test

    @ac-4
    Scenario Outline: `<command>` on a machine without postgres:17 downloads it before the first test starts
      Given the machine has none of the test suite's Docker images
      And Docker Hub answers each download of "postgres:17" with the image
      When "<command>" starts
      Then "postgres:17" was downloaded
      And "postgres:17" was downloaded before the first test started
      And "<command>" exits without an error

      Examples:
        | command     |
        | npm test    |
        | npm run bdd |

  Rule: Where FACTORY_PG_BIN is set, the suite asks Docker for nothing

    @ac-5 @regression
    Scenario Outline: `<command>` with FACTORY_PG_BIN set and no Docker on the machine asks Docker for nothing, and the tests start
      Given FACTORY_PG_BIN is set to the Postgres binaries on the machine
      And the machine has no Docker
      When "<command>" starts
      Then nothing tried to reach Docker
      And the tests start
      And "<command>" exits without an error

      Examples:
        | command     |
        | npm test    |
        | npm run bdd |
