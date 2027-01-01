import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseCriteria } from "../policy/policy.ts";
import { authoringFaults, FACTORY_POLICY_FILES, namesWhatItImplements, rulesOnMain, rulesPart } from "./authoring.ts";
import { RULES_HEADING, SPEC_PATH } from "./rule-changes.ts";

const RULES = "An item that changes the factory's own rules says so under a `## Changes the factory's rules` section.";
const NAMES = "The item names the plan task or spec section it implements.";
const dor = (...lines: string[]) => ({ criteria: parseCriteria(lines.map((l) => `- [ ] ${l}`).join("\n")) });
const spec = '<section><h2><span class="n">06</span> Engine</h2><p>A lease lasts <b>ten</b> minutes.</p></section>';
const main = async (path: string) => (path === SPEC_PATH ? spec : path === "policy/dor.md" ? "- [ ] The item fits one Sprint.\n" : null);
const entry = (heading: string, before: string | null, after: string | null) =>
  `### ${heading}\n\n${before === null ? "" : `**Before**\n> ${before}\n\n`}${after === null ? "" : `**After**\n> ${after}\n`}`;
const NO_PLACE = `isn't a spec section or a policy file of the factory. Each rule changed needs a "### Spec §N" heading for a spec section, or a "### <path>" heading for a policy file.`;
const body = (...entries: string[]) => `Implements spec §6.\n\n${RULES_HEADING}\n\n${entries.join("\n")}`;

describe("authoringFaults (#538)", () => {
  test("a body whose entries hold against main and that names a spec section has none", async () => {
    const b = body(entry("Spec §6", "A lease lasts ten minutes.", "A lease lasts five."), entry("policy/dor.md", "The item fits one Sprint.", "It fits half."));
    assert.deepEqual(await authoringFaults(b, dor(RULES, NAMES), main), []);
  });

  test("each entry that fails is a fault of its own on dor.md's rules line, naming its heading", async () => {
    const b = body(entry("Spec §6", "A lease lasts two minutes.", "x"), entry("policy/dor.md", null, "x"), entry("README.md", "x", "y"), entry("Spec §6", "A lease lasts ten minutes.", null));
    const faults = await authoringFaults(b, dor(RULES, NAMES), main);
    assert.ok(faults.every((f) => f.index === 1 && f.criterion === RULES && f.status === "failed"));
    assert.deepEqual(faults.map((f) => f.reason), [
      "The Before quoted for spec section §6 doesn't match main word for word.",
      "The entry for policy/dor.md gives no Before.",
      `The heading "### README.md" ${NO_PLACE}`,
      "The entry for spec section §6 gives no After.",
    ]);
  });

  test("a heading of several words that names no place is given whole, so each such entry is told apart", async () => {
    const headings = ["The NotReady state", "The scenario lock", "Approval counting", "Spec section 6"];
    const faults = await authoringFaults(body(...headings.map((h) => entry(h, "x", "y"))), dor(RULES, NAMES), main);
    assert.deepEqual(faults.map((f) => f.reason), headings.map((h) => `The heading "### ${h}" ${NO_PLACE}`));
  });

  const good = entry("Spec §6", "A lease lasts ten minutes.", "A lease lasts five.");
  const quoted = "\n\n**Before**\n> A lease lasts ten minutes.\n\n**After**\n> A lease lasts five.\n";
  for (const heading of ["#### Spec §6", "#### Leases", "###### Leases", "###Leases", "###", " ### Leases", " ## Leases"]) {
    test(`a heading in the section written ${JSON.stringify(heading)} is a fault that names it, alone or beside an entry that holds`, async () => {
      for (const b of [body(`${heading}${quoted}`), body(good, `${heading}${quoted}`)]) {
        const faults = await authoringFaults(b, dor(RULES, NAMES), main);
        assert.equal(faults.length, 1);
        assert.deepEqual([faults[0].index, faults[0].status], [1, "failed"]);
        assert.ok(faults[0].reason.includes(`The heading "${heading.trim()}"`), faults[0].reason);
      }
    });
  }

  test("a section with no entry is a fault, whether it's empty or its rule stands in bold", async () => {
    for (const b of [body(), body("It changes how long a lease lasts."), body(`**Spec §6**${quoted}`)]) {
      const faults = await authoringFaults(b, dor(RULES, NAMES), main);
      assert.deepEqual(faults.map((f) => f.index), [1], b);
      assert.match(faults[0].reason, /section has no entry/);
    }
  });

  test("a line that opens with an issue's number, and a heading after the section, are no faults", async () => {
    assert.deepEqual(await authoringFaults(`${body(good)}\n#426 asked for it.\n\n## Notes\n\n#### More\n`, dor(RULES, NAMES), main), []);
  });

  test("a dor.md with no rules line still holds the entries to main, on an engine rule", async () => {
    const [f] = await authoringFaults(body(entry("Spec §6", "Nope.", "x")), dor(), main);
    assert.deepEqual([f.index, f.criterion], [0, "rule change"]);
  });

  test("a body that names nothing it implements fails only where dor.md asks for it", async () => {
    const [f, ...rest] = await authoringFaults("It does what #426 asks.", dor(RULES, NAMES), main);
    assert.equal(rest.length, 0);
    assert.deepEqual([f.index, f.criterion], [2, NAMES]);
    assert.match(f.reason, /names nothing it implements/);
    for (const form of ['plan task "Name"', 'spec section "Name"']) {
      assert.ok(f.reason.includes(form), f.reason);
      assert.deepEqual(await authoringFaults(`Implements ${form}.`, dor(RULES, NAMES), main), []);
    }
    assert.deepEqual(await authoringFaults("It does what #426 asks.", dor(RULES), main), []);
  });
});

