@pbi-986
Feature: The spec and the plan describe the stop report for an idle worker, and the plan says where an unended claim's stage comes from
  When the BDD run goes quiet for too long, its watchdog stops it and prints a stop report on each blocked worker.
  A worker blocked in code has a JavaScript stack, and the report shows it. A worker that awaits a promise or a timer
  is idle in its event loop and has no JavaScript stack, so the report says it is idle and lists its event loop's
  active handles, such as a timer or a child process. PR #971 built that, but the spec and the Phase 0 plan still say
  that every worker is reported with a stack.
  The plan's #1347 bullet covers a cell whose process ends before its claim, and the line that then names the claim's
  stage. It says the engine tells the cell each stage it begins, and leaves out that the cell already knows the stage
  from the run's `nextStage` once the context arrives.
  These scenarios read the repo's own spec and plan. They hold the docs to what they say, not to exact wording.

  Rule: The spec says how the stop report describes a worker with a JavaScript stack and one without

    @ac-1
    Scenario: The spec says an idle worker is reported as idle with its active event-loop handles
      When a person reads the design spec's description of the watchdog's stop report
      Then the description says that a worker with a JavaScript stack is reported with that stack
      And the description says that an idle worker with no JavaScript stack is reported as idle, with its active event-loop handles

  Rule: The Phase 0 plan says the same about the stop report

    @ac-2
    Scenario: The plan says an idle worker is reported as idle with its active event-loop handles
      When a person reads the Phase 0 plan's passage on the watchdog's stop report
      Then the description says that a worker with a JavaScript stack is reported with that stack
      And the description says that an idle worker with no JavaScript stack is reported as idle, with its active event-loop handles

  Rule: The Phase 0 plan's #1347 bullet says where the claim's stage comes from, before and after the engine begins a stage

    @ac-3
    Scenario: The #1347 bullet names the run's next stage first, and the engine's report of each stage after that
      When a person reads the Phase 0 plan's #1347 bullet
      Then the bullet says that the claim's stage comes from the run's `nextStage` once the context arrives
      And the bullet says that after that the claim's stage comes from `CellDeps.onStage`
