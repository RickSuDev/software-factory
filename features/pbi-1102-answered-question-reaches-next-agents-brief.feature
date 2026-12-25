@pbi-1102
Feature: The agent that goes on after an answered question gets the question and the owner's answer in its brief, so an answer changes what it does
  When Green or the PR addresser can't go on, the item moves to Needs input with a question, and the owner answers
  it on the item. Today the claim after the answer carries the answer as its decision, but only Specify puts an
  answer in its brief, and only after a /changes or an unlock. Green and the addresser never see the question or the
  answer, so they do just what they did before the question, and the answer changes nothing.
  With this item, the first agent that runs after the answer gets both the question and the answer in its brief.
  The answer counts as used once an attempt whose agent was briefed with it passes. Until then it waits for the next
  agent: a claim that only waits on CI and runs no agent doesn't use it, a push that cancels CI on the commit the item
  waited on doesn't drop it, and a failed attempt's retry gets it again. After it's used, no later attempt is briefed
  with it. Of two unused answers, only the newer one goes in the brief. An attempt whose brief carried an answer says
  so in its recorded message, with the time of the answer.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host and a fake clock,
  and read the briefs the fake agent was given and the attempts the cell recorded. In every scenario the item is 482,
  its base is "main" and its run has open PR 57. CI passes on every commit unless a scenario says otherwise.

  Background:
    Given a run for item 482 whose scenarios were signed off, with open PR 57
    And CI passes on every commit unless a scenario says otherwise

  Rule: The first agent that runs after an answered question gets the question and the answer in its brief

    @ac-1
    Scenario: Green's agent on the claim after the answer is briefed with Green's question and the owner's answer
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      When the next claim's cell runs from green
      Then Green's brief holds the question "Should totals round half up or half to even?"
      And Green's brief holds the answer "Round half to even, as the ledger does."

    @ac-1
    Scenario: The question and the answer are in Green's brief from its first attempt on the claim, not only on a retry
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green's agent passes on its first attempt
      When the next claim's cell runs from green
      Then Green ran 1 attempt in the next claim
      And the brief of Green's attempt 1 in the next claim holds the answer "Round half to even, as the ledger does."

    @ac-1
    Scenario: The answer reaches Green's brief even when the item went back to Green from a later stage before it asked
      Given Green's commit "c0ffee1" failed CI at the check "ci", and the item went back to Green
      And Green then asked the question "The failing test expects the old rounding. Should I change the test?" and the item moved to Needs input
      And the owner answered "Yes, the test is wrong." at "2026-12-20T10:15:00Z"
      When the next claim's cell runs from green
      Then Green's brief holds the question "The failing test expects the old rounding. Should I change the test?"
      And Green's brief holds the answer "Yes, the test is wrong."

  Rule: A claim that only waits on CI and runs no agent leaves the answer for the first claim that runs one

    @ac-2
    Scenario: The claim after the answer only waits on CI, and the claim after that gets the answer in Green's brief
      Given Green pushed "c0ffee1" and ended its claim while CI on it was still running
      And CI on "c0ffee1" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "c0ffee1"
      And the owner answered "CI is slow today; keep waiting." at "2026-12-20T10:15:00Z"
      And CI on "c0ffee1" is still running when the next claim reads it
      And the next claim's cell ran from green, ran no agent, and ended while CI was still running
      And CI then reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7301"
      When the claim after that runs from green
      Then Green's agent ran in the claim after that
      And Green's brief holds the pending-CI question about "c0ffee1"
      And Green's brief holds the answer "CI is slow today; keep waiting."

    @ac-2
    Scenario: Two claims in a row only wait on CI, and the third claim, which runs an agent, still gets the answer
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green's commit "c0ffee1" was pushed before the question, with CI on it still running
      And the next 2 claims each ran no agent and ended while CI on "c0ffee1" was still running
      And CI then reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7302"
      When the claim after those runs from green
      Then Green's brief holds the question "Should totals round half up or half to even?"
      And Green's brief holds the answer "Round half to even, as the ledger does."

  Rule: A push that cancels CI on the commit the item waited on doesn't drop the answer from the brief of the Green that starts afresh

    @ac-3
    Scenario: Someone pushes to the branch while the item waits, CI on the waited commit is cancelled, and Green's fresh brief still holds the answer
      Given Green pushed "c0ffee1" and ended its claim while CI on it was still running
      And CI on "c0ffee1" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "c0ffee1"
      And the owner answered "I pushed a fix to the workflow; go on." at "2026-12-20T10:15:00Z"
      And a person pushed "d00d001" to the item's branch, which cancelled CI on "c0ffee1"
      When the next claim's cell runs from green
      Then Green started afresh at "d00d001"
      And Green's brief holds the pending-CI question about "c0ffee1"
      And Green's brief holds the answer "I pushed a fix to the workflow; go on."

    @ac-3
    Scenario: A cancelled CI run after a question Green asked still leaves the answer in Green's fresh brief
      Given Green pushed "c0ffee1" and then asked the question "Should totals round half up or half to even?", and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And a person pushed "d00d001" to the item's branch, which cancelled CI on "c0ffee1"
      When the next claim's cell runs from green
      Then Green started afresh at "d00d001"
      And Green's brief holds the question "Should totals round half up or half to even?"
      And Green's brief holds the answer "Round half to even, as the ledger does."

  Rule: Once an attempt briefed with the answer passes, no later attempt is briefed with it

    @ac-4
    Scenario: Green passed with the answer, CI then failed on its commit, and the next Green isn't briefed with the answer again
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And the next claim's Green was briefed with that answer, passed, and pushed "c0ffee2"
      And CI then reported the check "ci" failed on "c0ffee2" at "https://github.com/acme/widgets/actions/runs/7401"
      When the claim after that runs from green
      Then the brief of the Green that passed holds the answer "Round half to even, as the ledger does."
      And the brief of the Green in the claim after that doesn't hold the answer "Round half to even, as the ledger does."
      And the brief of the Green in the claim after that doesn't hold the question "Should totals round half up or half to even?"

    @ac-4
    Scenario: Green passed with the answer, and the addresser later in the run isn't briefed with it
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green's agent passes on its first attempt
      And the PR reviewer found "Rename this variable." on its first review
      When the next claim's cell runs from green
      Then Green's brief holds the answer "Round half to even, as the ledger does."
      And the PR addresser's brief doesn't hold the answer "Round half to even, as the ledger does."

    @ac-4
    Scenario: A Green that failed with the answer and then passed on its retry uses the answer, so the next claim's agent isn't briefed with it
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green's agent fails its gate on its first attempt and passes on its second
      And Green's commit after the retry fails CI at the check "ci"
      When the next claim's cell runs from green
      And the claim after that runs from green
      Then the brief of Green's attempt 2 in the next claim holds the answer "Round half to even, as the ledger does."
      And the brief of the Green in the claim after that doesn't hold the answer "Round half to even, as the ledger does."

  Rule: An attempt briefed with the answer that fails leaves the answer for its retry

    @ac-5
    Scenario: Green failed its gate with the answer, and its retry in the same claim is briefed with the question and the answer again
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green's agent fails its gate on its first attempt and passes on its second
      When the next claim's cell runs from green
      Then the brief of Green's attempt 1 in the next claim holds the answer "Round half to even, as the ledger does."
      And the brief of Green's attempt 2 in the next claim holds the question "Should totals round half up or half to even?"
      And the brief of Green's attempt 2 in the next claim holds the answer "Round half to even, as the ledger does."

    @ac-5
    Scenario: Every retry of a Green that keeps failing is briefed with the answer
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green has 2 retries
      And Green's agent fails its gate on every attempt
      When the next claim's cell runs from green
      Then Green ran 3 attempts in the next claim
      And the brief of each of Green's 3 attempts in the next claim holds the answer "Round half to even, as the ledger does."

    @ac-5
    Scenario: The addresser failed with the answer, and its retry is briefed with the question and the answer again
      Given the PR addresser asked the question "The reviewer wants the totals module split. Split it here or in a new item?" at address, and the item moved to Needs input
      And the owner answered "Split it in a new item; leave a comment." at "2026-12-20T10:15:00Z"
      And the PR addresser fails on its first attempt and passes on its second
      When the next claim's cell runs from address
      Then the brief of the PR addresser's attempt 2 in the next claim holds the question "The reviewer wants the totals module split. Split it here or in a new item?"
      And the brief of the PR addresser's attempt 2 in the next claim holds the answer "Split it in a new item; leave a comment."

  Rule: Of two unused answers in one run, only the newer one goes in the brief

    @ac-6
    Scenario: A question Green asked and a pending-CI question were both answered before any agent ran, and Green gets only the newer answer
      Given Green pushed "c0ffee1", then asked the question "Should totals round half up or half to even?", and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And the next claim ran no agent and ended while CI on "c0ffee1" was still running
      And CI on "c0ffee1" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "c0ffee1"
      And the owner answered "CI is slow today; keep waiting." at "2026-12-20T12:30:00Z"
      And CI then reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7601"
      When the claim after that runs from green
      Then Green's brief holds the pending-CI question about "c0ffee1"
      And Green's brief holds the answer "CI is slow today; keep waiting."
      And Green's brief doesn't hold the answer "Round half to even, as the ledger does."
      And Green's brief doesn't hold the question "Should totals round half up or half to even?"

    @ac-6
    Scenario: Green asked again while briefed with the first answer, and its next brief holds only the second answer
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And the next claim's Green, briefed with that answer, asked the question "Does half to even apply to tax lines too?" and the item moved to Needs input
      And the owner answered "Yes, to every line." at "2026-12-20T12:30:00Z"
      When the claim after that runs from green
      Then Green's brief holds the question "Does half to even apply to tax lines too?"
      And Green's brief holds the answer "Yes, to every line."
      And Green's brief doesn't hold the answer "Round half to even, as the ledger does."

  Rule: A question asked at Address and answered reaches the addresser's brief on the next claim

    @ac-7
    Scenario: The addresser's question and the owner's answer are in the addresser's brief on the next claim
      Given the PR reviewer found "Split the totals module." on its first review
      And the PR addresser asked the question "The reviewer wants the totals module split. Split it here or in a new item?" at address, and the item moved to Needs input
      And the owner answered "Split it in a new item; leave a comment." at "2026-12-20T10:15:00Z"
      When the next claim's cell runs from address
      Then the PR addresser's brief holds the question "The reviewer wants the totals module split. Split it here or in a new item?"
      And the PR addresser's brief holds the answer "Split it in a new item; leave a comment."

    @ac-7
    Scenario: The addresser's brief still holds the review threads it must answer, next to the question and the answer
      Given the PR reviewer found "Split the totals module." on its first review
      And the PR addresser asked the question "The reviewer wants the totals module split. Split it here or in a new item?" at address, and the item moved to Needs input
      And the owner answered "Split it in a new item; leave a comment." at "2026-12-20T10:15:00Z"
      When the next claim's cell runs from address
      Then the PR addresser's brief holds the answer "Split it in a new item; leave a comment."
      And the PR addresser's brief names the thread "Split the totals module."

    @ac-7
    Scenario: A question a trusted person's thread led the addresser to ask reaches its brief with the answer
      Given a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser asked the question "Is the tax table the source of truth for rates?" at address, and the item moved to Needs input
      And the owner answered "Yes, read rates from the tax table." at "2026-12-20T10:15:00Z"
      When the next claim's cell runs from address
      Then the PR addresser's brief holds the question "Is the tax table the source of truth for rates?"
      And the PR addresser's brief holds the answer "Yes, read rates from the tax table."

  Rule: An attempt whose brief carried an answer says so in its recorded message, with the time of the answer

    @ac-8
    Scenario: Green's attempt briefed with the answer records that it was, and when the owner answered
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green's agent passes on its first attempt
      When the next claim's cell runs from green
      Then the message recorded for Green's attempt 1 in the next claim says its brief carried the owner's answer
      And the message recorded for Green's attempt 1 in the next claim gives the answer's time "2026-12-20T10:15:00Z"

    @ac-8
    Scenario: A failed attempt briefed with the answer records it too, and so does its retry
      Given Green asked the question "Should totals round half up or half to even?" and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And Green's agent fails its gate on its first attempt and passes on its second
      When the next claim's cell runs from green
      Then the message recorded for Green's attempt 1 in the next claim says its brief carried the owner's answer
      And the message recorded for Green's attempt 1 in the next claim gives the answer's time "2026-12-20T10:15:00Z"
      And the message recorded for Green's attempt 2 in the next claim gives the answer's time "2026-12-20T10:15:00Z"

    @ac-8
    Scenario: The addresser's attempt briefed with the answer records it, and a later attempt briefed with none doesn't
      Given the PR addresser asked the question "The reviewer wants the totals module split. Split it here or in a new item?" at address, and the item moved to Needs input
      And the owner answered "Split it in a new item; leave a comment." at "2026-12-20T10:15:00Z"
      And the PR addresser passes on its first attempt
      And the PR reviewer found "Leave the comment the owner asked for." on its next review
      When the next claim's cell runs from address
      Then the message recorded for the PR addresser's first attempt in the next claim gives the answer's time "2026-12-20T10:15:00Z"
      And the message recorded for the PR addresser's second attempt in the next claim doesn't say its brief carried an answer

    @ac-8
    Scenario: The attempt records the time of the newer answer it was briefed with, not the older one
      Given Green pushed "c0ffee1", then asked the question "Should totals round half up or half to even?", and the item moved to Needs input
      And the owner answered "Round half to even, as the ledger does." at "2026-12-20T10:15:00Z"
      And the next claim ran no agent and ended while CI on "c0ffee1" was still running
      And CI on "c0ffee1" stayed pending for 60 minutes, and the item moved to Needs input with the pending-CI question about "c0ffee1"
      And the owner answered "CI is slow today; keep waiting." at "2026-12-20T12:30:00Z"
      And CI then reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7801"
      When the claim after that runs from green
      Then the message recorded for Green's attempt 1 in the claim after that gives the answer's time "2026-12-20T12:30:00Z"
      And the message recorded for Green's attempt 1 in the claim after that doesn't give the time "2026-12-20T10:15:00Z"
