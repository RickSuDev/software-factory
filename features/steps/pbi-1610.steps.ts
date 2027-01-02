// Step definitions for features/pbi-1610-squash-commit-mentions-no-one.feature.
//
// The scenarios run PBI 12's poller against its fake repo host, through PBI 181's steps and #1132's merge steps ("PR 57
// is ready for the factory to merge", its title, its two commits, "the factory sent no commit message with the merge").
// The fake builds the squash commit's message as GitHub does, from what the merge sent or else the PR's title or its
// only commit, and keeps it as the PR's `mergeMessage`. The Thens here read that message's first line.
//
// The checks for a mention and a marker are written out here, not taken from src/core, so they can't share its mistakes.
import { Before, Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { long, testDb } from "./pbi-8.steps.ts";
import { ctx as pollCtx, polled } from "./pbi-12.steps.ts";
import { prOf } from "./pbi-181.steps.ts";

const MARKER = /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]/i;

/** The names `line` mentions outside backticks. An `@` right after a letter or digit is part of an email address. */
const bareMentions = (line: string): string[] => line.replace(/(`+)[^`]+\1/g, " ").match(/(?<![A-Za-z0-9])@[A-Za-z0-9][\w-]*/g) ?? [];

Before({ tags: "@pbi-1610", ...long }, async function () {
  const d = await testDb();
  if (d) await d.pool.query('truncate item, backlog_source, repo, "user" cascade');
});

Given("PR {int}'s only commit has the message {string}", function (n: number, message: string) {
  prOf(this, n).commits = [message];
});

function firstLine(world: object): string {
  const c = pollCtx(world);
  polled(c);
  const p = prOf(world, c.pr!);
  assert.ok(p.merged && p.mergeMessage !== undefined, `PR ${c.pr} has no squash commit`);
  return p.mergeMessage.split("\n")[0]!;
}

Then("the squash commit's first line holds no bare mention", function () {
  const line = firstLine(this);
  assert.deepEqual(bareMentions(line), [], `the squash commit's first line holds a bare mention: ${line}`);
});

Then("the squash commit's first line still holds {string}", function (text: string) {
  const line = firstLine(this);
  assert.ok(line.includes(text), `the squash commit's first line doesn't hold "${text}": ${line}`);
});

Then("the squash commit's first line ends with {string}", function (text: string) {
  const line = firstLine(this);
  assert.ok(line.endsWith(text), `the squash commit's first line doesn't end with "${text}": ${line}`);
});

Then("the squash commit's first line holds no skip-CI marker", function () {
  const line = firstLine(this);
  assert.ok(!MARKER.test(line), `the squash commit's first line holds a skip-CI marker: ${line}`);
});
