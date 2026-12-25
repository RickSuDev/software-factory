@pbi-884
Feature: A merge that changes only a .factory/ policy file asks for no restart and lets the cell image rebuild
  The worker keeps the cell image current with `main` (PBI 210). When `main`'s new commits change only files
  a cell runs, or files no process runs, it rebuilds the cell image from `main`'s newest commit and Floor asks
  for no restart. When they change code the control plane or the worker runs, it builds nothing and Floor
  says a restart is needed.
  Today a change to the factory's Definition of Done, `.factory/dod.md`, counts as code the control plane
  runs, so merging a policy edit holds back the cell image until someone restarts the factory.
  With this item, a change to `.factory/dod.md` needs no restart. A merge that also changes code the control
  plane or the worker runs, such as a file under `src/scheduler/` or the shared SOP `sop/default.yml`, still
  needs a restart, as today.
  These scenarios run the worker against a fake `main` and a fake image builder, so cells and CI both run them.

  Background:
    Given the cell image "factory-cell:local" was built from commit "aaa111"
    And the factory last saw `main` at commit "aaa111"

  Rule: A merge that changes only the Definition of Done needs no restart, and the cell image is rebuilt from main's commit

    @ac-1
    Scenario: A change to the Definition of Done alone rebuilds the cell image with no restart
      Given `main` gains commit "bbb222" that changes only ".factory/dod.md"
      When the factory polls once
      Then the cell image "factory-cell:local" has been rebuilt from commit "bbb222"
      And Floor doesn't say a restart is needed
      And the control plane has not restarted
      And the worker has not restarted

    @ac-1
    Scenario: A Definition of Done change alongside a cell-side change rebuilds the cell image with no restart
      Given `main` gains commit "bbb222" that changes ".factory/dod.md" and "sop/sop.yml"
      When the factory polls once
      Then the cell image "factory-cell:local" has been rebuilt from commit "bbb222"
      And Floor doesn't say a restart is needed

    @ac-1
    Scenario: A Definition of Done change alongside a docs change rebuilds the cell image with no restart
      Given `main` gains commit "bbb222" that changes ".factory/dod.md" and "docs/README.md"
      When the factory polls once
      Then the cell image "factory-cell:local" has been rebuilt from commit "bbb222"
      And Floor doesn't say a restart is needed

    @ac-1
    Scenario: After a Definition of Done commit and a later cell-side commit, the cell image is rebuilt once, from the newest commit
      Given `main` gains commit "bbb222" that changes only ".factory/dod.md"
      And `main` then gains commit "ccc333" that changes only "sop/sop.yml"
      When the factory polls once
      Then the cell image has been built exactly once
      And the cell image "factory-cell:local" has been rebuilt from commit "ccc333"
      And Floor doesn't say a restart is needed

    @ac-1
    Scenario: A worker that starts while main is ahead by a Definition of Done change builds the cell image from main
      Given `main` gains commit "bbb222" that changes only ".factory/dod.md"
      When the worker starts
      Then the cell image "factory-cell:local" has been built from commit "bbb222"
      And Floor doesn't say a restart is needed

  Rule: A merge that changes the Definition of Done and code the control plane or the worker runs still needs a restart, as today

    @ac-2 @regression
    Scenario: A merge that changes the Definition of Done and the scheduler holds the rebuild and Floor asks for a restart
      Given `main` gains commit "bbb222" that changes ".factory/dod.md" and "src/scheduler/scheduler.ts"
      When the factory polls once
      Then the cell image has not been built
      And the cell image "factory-cell:local" was built from commit "aaa111"
      And Floor says a restart is needed to pick up commit "bbb222"

    @ac-2 @regression
    Scenario: The worker log names the scheduler file, not the Definition of Done, as the reason for the restart
      Given `main` gains commit "bbb222" that changes ".factory/dod.md" and "src/scheduler/scheduler.ts"
      When the factory polls once
      Then Floor says a restart is needed to pick up commit "bbb222"
      And the worker log says commit "bbb222" needs a restart because of "src/scheduler/scheduler.ts"

    @ac-2 @regression
    Scenario: A Definition of Done commit after a scheduler commit still waits for the restart, which picks up the newest commit
      Given `main` gains commit "bbb222" that changes only "src/scheduler/scheduler.ts"
      And `main` then gains commit "ccc333" that changes only ".factory/dod.md"
      When the factory polls once
      Then the cell image has not been built
      And Floor says a restart is needed to pick up commit "ccc333"

  Rule: A merge that changes the shared SOP still needs a restart, as today

    @ac-3 @regression
    Scenario: A change to the shared SOP holds the rebuild and Floor asks for a restart
      Given `main` gains commit "bbb222" that changes only "sop/default.yml"
      When the factory polls once
      Then the cell image has not been built
      And the cell image "factory-cell:local" was built from commit "aaa111"
      And Floor says a restart is needed to pick up commit "bbb222"

    @ac-3 @regression
    Scenario: A change to the shared SOP alongside the Definition of Done still asks for a restart
      Given `main` gains commit "bbb222" that changes ".factory/dod.md" and "sop/default.yml"
      When the factory polls once
      Then the cell image has not been built
      And Floor says a restart is needed to pick up commit "bbb222"