describe("namesWhatItImplements (#538)", () => {
  for (const b of ["Implements spec §6.", "See §§5, 6", "spec section 6", 'the spec section "Login"', "Task 9 of docs/plan.md", 'plan task "Sign in"',
    "Implements the Login section of the spec.", 'Implements the "Login" section of the spec', "the error handling section of docs/spec.md", "the spec's Login section",
    "docs/spec.md, section Login", "Spec section: Login", "Implements plan task T-12", "the Sign in task of the plan",
    // A name right before the word: plain, quoted, in lower case, of several words, linked.
    "Implements the Login spec section.", 'Implements the "Checkout" spec section.', "Implements the Sign in plan task.", "Implements Sign in plan task", "Login spec section",
    "Implements the error handling spec section.", 'Implements "login" spec section', "the `login` plan task", "the T-12 plan task", "the Login and Checkout Spec Sections",
    "the Login specification section", "the [Login](docs/spec.md#login) spec section",
    // An emphasised name, on either side.
    "Implements spec section **Login**.", "spec section _login_", "**Spec section:** Login", "plan task **sign in**", "the **Login** spec section", "the spec's **Login** section", "the *Login* section of the spec",
    // A name after the word, with a colon, a linking word or a link between.
    'Spec section: "login"', "the spec section called Login", 'plan task named "sign in"', "spec section [Login](docs/spec.md#login)", "the Sign in task of the Phase 0 plan",
    `${RULES_HEADING}\n\n### Spec §6`]) {
    test(`${JSON.stringify(b)} names one`, () => assert.equal(namesWhatItImplements(b), true));
  }
  for (const b of ["", "As #426 asks.", "features/pbi-426-task-list.feature", "It names no plan task or spec section it implements.", "Task #12",
    "It names no section of the spec.", "See the relevant section of the spec.", "This section says why.", "Adds a settings section to the page.", "No task in the plan covers it.",
    "Names spec section", "It implements spec section", "The item cites plan tasks", "Implements the relevant spec section.", "The **spec section** it implements", "the spec section *it implements*",
    "It names **no** section of the spec.", "the item's plan task", "#426 plan task", "the Phase 0 plan task it implements", "As #426 asks, spec section", "It asks for approved spec sections.",
    `${RULES_HEADING}\n\n### policy/dor.md\n\n**Before**\n> Cites §6.\n\n**After** > Cites §5.`]) {
    test(`${JSON.stringify(b)} names none`, () => assert.equal(namesWhatItImplements(b), false));
  }
  for (const b of ["the [Login](docs/spec.md#login_(new)) spec section", "(the error handling spec section)", "See [the [Login](x) spec section"]) {
    test(`${JSON.stringify(b)} names one`, () => assert.equal(namesWhatItImplements(b), true));
  }
  // One line of each kind that a pattern could start over on: a long run of one sign, and a short piece over and over.
  const lines = {
    "a word": "a".repeat(60_000), "opening brackets": "[".repeat(60_000), "section signs": "§".repeat(60_000), "emphasis marks": "*_".repeat(30_000),
    "spaces": `x${" ".repeat(60_000)}x`, "signs in a word": `a${".".repeat(60_000)}b spec section`, "a word before the name": `${"a".repeat(60_000)} b spec section`,
    "links with no end": "[a](".repeat(15_000), "links with an open bracket": "[a](b(c)".repeat(8_000), "spec sections": "or spec section ".repeat(4_000),
    "sections of": "a section of ".repeat(5_000), "a spec's": "spec's a ".repeat(7_000), "a data URI": `data:image/png;base64,${"iVBORw0K+/".repeat(6_000)}`,
    "spaces in an entry's heading": `### a${" ".repeat(60_000)}x`, "marks in an entry's heading": `### a${"#".repeat(60_000)}x`, "signs in an entry's path": `### a${".".repeat(60_000)}x`,
    "spaces after a label": `### Spec §6\n\n**After**${" ".repeat(60_000)}\rx`, "spaces that open a heading": `###${" ".repeat(60_000)}\rx`,
    "spaces in an After": `### Spec §6\n\n**After**\n> a${" ".repeat(60_000)}x`,
  };
  for (const [name, line] of Object.entries(lines)) {
    test(`a long line of ${name} is checked in well under a second`, async () => {
      const from = performance.now();
      namesWhatItImplements(line);
      await authoringFaults(`${RULES_HEADING}\n\n${line}`, dor(RULES, NAMES), main);
      const ms = performance.now() - from;
      assert.ok(ms < 1_000, `it took ${Math.round(ms)} ms`);
    });
  }
  test("a quote outside the rules section counts", () => assert.equal(namesWhatItImplements(`${RULES_HEADING}\n\n## Why\n\n> Spec §6 says so.`), true));
});

describe("rulesPart (#538)", () => {
  test("gives nothing without rules", () => {
    assert.deepEqual(rulesPart(undefined, "the fix"), []);
    assert.deepEqual(rulesPart([], "the fix"), []);
  });

  test("says which changes are rule changes, gives #426 as its example, and carries each file of main", async () => {
    const files = await rulesOnMain(main);
    assert.deepEqual(files.map((f) => f.path), [SPEC_PATH, "policy/dor.md"]);
    assert.ok(FACTORY_POLICY_FILES.includes("policy/dor.md"));
    const p = rulesPart(files, "the item").join("\n");
    assert.match(p, /what a stage in the §6 stage table does, and the policy file format/);
    assert.match(p, /§7 and the dashboard in §8 aren't among the factory's own rules/);
    assert.match(p, /#426 asked that a split parent/);
    assert.ok(p.includes(`<factory-rules path="${SPEC_PATH}">\n§6 Engine\nA lease lasts ten minutes.\n</factory-rules>`), p);
  });
});
