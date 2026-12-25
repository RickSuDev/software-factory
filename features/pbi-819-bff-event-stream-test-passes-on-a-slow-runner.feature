@pbi-819
Feature: The BFF event-stream unit test passes on a slow runner, so a stream that closes early doesn't fail CI
  The unit test "an event stream to the API closes when the browser leaves", in `src/bff/app.test.ts`,
  opens an event stream through the BFF. The stand-in API holds the stream open until its caller leaves.
  The test checks the stream is still open 300 milliseconds later, has the browser leave, and then checks
  the stream was closed by its caller.
  Before this item the test gives its BFF 150 milliseconds for an ordinary call to start its answer. On a
  slow runner the stand-in API can start its answer after those 150 milliseconds have passed. The BFF then
  gives up on the call as an ordinary call that took too long, and the stream closes before the browser leaves.
  The test fails, and CI goes red, though the BFF holds a stream open as it should once the answer has begun.
  The failure only says a time was found where none was expected, so whoever reads it can't tell who closed
  the stream.
  The first acceptance criterion's "later than the BFF's limit for an ordinary call" means later than the
  150 milliseconds the test gives its BFF today. The limit the test gives its BFF is the test's own choice,
  so a stand-in API that waits 300 or 1000 milliseconds fails today's test and passes the corrected one.
  With this item the test passes on such a runner, and it still checks that the stream stays open while the
  browser is there and closes, by its caller, only once the browser leaves. When the stream closes before the
  test has the browser leave, the test's failure message says who closed it: the API or its caller.
  "The browser leaves" means the test aborts its request to the BFF. "The caller" is the BFF, as the stand-in API
  sees it. The scenarios run that one unit test, with the stand-in API told how long to wait before it starts
  its answer, and read the test's result and its failure message.

  Rule: The test passes when the stand-in API takes longer to start its answer than the 150 milliseconds the test allowed before

    @ac-1
    Scenario Outline: The test passes when the stand-in API starts its answer <delay> milliseconds after the call
      Given the stand-in API starts its answer to the event stream <delay> milliseconds after the call comes
      When the test "an event stream to the API closes when the browser leaves" runs
      Then the test passes
      And the stand-in API recorded the stream as closed by its caller
      And the stand-in API recorded the stream as closed no earlier than the moment the browser left

      Examples:
        | delay |
        | 300   |
        | 1000  |

    @ac-1
    Scenario: The stream the test opens on a slow runner is still open the whole time the browser is there
      Given the stand-in API starts its answer to the event stream 300 milliseconds after the call comes
      When the test "an event stream to the API closes when the browser leaves" runs
      Then the test passes
      And the stand-in API recorded no close of the stream before the browser left
      And the stand-in API recorded exactly one stream for the test

  Rule: When the stream closes before the browser leaves, the test fails and its message says who closed it

    @ac-2
    Scenario: The BFF closes the stream before the browser leaves, and the failure names the caller
      Given a BFF that closes the event stream to the API 100 milliseconds after its answer starts
      And the stand-in API starts its answer to the event stream straight away
      When the test "an event stream to the API closes when the browser leaves" runs
      Then the test fails
      And its failure message says the stream closed before the browser left
      And its failure message says the stream was closed by its caller

    @ac-2
    Scenario: The stand-in API ends the stream before the browser leaves, and the failure names the API
      Given the stand-in API ends the event stream 100 milliseconds after its answer starts
      And the stand-in API starts its answer to the event stream straight away
      When the test "an event stream to the API closes when the browser leaves" runs
      Then the test fails
      And its failure message says the stream closed before the browser left
      And its failure message says the stream was closed by the API

    @ac-2
    Scenario: On a slow runner, a stream the BFF closes early still fails the test with a message naming the caller
      Given a BFF that closes the event stream to the API 100 milliseconds after its answer starts
      And the stand-in API starts its answer to the event stream 300 milliseconds after the call comes
      When the test "an event stream to the API closes when the browser leaves" runs
      Then the test fails
      And its failure message says the stream closed before the browser left
      And its failure message says the stream was closed by its caller
