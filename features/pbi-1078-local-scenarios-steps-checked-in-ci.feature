@pbi-1078
Feature: Every @local scenario has one definition for each of its steps, and CI fails when one doesn't
  CI leaves out the scenarios tagged @local, since they need the owner's machine. So nothing in CI notices when a step
  of theirs loses its only definition or gains a second one. That has happened: #156's scenario "aspire run starts the
  worker beside today's control plane, and a queued item still starts" has two steps with no definition, so the owner
  can't run it.
  With this item those two steps are defined again, and the suite CI runs checks the steps of every @local scenario
  without running any of them.
  "The suite CI runs" is what CI's test jobs run on each push: the unit tests, `npm test`, and the scenarios
  `npm run bdd -- --tags "not @local"` selects. "The @local step check" is the part of that suite that looks at
  the steps of the @local scenarios. To stay quick, a scenario here runs that part alone, and first makes sure that it belongs to
  the suite CI runs. A check that only the owner or the merge check runs doesn't count.
  Each change to a feature file or a step file is made in a scratch copy, never in the checkout itself.

  Rule: Every step of every @local scenario matches exactly one step definition

    @ac-1
    Scenario: A dry run of every @local scenario finds no undefined and no ambiguous step
      When a dry run covers every scenario tagged @local in this checkout
      Then the dry run lists at least one scenario, and leaves out none that is tagged @local
      And the dry run reports no undefined step
      And the dry run reports no ambiguous step

    @ac-1
    Scenario: The suite CI runs holds an @local step check, and it passes on the code as it stands
      Given a scratch copy of the code whose @local scenarios are left as they are
      When the @local step check runs in the scratch copy as part of the suite CI runs
      Then the suite CI runs includes an @local step check
      And the @local step check passes

  Rule: CI fails on a second definition of a step that only an @local scenario uses, and names the step and both files

    @ac-2
    Scenario: A second step file defines a step that only an @local scenario uses
      Given a scratch copy of the code with one more @local scenario, whose step "the owner waters the office plant" no other scenario uses
      And in the scratch copy the step files "features/steps/scratch-one.steps.ts" and "features/steps/scratch-two.steps.ts" each define "the owner waters the office plant"
      When the @local step check runs in the scratch copy as part of the suite CI runs
      Then the @local step check fails
      And the failure names the step "the owner waters the office plant" as ambiguous
      And the failure names both "features/steps/scratch-one.steps.ts" and "features/steps/scratch-two.steps.ts" for that step

    @ac-2
    Scenario: A second definition in different words that matches the same @local step is caught too
      Given a scratch copy of the code with one more @local scenario, whose step "the owner waters the office plant" no other scenario uses
      And in the scratch copy the step file "features/steps/scratch-one.steps.ts" defines "the owner waters the office plant"
      And in the scratch copy the step file "features/steps/scratch-two.steps.ts" defines "the owner waters the office {word}"
      When the @local step check runs in the scratch copy as part of the suite CI runs
      Then the @local step check fails
      And the failure names the step "the owner waters the office plant" as ambiguous
      And the failure names both "features/steps/scratch-one.steps.ts" and "features/steps/scratch-two.steps.ts" for that step

  Rule: CI fails on an @local scenario with a step that has no definition, and names the scenario and the step

    @ac-3
    Scenario: An @local scenario has a step that no step file defines
      Given a scratch copy of the code with one more @local scenario, "The plant survives the week", whose step "the owner waters the office plant" has no definition
      When the @local step check runs in the scratch copy as part of the suite CI runs
      Then the @local step check fails
      And the failure names the scenario "The plant survives the week" with the undefined step "the owner waters the office plant"

    @ac-3
    Scenario: A scenario that is @local only through its feature's tag is checked too
      Given a scratch copy of the code with one more feature tagged @local, whose untagged scenario "The plant survives the week" has the step "the owner waters the office plant" with no definition
      When the @local step check runs in the scratch copy as part of the suite CI runs
      Then the @local step check fails
      And the failure names the scenario "The plant survives the week" with the undefined step "the owner waters the office plant"

    @ac-3
    Scenario: Two @local scenarios that use the same undefined step are both named
      Given a scratch copy of the code with two more @local scenarios, "The plant survives the week" and "The plant survives the month", which both use the step "the owner waters the office plant" with no definition
      When the @local step check runs in the scratch copy as part of the suite CI runs
      Then the @local step check fails
      And the failure names the scenario "The plant survives the week" with the undefined step "the owner waters the office plant"
      And the failure names the scenario "The plant survives the month" with the undefined step "the owner waters the office plant"
