@pbi-949
Feature: A merge that changes only files under .claude/ asks for no factory restart
  When `main` moves on, the worker checks which files changed. If the control plane or the worker runs one of them,
  the cell image isn't rebuilt and Floor shows a banner saying a restart is needed. If neither does, the cell image
  is rebuilt from `main`'s newest commit and the factory carries on.
  Files under `.claude/`, such as the watch-floor skill, are for people's own Claude sessions, and no factory process
  runs them. Before this item, a change to one still asked for a restart.
  With this item, files under the repo's top-level `.claude/` count as files no process runs, the same as `docs/` and
  `.github/`. A change to code the control plane or the worker runs still asks for a restart, whatever else changed.
  These scenarios run the worker's check against a fake `main` and a fake image builder.

  Background:
    Given the cell image "factory-cell:local" was built from commit "aaa111"
    And the factory last saw `main` at commit "aaa111"

  Rule: A change on main to files under .claude/ alone asks for no restart

    @ac-1
    Scenario: A change to the watch-floor skill asks for no restart, and the cell image is rebuilt
      Given `main` gains commit "bbb222" that changes only ".claude/skills/watch-floor/SKILL.md"
      When the factory polls once
      Then Floor doesn't say a restart is needed
      And the worker log doesn't name ".claude/skills/watch-floor/SKILL.md" as a reason for the restart
      And the cell image "factory-cell:local" has been rebuilt from commit "bbb222"

    @ac-1
    Scenario Outline: Any other file under .claude/ asks for no restart either
      Given `main` gains commit "bbb222" that changes only "<file>"
      When the factory polls once
      Then Floor doesn't say a restart is needed
      And the cell image "factory-cell:local" has been rebuilt from commit "bbb222"

      Examples:
        | file                                       |
        | .claude/skills/watch-floor/watch-floor.mjs |
        | .claude/settings.json                      |

    @ac-1
    Scenario: A .claude/ change alongside a docs change asks for no restart
      Given `main` gains commit "bbb222" that changes ".claude/skills/watch-floor/SKILL.md" and "docs/README.md"
      When the factory polls once
      Then Floor doesn't say a restart is needed
      And the cell image "factory-cell:local" has been rebuilt from commit "bbb222"

    @ac-1
    Scenario: A worker that starts while main is ahead by a .claude/ change asks for no restart
      Given `main` gains commit "bbb222" that changes only ".claude/skills/watch-floor/SKILL.md"
      When the worker starts
      Then Floor doesn't say a restart is needed
      And the cell image "factory-cell:local" has been built from commit "bbb222"

  Rule: A change to code the control plane or the worker runs still asks for a restart, whatever changed under .claude/

    @ac-2 @regression
    Scenario: A commit that changes a .claude/ file and a control plane file asks for a restart
      Given `main` gains commit "bbb222" that changes ".claude/skills/watch-floor/SKILL.md" and "src/control/cell-api.ts"
      When the factory polls once
      Then Floor says a restart is needed to pick up commit "bbb222"
      And the worker log says commit "bbb222" needs a restart because of "src/control/cell-api.ts"
      And the cell image has not been built

    @ac-2 @regression
    Scenario: A .claude/ commit after a control plane commit still waits for the restart
      Given `main` gains commit "bbb222" that changes "src/control/cell-api.ts"
      And `main` then gains commit "ccc333" that changes only ".claude/skills/watch-floor/SKILL.md"
      When the factory polls once
      Then Floor says a restart is needed to pick up commit "ccc333"
      And the cell image has not been built

    @ac-2 @regression
    Scenario: A .claude folder inside src/control/ still counts as control plane code
      Given `main` gains commit "bbb222" that changes only "src/control/.claude/settings.json"
      When the factory polls once
      Then Floor says a restart is needed to pick up commit "bbb222"
      And the cell image has not been built

  Rule: The design spec says files under .claude/ are files no process runs

    @ac-3
    Scenario: The spec's sentence that lists the files no process runs names files under .claude/
      When a reader reads the design spec's sentence that lists the files no process runs
      Then that sentence names files under ".claude/" among them
