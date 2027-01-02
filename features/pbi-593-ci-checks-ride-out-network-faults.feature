@pbi-593
Feature: /ci-checks rides out a short network fault, and says so when the network stays down
  A cell asks /ci-checks which CI checks passed or failed on a commit, and the answer comes from
  api.github.com. Today it gives up after 5 tries over two and a half minutes, so a short DNS or
  connection fault can cost a green attempt though nothing is wrong with the code. It also tries again
  after errors that another try can't help, such as a 404.
  With this item, /ci-checks tries again only after a transient error, and keeps trying until it has
  spent a budget of waiting time, 10 minutes unless the factory's config says otherwise. Each wait is
  drawn at random between 0 and a longest wait, which is 2 seconds after the first try, doubles after
  each further try and stops growing at 60 seconds. A wait that would overrun the budget is cut to what
  is left of it. When GitHub says how long to wait, /ci-checks waits at least that long, even past the
  60 seconds, but never past the budget. A budget that runs out is reported as a network fault, apart
  from a failing check.
  A "request" is one /ci-checks sends to api.github.com. Tries are numbered from 1, the first request.
  The network is a fake one and the clock is a fake one that only waiting moves, so waiting minutes takes
  none. A scenario also sets how the random draw of each wait comes out. Parking the cell while the
  network is down is not part of this item.

  Background:
    Given /ci-checks runs on a fake clock and a fake network to api.github.com
    And the factory's config sets no retry values for /ci-checks
    And every random wait of /ci-checks comes out at the longest it may be

  Rule: A transient error is tried again until GitHub answers, and the real check result comes back

    @ac-1
    Scenario: DNS fails 7 times, and the green attempt goes on with the real check result
      Given a green attempt that reads its commit's checks through /ci-checks
      And DNS resolution of api.github.com fails for the first 7 requests of /ci-checks
      And GitHub then answers that the check "ci" passed on the commit
      When the green attempt runs /ci-checks
      Then /ci-checks sent 8 requests
      And /ci-checks returns the check "ci" as passed
      And the green attempt is not failed by the network fault

    @ac-1
    Scenario: A check that really failed is still reported as failing after the network comes back
      Given DNS resolution of api.github.com fails for the first 7 requests of /ci-checks
      And GitHub then answers that the check "ci" failed on the commit
      When /ci-checks runs
      Then /ci-checks sent 8 requests
      And /ci-checks returns the check "ci" as failed
      And /ci-checks exits with the failing-checks exit code
      And /ci-checks prints no network fault message

    @ac-1
    Scenario Outline: 7 requests in a row that end in <error> are ridden out
      Given the first 7 requests of /ci-checks end in <error>
      And GitHub then answers that the check "ci" passed on the commit
      When /ci-checks runs
      Then /ci-checks sent 8 requests
      And /ci-checks returns the check "ci" as passed

      Examples:
        | error                                                  |
        | a refused connection                                   |
        | a reset connection                                     |
        | a failed TLS handshake                                 |
        | a request timeout                                      |
        | HTTP 502                                               |
        | HTTP 503                                               |
        | HTTP 504                                               |
        | HTTP 429                                               |
        | HTTP 403 with GitHub's secondary rate limit message    |

  Rule: Each wait is random, up to a longest wait that doubles from 2 seconds to 60, and all waits stay within 10 minutes

    @ac-2
    Scenario Outline: Waits drawn at <share> of the longest stay within their limits and the budget
      Given every random wait of /ci-checks comes out at <share> of the longest it may be
      And every request of /ci-checks ends in a refused connection
      When /ci-checks runs
      Then the wait after each try is between 0 seconds and the smaller of 60 seconds and 2 seconds doubled once for each earlier try
      And the waits of /ci-checks add up to no more than 10 minutes
      And /ci-checks sent more than 5 requests

      Examples:
        | share         |
        | the whole     |
        | half          |
        | a tenth       |

    @ac-2
    Scenario: The longest waits double from 2 seconds, stop at 60, and the last is cut to what is left of the budget
      Given every request of /ci-checks ends in a refused connection
      When /ci-checks runs
      Then /ci-checks waited these times, in order:
        | seconds |
        | 2       |
        | 4       |
        | 8       |
        | 16      |
        | 32      |
        | 60      |
        | 60      |
        | 60      |
        | 60      |
        | 60      |
        | 60      |
        | 60      |
        | 60      |
        | 58      |
      And /ci-checks sent 15 requests

  Rule: Any other error is permanent, so it is never tried again

    @ac-3
    Scenario Outline: <answer> fails after one request
      Given GitHub answers every request of /ci-checks with <answer>
      When /ci-checks runs
      Then /ci-checks sent exactly 1 request
      And /ci-checks fails without waiting
      And /ci-checks prints no network fault message

      Examples:
        | answer                                            |
        | HTTP 404                                          |
        | HTTP 401                                          |
        | HTTP 403 with a message about missing permission  |
        | HTTP 422                                          |

    @ac-3
    Scenario: A permanent error after transient ones ends the tries at once
      Given DNS resolution of api.github.com fails for the first 2 requests of /ci-checks
      And GitHub answers every later request of /ci-checks with HTTP 404
      When /ci-checks runs
      Then /ci-checks sent exactly 3 requests
      And /ci-checks fails on the HTTP 404
      And /ci-checks prints no network fault message

  Rule: When GitHub says how long to wait, the next request waits at least that long, within the same budget

    @ac-4
    Scenario: A 429 with Retry-After 30 holds the next request for 30 seconds
      Given every random wait of /ci-checks comes out at 0 seconds
      And GitHub answers the first request of /ci-checks with HTTP 429 and the header "Retry-After: 30"
      And GitHub then answers that the check "ci" passed on the commit
      When /ci-checks runs
      Then the second request was sent no sooner than 30 seconds after the first was answered
      And the transcript's line for the first retry gives a delay of at least 30 seconds
      And /ci-checks returns the check "ci" as passed

    @ac-4
    Scenario Outline: <answer> holds the next request for <seconds> seconds
      Given every random wait of /ci-checks comes out at 0 seconds
      And GitHub answers the first request of /ci-checks with <answer>
      And GitHub then answers that the check "ci" passed on the commit
      When /ci-checks runs
      Then the second request was sent no sooner than <seconds> seconds after the first was answered
      And the transcript's line for the first retry gives a delay of at least <seconds> seconds

      Examples:
        | answer                                                                    | seconds |
        | HTTP 429, no calls left and an x-ratelimit-reset 45 seconds ahead         | 45      |
        | HTTP 503 and a Retry-After of 30 seconds                                  | 30      |
        | HTTP 403 for the secondary rate limit and a Retry-After of 30 seconds     | 30      |
        | HTTP 429 and a Retry-After of 120 seconds, past the longest usual wait    | 120     |

    @ac-4
    Scenario: A Retry-After longer than the whole budget is not waited out
      Given GitHub answers every request of /ci-checks with HTTP 503 and the header "Retry-After: 900"
      When /ci-checks runs
      Then /ci-checks sent exactly 1 request
      And the waits of /ci-checks add up to no more than 10 minutes
      And /ci-checks exits with a code other than the failing-checks exit code

  Rule: A spent budget is reported as a network fault, never as a failing check

    @ac-5
    Scenario: The network stays unreachable until the budget is spent
      Given DNS resolution of api.github.com fails for every request of /ci-checks
      When /ci-checks runs
      Then /ci-checks exits with the network-fault exit code
      And the network-fault exit code differs from the failing-checks exit code
      And /ci-checks prints a message that starts with "ci-checks: network fault reaching api.github.com after"
      And that message gives the 15 tries made, the time they took and the DNS error
      And /ci-checks returns no check as failed

    @ac-5
    Scenario: The message gives the last error when the errors differed
      Given the first 14 requests of /ci-checks end in a reset connection
      And every later request of /ci-checks ends in HTTP 503
      When /ci-checks runs
      Then /ci-checks exits with the network-fault exit code
      And /ci-checks prints a message that starts with "ci-checks: network fault reaching api.github.com after"
      And that message gives HTTP 503 as the last error, not the reset connection

  Rule: Each retry leaves one line in the transcript

    @ac-6
    Scenario: Three retries after three different errors leave three lines
      Given the first 3 requests of /ci-checks end in these errors, in order:
        | error                |
        | a DNS failure        |
        | HTTP 503             |
        | a reset connection   |
      And GitHub then answers that the check "ci" passed on the commit
      When /ci-checks runs
      Then the transcript holds exactly these retry lines of /ci-checks, in order:
        | failed try | error class      | delay     |
        | 1          | DNS failure      | 2 seconds |
        | 2          | HTTP 503         | 4 seconds |
        | 3          | connection reset | 8 seconds |
      And each delay in those lines is the time /ci-checks then waited

  Rule: The factory's config sets the budget and the waits

    @ac-7
    Scenario: A budget of 1 minute and a cap of 10 seconds
      Given the factory's config sets a retry budget of 1 minute and a cap of 10 seconds for /ci-checks
      And every request of /ci-checks ends in a refused connection
      When /ci-checks runs
      Then no wait of /ci-checks is longer than 10 seconds
      And /ci-checks gave up once its waits added up to 1 minute
      And /ci-checks exits with the network-fault exit code

    @ac-7
    Scenario: A longer first wait
      Given the factory's config sets a first wait of 5 seconds for /ci-checks
      And the first 3 requests of /ci-checks end in a refused connection
      And GitHub then answers that the check "ci" passed on the commit
      When /ci-checks runs
      Then /ci-checks waited these times, in order:
        | seconds |
        | 5       |
        | 10      |
        | 20      |
