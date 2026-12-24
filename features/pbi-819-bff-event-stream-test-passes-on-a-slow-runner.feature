@pbi-819
Feature: The BFF event-stream unit test passes on a slow runner, so a stream that closes early doesn't fail CI
  The unit test "an event stream to the API closes when the browser leaves", at `src/bff/app.test.ts:495`, fails now
  and then on CI. It opens an event stream through the BFF to the stand-in API, waits, checks that the stream is
  still open, then has the browser leave and checks that the browser's leaving is what closed it. On a slow runner,
  the stream is sometimes already closed when the test checks it is still open. The failure then shows only a time
  where it expected none, so the run can't tell whether the API ended the stream or the BFF's side gave up on it.
  This item makes the test pass on a slow runner and, when the stream does close early, makes its failure name who
  closed it: the API, or the caller, which is the BFF. The fix lives in the test file alone.
  "Beside the rest of `npm test`" means the test runs while the other unit tests `npm test` selects run at the same
  time, as they do on CI. "A slow runner" is one where the stand-in API takes longer to start its answer to the
  stream than the time the test's BFF gives an ordinary call to answer. The step definitions slow it on purpose.
  "The stream closes early" means it closes after it opens and before the test makes the browser leave. Who closes
  it early is a fault the test sets.

  Rule: The test passes every time it runs beside the rest of npm test, even on a slow runner

    # Passes at Red: the flake doesn't come on demand, and on a quiet machine every run passes. The scenario guards
    # it beside the rest of the suite, as CI runs it.
    @ac-1 @regression
    Scenario: The test passes on each of 50 runs in a row beside the rest of npm test
      Given the unit test "an event stream to the API closes when the browser leaves" in `src/bff/app.test.ts`
      When it runs 50 times in a row while the rest of `npm test` runs beside it
      Then all 50 runs pass
      And no run is reported as failed

    @ac-1
    Scenario: The test passes on each of 50 runs in a row on a slow runner
      Given the unit test "an event stream to the API closes when the browser leaves" in `src/bff/app.test.ts`
      And a slow runner, where the API starts its answer to the stream later than the test's BFF gives an ordinary call to answer
      When it runs 50 times in a row while the rest of `npm test` runs beside it
      Then all 50 runs pass
      And no run is reported as failed

    @ac-1
    Scenario: On a slow runner, the stream is still closed by the browser leaving
      Given the unit test "an event stream to the API closes when the browser leaves" in `src/bff/app.test.ts`
      And a slow runner, where the API starts its answer to the stream later than the test's BFF gives an ordinary call to answer
      When the test runs once
      Then the test passes
      And the API records that the stream stayed open until the browser left
      And the API records that the caller closed the stream

  Rule: When the stream closes before the browser leaves, the test fails and its message names who closed it

    @ac-2
    Scenario: The API ends the stream early, so the failure names the API
      Given the unit test "an event stream to the API closes when the browser leaves" in `src/bff/app.test.ts`
      And the API ends the event stream soon after it opens it, before the test makes the browser leave
      When the test runs once
      Then the test fails
      And its message says the stream closed before the browser left
      And its message says the API closed the stream
      And its message doesn't say the caller closed the stream

    @ac-2
    Scenario: The BFF drops the stream early, so the failure names the caller
      Given the unit test "an event stream to the API closes when the browser leaves" in `src/bff/app.test.ts`
      And the BFF's side drops its connection to the API soon after the stream opens, before the test makes the browser leave
      When the test runs once
      Then the test fails
      And its message says the stream closed before the browser left
      And its message says the caller closed the stream
      And its message doesn't say the API closed the stream

  Rule: This item changes nothing under src/ but the test file

    # Passes at Red: the criterion asks that the factory's own code stay as it is.
    @ac-3 @regression
    Scenario: The item's diff changes no file under src/ other than the BFF test file
      Given this item's branch
      When its diff against its merge base with main is read, every commit included
      Then it adds, edits, deletes or renames no file under `src/` other than `src/bff/app.test.ts`
