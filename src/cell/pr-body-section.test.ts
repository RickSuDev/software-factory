import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { aboutBody, checkDefinitionOfDone, hasSection, prBodySection } from "./engine.ts";
import type { Policy } from "../policy/policy.ts";

const LINE = `The PR body's "Live evidence" section names a log line or an API answer that proves the change in the running factory.`;

describe("prBodySection (PBI 960)", () => {
  test("the quoted section a line about the PR body requires", () => {
    assert.equal(prBodySection(LINE), "Live evidence");
  });

  test("null for a line that isn't about the PR body", () => {
    assert.equal(prBodySection(`The "Live evidence" section of the spec is current.`), null);
    assert.equal(prBodySection("Typecheck passes."), null);
  });
});

describe("aboutBody (#1075)", () => {
  test("a judged line requiring a section of the PR body is about the PR body", () => {
    assert.equal(aboutBody({ index: 1, text: LINE, run: null }), true);
  });

  test("a line about the branch, or one with a command, isn't", () => {
    assert.equal(aboutBody({ index: 1, text: "The spec describes any behaviour this change adds or alters.", run: null }), false);
    assert.equal(aboutBody({ index: 1, text: LINE, run: "npm test" }), false);
  });
});

describe("hasSection", () => {
  test("a heading of that name at any level", () => {
    assert.equal(hasSection("## Problem\n\n### Live evidence\n\nx", "Live evidence"), true);
    assert.equal(hasSection("## Problem\n\nLive evidence: none", "Live evidence"), false);
  });
});

describe("checkDefinitionOfDone with a PR body line", () => {
  const dod: Policy = { name: "dod", source: "repo", sha: "s", text: `- [ ] ${LINE}\n`, criteria: [{ index: 1, text: LINE, run: null }] };
  const check = async (prBody?: string) => {
    let judged = 0;
    const r = await checkDefinitionOfDone({
      dir: ".", head: "h", dod, ciChecks: null, store: async () => {},
      ...(prBody !== undefined ? { prBody } : {}),
      judge: async (cs) => { judged += cs.length; return cs.map((c) => ({ index: c.index, criterion: c.text, status: "passed" as const, reason: "ok" })); },
    });
    return { v: r.verdicts[0]!, judged };
  };

  test("a body without the section fails the line, naming the missing section, and asks no judge", async () => {
    const { v, judged } = await check("## Problem\n\nIt asked.");
    assert.equal(v.status, "failed");
    assert.match(v.reason, /no "Live evidence" section/);
    assert.equal(judged, 0);
  });

  test("a body with the section goes to the judge", async () => {
    const { v, judged } = await check("## Problem\n\nIt asked.\n\n## Live evidence\n\n`a line`");
    assert.equal(v.status, "passed");
    assert.equal(judged, 1);
  });

  test("with no body yet the line passes, saying Open PR checks it", async () => {
    const { v, judged } = await check();
    assert.equal(v.status, "passed");
    assert.match(v.reason, /Open PR checks/);
    assert.equal(judged, 0);
  });
});
