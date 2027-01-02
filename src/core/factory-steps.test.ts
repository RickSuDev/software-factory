// #1575: a step's name without credentials, and a transcript's step lines read back as steps.
import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP_TYPE, stepName, stepReader } from "./factory-steps.ts";

test("a step's name keeps no GitHub token, URL password or authorization header's value", () => {
  assert.equal(stepName("npm test"), "npm test");
  assert.equal(stepName(`npm test ghp_${"x".repeat(36)}`), "npm test [removed]");
  assert.equal(stepName("npm test https://me:pw@host/x"), "npm test https://[removed]@host/x");
  assert.equal(stepName("npm ci --registry https://me@corp.com:hunt@er2@npm.corp.com/"), "npm ci --registry https://[removed]@npm.corp.com/");
  for (const value of ["Bearer abc", "ApiKey abc", "abc"]) {
    assert.equal(stepName(`curl -H "Authorization: ${value}" https://host`), 'curl -H "Authorization: [removed]" https://host');
  }
});

test("a step's name keeps no part of an authorization header's value, however the shell quotes it", () => {
  const cases: [string, string][] = [
    // The quote opens after the colon.
    [`curl -H Authorization:"Basic c2VjcmV0" https://h`, `curl -H Authorization:"[removed]" https://h`],
    [`curl -H Authorization:'ApiKey c2VjcmV0' https://h`, `curl -H Authorization:'[removed]' https://h`],
    [`curl -H Authorization:$'Basic it\\'s c2VjcmV0' https://h`, `curl -H Authorization:$'[removed]' https://h`],
    [`curl -H Authorization:" Basic c2VjcmV0"; npm test`, `curl -H Authorization:" [removed]"; npm test`],
    // The value is in several parts.
    [`curl -H Authorization:"Basic "'c2Vj cmV0' https://h`, `curl -H Authorization:"[removed]" https://h`],
    [`curl -H "Authorization: Basic "'c2VjcmV0' https://h`, `curl -H "Authorization: [removed]" https://h`],
    [`curl -H "Authorization: "c2VjcmV0 https://h`, `curl -H "Authorization: "[removed]`],
    [`curl -H 'Author'"ization: Basic c2VjcmV0" https://h`, `curl -H 'Author'"ization: [removed]" https://h`],
    // The value holds quotes of its own.
    [`curl -H "Authorization: Digest username=\\"me\\", response=\\"c2VjcmV0\\"" https://h`, `curl -H "Authorization: [removed]" https://h`],
    [`curl -H "Authorization: Basic $(echo -n "me c2VjcmV0" | base64)" https://h`, `curl -H "Authorization: [removed]"`],
    // The header's name is quoted by itself, as in JSON.
    [`curl -d '{"Authorization": "Basic c2VjcmV0"}' https://h`, `curl -d '{"Authorization": [removed]' https://h`],
    [`curl -H "Authorization":"Basic c2VjcmV0" https://h`, `curl -H "Authorization":"[removed]" https://h`],
    // The value isn't quoted, or its quote is in a word of its own.
    ["curl -H Authorization:Basic\\ c2VjcmV0", "curl -H Authorization:[removed]"],
    ["note Authorization: Basic c2VjcmV0\nnpm test", "note Authorization: [removed]\nnpm test"],
    [`note Authorization: "Basic c2VjcmV0"`, "note Authorization: [removed]"],
    ["it's sent Authorization:'Basic c2VjcmV0'", "it's sent Authorization:'[removed]"],
    // A command in a command, and an apostrophe that opens no string.
    [`bash -c "curl -H 'Authorization: Basic c2VjcmV0'"`, `bash -c "curl -H 'Authorization: [removed]"`],
    ["don't send Authorization: Basic c2VjcmV0", "don't send Authorization: [removed]'"],
    // Two headers in one command.
    [`curl -H Authorization:"Basic c2VjcmV0" -H "Proxy-Authorization: Basic c2VjcmV0" https://h`, `curl -H Authorization:"[removed]" -H "Proxy-Authorization: [removed]" https://h`],
  ];
  for (const [command, name] of cases) assert.equal(stepName(command), name);
});

test("a secret of a shape no one can tell stays in the name as the repo's config gives it", () => {
  for (const c of ["npm run check-docs -- --token made-up", "NPM_TOKEN=made-up npm ci", "NPM_TOKEN=$CI_TOKEN npm ci"]) assert.equal(stepName(c), c);
});

test("a command that holds no authorization header's value keeps its name", () => {
  for (const c of [`npm test -- --grep "authorization works" && echo 'it''s' \\`, "echo Authorization:", `a "b`, ""]) assert.equal(stepName(c), c);
});

test("an end line fills in the step its id names, when a command ran twice, and a step with no end stays unfinished", () => {
  const read = stepReader();
  const line = (id: string, more: object) => read({ type: STEP_TYPE, id, kind: "command", name: "npm test", ...more });
  const start = { event: "start", startedAt: "2027-01-02T08:19:20.000Z" };
  const first = line("step-1", start);
  assert.equal(line("step-1", { event: "end", durationMs: 5, result: "failed" }), null);
  const second = line("step-2", start);
  assert.deepEqual([first, second].map((s) => [s?.durationMs, s?.result]), [[5, "failed"], [null, null]]);
});

test("a line that isn't a well-formed step is no step", () => {
  const read = stepReader();
  for (const l of [null, 42, { type: "assistant" }, { type: STEP_TYPE, event: "start", id: "a", name: "x", startedAt: "soon" }, { type: STEP_TYPE, event: "end", id: "gone", durationMs: 1, result: "passed" }]) {
    assert.equal(read(l), null);
  }
});
