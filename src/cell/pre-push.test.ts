// #1074: the Definition of Done lines address and PR review run before they push the PR addresser's commit.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseCriteria, type Policy } from "../policy/policy.ts";
import { prePushFailures, prePushFindings, type Shell } from "./engine.ts";

const dod = (lines: string[]): Policy => {
  const text = lines.map((l) => `- [ ] ${l}`).join("\n");
  return { name: "dod", source: "repo", sha: "s", text, criteria: parseCriteria(text) };
};

function fake(codes: Record<string, number>, out = "") {
  const ran: string[] = [];
  const shell: Shell = async (command) => {
    ran.push(command);
    const code = codes[command] ?? 0;
    return { code, out, all: out } as Awaited<ReturnType<Shell>>;
  };
  return { ran, shell };
}

const findings = async (d: Parameters<typeof prePushFailures>[0]) => prePushFindings(await prePushFailures(d));

describe("prePushFailures", () => {
  test("runs only the run: lines that name no CI check", async () => {
    const f = fake({});
    const r = await findings({ dir: "/x", dod: dod(["A. `run: npm test` `ci: ci`", "B. `run: lint`", "C. A person judges this."]), shell: f.shell });
    assert.deepEqual(f.ran, ["lint"]);
    assert.deepEqual(r, []);
  });

  test("names each failed line with what its command printed, and no line that passed", async () => {
    const f = fake({ lint: 1, types: 0 }, "README.md:3 is wrong");
    const r = await findings({ dir: "/x", dod: dod(["A. `run: npm test` `ci: ci`", "Prose holds. `run: lint`", "Types check. `run: types`"]), shell: f.shell });
    assert.equal(r.length, 1);
    assert.match(r[0]!, /^Definition of Done line 2 failed: Prose holds\./);
    assert.match(r[0]!, /exit 1: README\.md:3 is wrong/);
  });

  test("gives the failing tests a failed line's output names, for the base check", async () => {
    const f = fake({ test: 1 }, "not ok 1 - parses the config");
    const r = await prePushFailures({ dir: "/x", dod: dod(["A. `run: test`"]), shell: f.shell });
    assert.deepEqual(r.map((x) => [x.criterion.index, x.tests]), [[1, ["parses the config"]]]);
  });

  test("runs nothing when every run: line names a CI check", async () => {
    const f = fake({ "npm test": 1 });
    assert.deepEqual(await findings({ dir: "/x", dod: dod(["A. `run: npm test` `ci: ci`"]), shell: f.shell }), []);
    assert.deepEqual(f.ran, []);
  });
});
