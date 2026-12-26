// #850: a resumed Green's pass on an earlier gate pass at the head, and the resume brief that names the factory's stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { earlierGateAt, earlierGateMessage, resumeNote, type GateRun } from "./engine.ts";

const HEAD = "c0ffee1000000000000000000000000000000000";
const COMMANDS = ["npm run bdd", "npm test", "npm run lint"];
const gate = (sha: string, extra: Partial<GateRun> = {}): GateRun => ({ sha, commands: COMMANDS, passed: 3, failed: 0, ...extra });
const check = (name: string, conclusion: string) => ({ name, conclusion, url: `https://github.com/acme/widgets/actions/runs/${name}` }) as never;

test("earlierGateAt takes the last gate run that passed at the head", () => {
  const runs = [gate(HEAD, { attempt: 1 }), gate("beef002", { attempt: 2 }), gate(HEAD, { attempt: 3 })];
  assert.equal(earlierGateAt(HEAD, runs, COMMANDS, [], null)?.attempt, 3);
});

test("earlierGateAt takes no gate run at another commit, nor one with a failed scenario", () => {
  assert.equal(earlierGateAt(HEAD, [gate("beef002"), gate(HEAD, { failed: 1 })], COMMANDS, ["ci"], null), null);
});

test("earlierGateAt falls back to the Definition of Done's CI checks that passed on the head", () => {
  const g = earlierGateAt(HEAD, [gate("beef002")], COMMANDS, ["ci"], [check("ci", "success"), check("lint", "success")]);
  assert.deepEqual(g, { sha: HEAD, commands: COMMANDS, passed: 0, failed: 0, ci: [{ name: "ci", url: "https://github.com/acme/widgets/actions/runs/ci" }] });
  assert.equal(earlierGateAt(HEAD, [], COMMANDS, ["ci"], [check("ci", "failure")]), null);
});

test("earlierGateMessage names the commit, the gate run's attempt, and that Green's agent didn't run", () => {
  const m = earlierGateMessage(gate(HEAD, { attempt: 1 }));
  assert.match(m, /c0ffee1/);
  assert.match(m, /Green attempt 1's gate run/);
  assert.match(m, /Green's agent didn't run/);
});

test("earlierGateMessage names the CI check and its run's URL", () => {
  const m = earlierGateMessage(gate(HEAD, { passed: 0, ci: [{ name: "ci", url: "https://github.com/acme/widgets/actions/runs/7001" }] }));
  assert.match(m, /the CI check "ci" passed on c0ffee1 at https:\/\/github\.com\/acme\/widgets\/actions\/runs\/7001/);
});

test("resumeNote names the factory as the source of the stop, with its reason, and says to carry on without a go-ahead", () => {
  const n = resumeNote("main", { cause: "drain", reason: "upgrading Docker" });
  assert.match(n, /^## Carry on from the earlier work/);
  assert.match(n, /The factory stopped the earlier attempt at this stage before it finished, because of a drain of the factory, for "upgrading Docker"\./);
  assert.match(n, /Carry on without waiting for a go-ahead/);
  assert.match(n, /`origin\/main`/);
  for (const w of ["[Request interrupted by user]", "you asked", "as you requested", "your request", "you stopped"]) assert.ok(!n.toLowerCase().includes(w.toLowerCase()), w);
});

test("resumeNote after a lost lease doesn't claim the earlier work is on the branch", () => {
  const n = resumeNote("main", { cause: "lease-lost" });
  assert.match(n, /may have pushed all of its work, part of it or none/);
  assert.match(n, /commits since `origin\/main`/);
  assert.match(n, /Carry on without waiting for a go-ahead/);
  assert.doesNotMatch(n, /already on the branch/);
});

test("resumeNote gives each cause, and a general one when the control plane recorded none", () => {
  assert.match(resumeNote("main", { cause: "restart" }), /because of a restart of the factory\./);
  assert.match(resumeNote("main", { cause: "pause", reason: "quiet hour" }), /a pause of the factory, for "quiet hour"/);
  assert.match(resumeNote("main", { cause: "operator" }), /an operator's stop of the item's run/);
  assert.match(resumeNote("main", { cause: "lease-lost" }), /the cell's lease being lost/);
  assert.match(resumeNote("main", undefined), /The factory stopped the earlier attempt/);
});
