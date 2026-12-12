import assert from "node:assert/strict";
import { test } from "node:test";
import { basePassedAnswer, CI_BACK_TO_GREEN, CI_TO_GREEN_SINCE, isBasePassedAnswer, olderCiFailedQuestion, onlyCiFailures } from "./questions.ts";

test("an \"Address failed\" question naming one CI failure is one the factory answers (PBI 317)", () => {
  assert.equal(onlyCiFailures("Address failed:\n- CI failed on m3rge01"), true);
});

test("one naming several CI failures, with what each commit was, is too (PBI 317)", () => {
  assert.equal(onlyCiFailures("Address failed:\n- CI failed on m3rge01\n- CI failed on m3rge01\n- CI failed on m3rge02, the PR addresser's fix for the PR review's findings"), true);
  assert.equal(onlyCiFailures("Address failed:\r\n- CI failed on abc1234, the PR addresser's fix: the check \"ci\" failed, https://x/1. Failing tests: \"a\".\r\n"), true);
});

test("one naming anything besides CI failures isn't (PBI 317)", () => {
  assert.equal(onlyCiFailures("Address failed:\n- CI failed on m3rge01\n- the locked scenario file \"features/pbi-12-poller.feature\" changed"), false);
  assert.equal(onlyCiFailures("Address failed:\n- Definition of Done failed: `npm test` exited 1"), false);
  assert.equal(onlyCiFailures("Address failed:"), false);
  assert.equal(onlyCiFailures("Address failed: CI failed on the PR"), false);
  assert.equal(onlyCiFailures("no CI ran on the PR"), false);
  assert.equal(onlyCiFailures("Green failed:\n- CI failed on m3rge01"), false);
});

test("the factory's answer says it sends the item back to Green to fix the CI failure (PBI 317)", () => {
  assert.match(CI_BACK_TO_GREEN, /\bGreen\b/);
  assert.match(CI_BACK_TO_GREEN, /CI failure/);
  assert.match(CI_BACK_TO_GREEN, /\bfix\b/);
});

test("only a CI-only question asked before #292 shipped is one the factory answers, since address still asks it (PBI 317)", () => {
  const body = "Address failed:\n- CI failed on abc1234, the PR addresser's fix: the check \"ci\" failed, https://x/1.";
  assert.equal(olderCiFailedQuestion(body, new Date(CI_TO_GREEN_SINCE.getTime() - 1)), true);
  assert.equal(olderCiFailedQuestion(body, CI_TO_GREEN_SINCE), false);
  assert.equal(olderCiFailedQuestion(body, new Date("2026-11-16T00:00:00Z")), false);
  assert.equal(olderCiFailedQuestion("Address failed:\n- Definition of Done failed", new Date("2026-11-10T00:00:00Z")), false);
});

test("the poller's answer after the base passed is one the cell reads back as a red base's (PBI 754)", () => {
  const text = basePassedAnswer("b4se002", "main", "b4se001");
  assert.equal(text, "CI passed on b4se002, a newer commit of the base main than b4se001, where the cell failed. The factory picks the item up again at its stage and merges the base first.");
  assert.equal(isBasePassedAnswer(text), true);
});

test("an owner's answer, or none, isn't a red base's (PBI 754)", () => {
  assert.equal(isBasePassedAnswer("config/app.yml wins."), false);
  assert.equal(isBasePassedAnswer(CI_BACK_TO_GREEN), false);
  assert.equal(isBasePassedAnswer(null), false);
  assert.equal(isBasePassedAnswer(undefined), false);
});
