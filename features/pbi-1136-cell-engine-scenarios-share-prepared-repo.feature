@pbi-1136
Feature: Scenarios that run the cell engine share one prepared repo and start fewer git processes
  Many items' scenarios run the cell engine in a real git repo: a bare origin holding main, and the run's branch with
  its signed-off feature file, plus a checkout cloned from it. Today every scenario builds that starting repo from
  nothing, one git command after another, and the engine then starts many more git processes of its own. On `main`
  at b668862, one scenario whose run resumes at Green, whose Green agent makes one commit, and which goes on through
  self-review to open its PR, starts 66 git processes between its setup and the engine.
  With this item, each cucumber worker builds the starting repo once. Every scenario that runs the cell engine gets a
  copy of its own, origin and checkout both, so nothing one scenario does reaches the next. Together with fewer git
  processes in the engine, that halves the git processes such a scenario starts.
  To see this, the test runs practice scenarios with the suite's own hooks and PBI 18's run setup, one after another
  in a single cucumber worker. It records each time the starting repo is built, where each scenario's origin and
  checkout are, and every git process started while a scenario runs, counted from its first step to its last.
  "Changes" are commits, branches, and edits to files, whether made in the checkout or pushed to the origin.

  Rule: Each cucumber worker builds the starting repo once, and each scenario runs in a copy of its own

    @ac-1
    Scenario: Two scenarios in one worker share one build of the starting repo, each in its own copy
      Given a practice scenario "First run" whose signed-off run the cell engine runs
      And a practice scenario "Second run" whose signed-off run the cell engine runs
      When the two practice scenarios run one after the other in a single cucumber worker
      Then both practice scenarios are reported as passed
      And the starting repo was built once
      And "First run" and "Second run" each ran in a copy of the starting repo
      And no origin or checkout "First run" used is one "Second run" used

    @ac-1
    Scenario: Three scenarios in one worker still build the starting repo only once
      Given three practice scenarios whose signed-off runs the cell engine runs
      When the three practice scenarios run one after the other in a single cucumber worker
      Then all three practice scenarios are reported as passed
      And the starting repo was built once
      And each of the three ran in a copy of the starting repo that no other one used

    @ac-1
    Scenario: A scenario that fails still leaves the next one a copy built from the same starting repo
      Given a practice scenario "Fails" whose signed-off run the cell engine runs, and which then fails on its last step
      And a practice scenario "Comes next" whose signed-off run the cell engine runs
      When the two practice scenarios run one after the other in a single cucumber worker
      Then "Fails" is reported as failed
      And "Comes next" is reported as passed
      And the starting repo was built once
      And "Comes next" ran in a copy of the starting repo that "Fails" didn't use

  Rule: Nothing one scenario changes reaches the next scenario's copy

    @ac-2
    Scenario: A commit, a new branch and an edited file in one checkout are gone in the next scenario's checkout
      Given a practice scenario "Leaves changes" whose signed-off run the cell engine runs, and which then, in its checkout:
        | change                                     |
        | commits a new file "left-behind.txt"       |
        | creates the branch "left-behind"           |
        | changes "app.txt" to "changed" uncommitted |
      And a practice scenario "Comes next" whose signed-off run the cell engine runs, and which records its checkout when it begins
      When the two practice scenarios run one after the other in a single cucumber worker
      Then the starting repo was built once
      And "Comes next"'s checkout has no file "left-behind.txt"
      And "Comes next"'s checkout has no branch "left-behind"
      And "Comes next"'s checkout holds "app.txt" as the starting repo holds it
      And "Comes next"'s checkout is on the run's branch, at the commit the starting repo holds for it

    @ac-2
    Scenario: A commit and a branch pushed to one scenario's origin are gone from the next scenario's origin
      Given a practice scenario "Pushes changes" whose signed-off run the cell engine runs, and which then pushes a commit to the run's branch and pushes the new branch "left-behind" to its origin
      And a practice scenario "Comes next" whose signed-off run the cell engine runs, and which records its origin when it begins
      When the two practice scenarios run one after the other in a single cucumber worker
      Then the starting repo was built once
      And "Comes next"'s origin has no branch "left-behind"
      And "Comes next"'s origin holds the run's branch at the commit the starting repo holds for it

    @ac-2
    Scenario: Changes left by a scenario that failed are gone in the next scenario's checkout
      Given a practice scenario "Fails with changes" whose signed-off run the cell engine runs, and which then commits a new file "left-behind.txt", creates the branch "left-behind" and fails on its last step
      And a practice scenario "Comes next" whose signed-off run the cell engine runs, and which records its checkout when it begins
      When the two practice scenarios run one after the other in a single cucumber worker
      Then "Fails with changes" is reported as failed
      And the starting repo was built once
      And "Comes next"'s checkout has no file "left-behind.txt"
      And "Comes next"'s checkout has no branch "left-behind"

  Rule: A scenario that runs the engine through one Green stage starts at most half the git processes it did on main at b668862

    @ac-3
    Scenario: A run through one Green stage with one commit starts at most 33 git processes, half of main's 66
      Given a practice scenario "Warms up" whose signed-off run the cell engine runs
      And a practice scenario "Green once" whose run resumes at Green, whose Green agent makes one commit, and which goes on to open its PR
      When the two practice scenarios run one after the other in a single cucumber worker, counting the git processes each starts
      Then "Green once" is reported as passed
      And "Green once"'s run went through these stages, in order:
        | stage       |
        | green       |
        | self-review |
        | open-pr     |
      And "Green once"'s setup and the cell engine together started at most 33 git processes, half the 66 they started on main at b668862

    @ac-3
    Scenario: The run that starts fewer git processes still pushes Green's commit and opens its PR
      Given a practice scenario "Warms up" whose signed-off run the cell engine runs
      And a practice scenario "Green once" whose run resumes at Green, whose Green agent makes one commit, and which goes on to open its PR
      When the two practice scenarios run one after the other in a single cucumber worker, counting the git processes each starts
      Then "Green once"'s origin holds Green's commit on the run's branch
      And "Green once"'s PR body holds "Refs #482"
      And "Green once"'s setup and the cell engine together started at most 33 git processes
