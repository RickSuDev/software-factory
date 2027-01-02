@pbi-589
Feature: The build fails when a test step asserts nothing or ignores an HTTP response status
  A step that can't fail weakens the red proof: its scenario is red or green for reasons the step never checks.
  #562 brought in two such steps, and only PR review caught them.
  With this item `npm test` runs "the step-definition audit" over every step definition in the repo. It fails when:
  - an outcome step asserts nothing. An outcome step is every Then step, and every other step whose text holds the
    word "passes", "fails", "is" or "returns". An assertion is an `assert` or `expect` call in the step's own body, or
    a call there to a helper on the one list of assertion helpers, such as `ranStage`
  - any step calls the raw HTTP client, `fetch`, in its own body instead of the shared HTTP step helper
  An outcome step may go without an assertion only when it carries an exemption marker that gives a reason, and the audit
  lists each one. "The shared HTTP step helper" is what steps call the factory's API with. It throws on any answer
  that isn't a 2xx, unless the step passes the status it expects.
  The audit scenarios build a practice repo and run the audit over it. The helper scenarios call the helper against a
  practice server. The scenarios of #562's steps run the real step definition and read whether it failed. Scenarios
  tagged @regression check what main does already.

  Rule: An outcome step that asserts nothing fails the audit, which names the step's text, file and line

    @ac-1
    Scenario: A Then step that asserts nothing fails the audit
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Then("the plant has been watered", async function () {   |
        | 21   | await readPlant(this);                                   |
        | 22   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "the plant has been watered" in "features/steps/pbi-900.steps.ts" at line 20

    @ac-1
    Scenario: A Then step whose text is a pattern is audited too
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Then(/^the plant has (\d+) leaves$/, function (n) {      |
        | 21   | this.leaves = Number(n);                                 |
        | 22   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "^the plant has (\d+) leaves$" in "features/steps/pbi-900.steps.ts" at line 20

    @ac-1
    Scenario Outline: A <keyword> step whose text says something <word> fails the audit when it asserts nothing
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                   |
        | 20   | <keyword>("<text>", function () {      |
        | 21   | this.seen = true;                      |
        | 22   | });                                    |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "<text>" in "features/steps/pbi-900.steps.ts" at line 20

      Examples:
        | keyword | word    | text                           |
        | When    | passes  | the plant check runs and passes |
        | When    | fails   | the plant check runs and fails |
        | Given   | is      | the plant is watered           |
        | When    | returns | the plant check returns a leaf |

    @ac-1
    Scenario: A Given or When step whose text states no outcome needs no assertion
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Given("this island has a plant", function () {           |
        | 21   | this.plant = true;                                       |
        | 22   | });                                                      |
        | 30   | When("the owner waters the plant", function () {         |
        | 31   | this.watered = true;                                     |
        | 32   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit passes

    @ac-1
    Scenario Outline: A Then step that asserts directly passes the audit
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Then("the plant has been watered", function () {         |
        | 21   | <assertion>                                              |
        | 22   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit passes

      Examples:
        | assertion                          |
        | assert.equal(this.watered, true);  |
        | assert(this.watered);              |
        | expect(this.watered).toBe(true);   |

    @ac-1
    Scenario: An assertion in a comment or in the next step doesn't count
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Then("the plant has been watered", function () {         |
        | 21   | // assert.equal(this.watered, true);                     |
        | 22   | });                                                      |
        | 30   | Then("the plant has grown", function () {                |
        | 31   | assert.equal(this.grown, true);                          |
        | 32   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "the plant has been watered" in "features/steps/pbi-900.steps.ts" at line 20
      And the audit doesn't name the step "the plant has grown"

    @ac-1
    Scenario: Every step that asserts nothing is named, in every step file
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Then("the plant has been watered", function () {         |
        | 21   | this.seen = true;                                        |
        | 22   | });                                                      |
      And the practice repo's step file "features/steps/pbi-901.steps.ts" has:
        | line | code                                                     |
        | 40   | Then("the plant has grown", function () {                |
        | 41   | this.seen = true;                                        |
        | 42   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "the plant has been watered" in "features/steps/pbi-900.steps.ts" at line 20
      And the audit names the step "the plant has grown" in "features/steps/pbi-901.steps.ts" at line 40

  Rule: A call to a helper on the one list of assertion helpers counts as an assertion

    @ac-2
    Scenario: A step that calls ranStage isn't reported, while one beside it that asserts nothing is
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | When("the cell runs green and green passes", function () { |
        | 21   | ranStage(this, "green");                                 |
        | 22   | });                                                      |
        | 30   | When("the cell runs red and red passes", function () {   |
        | 31   | runCell(this, "red");                                    |
        | 32   | });                                                      |
      And the practice repo uses this repo's own list of assertion helpers
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "the cell runs red and red passes" in "features/steps/pbi-900.steps.ts" at line 30
      And the audit doesn't name the step "the cell runs green and green passes"

    @ac-2
    Scenario: A helper counts once it is on the list, and a helper that isn't on it doesn't
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Then("the plant has been watered", function () {         |
        | 21   | plantWasWatered(this);                                   |
        | 22   | });                                                      |
        | 30   | Then("the plant has grown", function () {                |
        | 31   | plantHasGrown(this);                                     |
        | 32   | });                                                      |
      And the practice repo's list of assertion helpers holds only "plantWasWatered"
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "the plant has grown" in "features/steps/pbi-900.steps.ts" at line 30
      And the audit doesn't name the step "the plant has been watered"

  Rule: A step goes without an assertion only with an exemption marker that gives a reason, and the audit lists each one

    @ac-3
    Scenario: A step with the exemption marker and a reason passes the audit and is listed with its reason
      Given a practice repo with a Then step "the plant has been watered" that asserts nothing
      And the step "the plant has been watered" carries the exemption marker with the reason "the next step reads the plant"
      When the step-definition audit runs over the practice repo
      Then the step-definition audit passes
      And the audit's exemptions list the step "the plant has been watered" with the reason "the next step reads the plant"

    @ac-3
    Scenario: An exemption marker with no reason exempts nothing
      Given a practice repo with a Then step "the plant has been watered" that asserts nothing
      And the step "the plant has been watered" carries the exemption marker with no reason
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit reports the step "the plant has been watered"

    @ac-3
    Scenario: A marker exempts only its own step, and the exemptions are listed when the audit fails too
      Given a practice repo with a Then step "the plant has been watered" that asserts nothing
      And the practice repo also has a Then step "the plant has grown" that asserts nothing
      And the step "the plant has been watered" carries the exemption marker with the reason "the next step reads the plant"
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit reports the step "the plant has grown"
      And the audit's exemptions list the step "the plant has been watered" with the reason "the next step reads the plant"

  Rule: The shared HTTP step helper throws on any answer that isn't a 2xx, unless the step expects that status

    @ac-4
    Scenario Outline: With no expected status, the helper throws on a <status> and its error gives the status
      Given a practice server that answers every request with status <status>
      When a step calls the practice server through the shared HTTP step helper with no expected status
      Then the shared HTTP step helper throws an error that includes "<status>"

      Examples:
        | status |
        | 400    |
        | 404    |
        | 409    |
        | 500    |
        | 503    |

    @ac-4
    Scenario Outline: With no expected status, the helper hands a <status> back to the step
      Given a practice server that answers every request with status <status>
      When a step calls the practice server through the shared HTTP step helper with no expected status
      Then the shared HTTP step helper doesn't throw
      And the step gets an answer with status <status>

      Examples:
        | status |
        | 200    |
        | 201    |
        | 204    |

    @ac-5
    Scenario: With 409 expected, the helper doesn't throw on a 409
      Given a practice server that answers every request with status 409
      When a step calls the practice server through the shared HTTP step helper with the expected status 409
      Then the shared HTTP step helper doesn't throw
      And the step gets an answer with status 409

    @ac-5
    Scenario Outline: With 409 expected, the helper throws on a <status>
      Given a practice server that answers every request with status <status>
      When a step calls the practice server through the shared HTTP step helper with the expected status 409
      Then the shared HTTP step helper throws an error that includes "<status>"

      Examples:
        | status |
        | 200    |
        | 404    |
        | 500    |

  Rule: A step that calls the raw HTTP client instead of the shared helper fails the audit, which names the step

    @ac-6
    Scenario: A step that calls the raw HTTP client fails the audit even when it asserts
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | Then("the plant has been watered", async function () {   |
        | 21   | const r = await fetch(this.plantUrl);                    |
        | 22   | assert.equal(r.status, 200);                             |
        | 23   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "the plant has been watered" in "features/steps/pbi-900.steps.ts" at line 20

    @ac-6
    Scenario: A step that states no outcome fails the audit too when it calls the raw HTTP client
      Given a practice repo whose step file "features/steps/pbi-900.steps.ts" has:
        | line | code                                                     |
        | 20   | When("the owner waters the plant", async function () {   |
        | 21   | await fetch(this.plantUrl, { method: "POST" });          |
        | 22   | });                                                      |
      When the step-definition audit runs over the practice repo
      Then the step-definition audit fails
      And the audit names the step "the owner waters the plant" in "features/steps/pbi-900.steps.ts" at line 20

    @ac-6
    Scenario: A step that calls the shared HTTP step helper passes the audit
      Given a practice repo with a When step "the owner waters the plant" that calls the shared HTTP step helper
      When the step-definition audit runs over the practice repo
      Then the step-definition audit passes

  Rule: The step that says specify passes fails unless specify ran and passed

    @ac-7 @regression
    Scenario Outline: The step fails when specify <outcome>
      Given a practice cell "cell-a" in which specify <outcome>
      When the step 'cell "cell-a" runs specify to the end and specify passes' is run on its own
      Then the step fails

      Examples:
        | outcome                                 |
        | fails                                   |
        | doesn't run, since the run starts at red |

    @ac-7 @regression
    Scenario: The step passes when specify ran and passed
      Given a practice cell "cell-a" in which specify passes
      When the step 'cell "cell-a" runs specify to the end and specify passes' is run on its own
      Then the step passes

  Rule: A lease-renewal step fails when the renewal's answer isn't a 2xx

    @ac-8 @regression
    Scenario Outline: The step of #562 in which a cell <step> fails when the renewal is answered <status>
      Given a practice cell "cell-a" whose lease renewals are answered with status <status>
      When the step 'cell "cell-a" <step>' is run on its own
      Then the step fails
      And the step's failure gives the status <status>

      Examples:
        | step                                                      | status |
        | has renewed its lease once while specify's agent works    | 409    |
        | has renewed its lease once while specify's agent works    | 500    |
        | has renewed its lease and been told to carry on           | 409    |
        | has renewed its lease and been told to carry on           | 500    |

    @ac-8
    Scenario Outline: The plain step in which a cell renews its lease fails when the renewal is answered <status>
      Given a practice cell "cell-a" whose lease renewals are answered with status <status>
      When the step 'cell "cell-a" renews its lease' is run on its own
      Then the step fails
      And the step's failure gives the status <status>

      Examples:
        | status |
        | 409    |
        | 500    |

  Rule: This repo passes the audit, which its normal test command runs

    @ac-9
    Scenario: The normal test command runs the step-definition audit over this repo, and it passes
      When the step-definition audit runs over this repo the way `npm test` runs it
      Then the tests `npm test` runs include the step-definition audit
      And the audit has read every step definition in this repo
      And the step-definition audit passes
