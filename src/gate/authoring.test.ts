import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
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
    assert.deepEqual(await authoringFaults("It does what #426 asks. Spec §5 and §6 are unchanged.", dor(RULES, NAMES), main), [f]);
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
  // #681 and #683 were held for naming a section only to say it stays as it is.
  for (const b of ["It does what #435 and features/pbi-435-x.feature ask. Spec §5 and §6 are unchanged.", "It does what #435 asks. It changes no §5 or §6 rule.",
    "It does what #435 asks. It touches only the dashboard, so no rule in §6 changes.", "It changes how long the suite takes, so no §5 or §6 rule changes.",
    "§5, §6 and §7 are unchanged.", "Spec §5, §6, and §7 aren't touched.", "It doesn't change spec §6.", "It does what #435 asks without changing §5 or §6.", "Neither §5 nor §6 changes.",
    "The state machine in §5 and the engine mechanics in §6 are unchanged.", "It changes nothing in the spec's §6.", "It changes no stage, state or §6 rule.", "It changes no rule in §5 and none in §6.",
    "- Spec §5 and §6: unchanged", "**Unchanged:** spec §5 and §6.", "Spec §5 and §6 are **not** changed.", "Spec §6 (the engine) is not touched.", "Spec §6 (unchanged)", "Spec §6, which doesn't change.",
    "It leaves §5 and §6 as they are.", "It implements #435 and §5 is unchanged.", "It implements #435 and changes no §6 rule.", 'The spec section "Login" is unchanged.', "Spec section **login** is unchanged.",
    "The Login section of the spec stays the same.", "Plan task 9 is not affected.", "It does not implement spec §6.",
    "The item does not change the state machine in §5, any other §6 mechanic (states, leases, path floors), any other stage's row, or any policy file."]) {
    test(`${JSON.stringify(b)} names none`, () => assert.equal(namesWhatItImplements(b), false));
  }
  for (const b of ["Implements spec §6. §5 is unchanged.", "It implements spec §6 and leaves §5 unchanged.", "Implements §6 with no change to §5.", "Implements spec §6, so no §5 rule changes.",
    "Implements §6 and §5 is unchanged.", "Implements spec §6 without changing §5.", "Spec §6 gets a new row, but §5 doesn't change.", "Spec §5 is unchanged, and this builds spec §6.", "Implements spec §6 (§5 is unchanged).",
    "This changes §6 and leaves §5 alone.", "It changes no rule except §6.", "Implements spec §6's rule that nothing changes a locked file.", "As spec §6 asks, a worker never touches main.",
    'Implements spec section "Unchanged items".', "Implements spec section **login**, and §5 is unchanged.", "Spec §5 is unchanged.\nImplements spec §6.",
    'This implements spec `docs/spec.html` §6, "BDD rules", the rule "Running the suite in parallel", which exists "so CI is fast". It changes how long the suite takes, not what any stage, state or the red proof does, so no §5 or §6 rule changes.']) {
    test(`${JSON.stringify(b)} names one`, () => assert.equal(namesWhatItImplements(b), true));
  }
  // #538: a "no" or an "unchanged" about something else leaves the name, whatever the verb, and so does wording that could mean either.
  for (const b of ["Enforces spec §6's rule that a run never changes a locked feature file.", "This item makes plan task 9 work without changing the API.",
    "It touches only spec §8, not §5 or §6.", "Implements spec §6's rule that a run never changes a locked feature file.",
    "Fixes the gap in spec §6 where a failed push leaves the branch unchanged.", "Spec §6: a run never changes a locked feature file.", "Plan task 9, with no change to the API.",
    "Makes sure no run breaks spec §6's scenario lock.", "Checks that spec §6 is unchanged when a push fails.", "A run never changes spec §6's locked files.",
    "Spec §6's rules never change a file the owner signed.", "It not only changes §6 but tests it.", "A split parent no longer changes the state in §5.", "Nothing in spec §6 says how a lease ends.",
    "Does spec §6 (the stage table is unchanged).", "Does spec §6 and the rules in §5 are unchanged.", "Does spec §6, and §5 and §7 are unchanged.", "It doesn't change §5 and task 9 adds the row.",
    "Spec §6's lock should not be changed by a push, so this stops it.", "Spec §6, files that are not changed are skipped.", "Spec §6 (no API changes).",
    "The factory does not implement spec §6's timeout.", "In scope: spec §6. Out of scope: §5."]) {
    test(`${JSON.stringify(b)} names one`, () => assert.equal(namesWhatItImplements(b), true));
  }
  // #538: words on how the section it implements stands leave the name, in any form.
  for (const b of ["This implements spec §6 as it stands. No rule changes.", "Implements spec §6 as is.", "Makes the code follow spec §6, which stays the same.",
    "This implements spec §6, which doesn't change.", "Implements plan task 9 as it is.", "Implements spec §6, unchanged.", "Implements spec §6, no changes.", "Implements spec §6 (unchanged).",
    "Implements spec §6 (it doesn't change).", "Implements spec §6 (which is unchanged).", "Implements: spec §6 as it stands.", "**Implements:** spec §6, which doesn't change.",
    "Implements only spec §6 as it stands.", "Apply spec §6 as it stands.", "Implements only spec §6 and §5 is unchanged.", "Keeps the code in line with spec §6 as it stands.",
    "This implements spec §6 and is otherwise unchanged."]) {
    test(`${JSON.stringify(b)} names one`, () => assert.equal(namesWhatItImplements(b), true));
  }
  for (const b of ["Spec §6 as it stands.", "Only spec §6 is unchanged.", "It changes the page, with §5 and §6 unchanged.", "It leaves the dashboard and §6 unchanged.", "It leaves spec §6 as it stands.",
    "It means that §5 and §6 are unchanged.", "Spec §6 (which is unchanged).", "It doesn't change spec §6 as it stands."]) {
    test(`${JSON.stringify(b)} names none`, () => assert.equal(namesWhatItImplements(b), false));
  }
  for (const b of ["Note that spec §5 and §6 are unchanged.", "The factory's rules in §5 and §6 stay the same.", "No changes to §5 or §6.", "Nothing in §5 or §6 is touched.", "Spec §5 and §6 need no changes.",
    "Out of scope: spec §5 and §6.", "It makes the page faster, leaving §5 and §6 untouched.", "Spec §6 (it doesn't change)", 'The spec section "Sign in page" is unchanged.', "It fixes the page, not §5 or §6."]) {
    test(`${JSON.stringify(b)} names none`, () => assert.equal(namesWhatItImplements(b), false));
  }
  // #538: lines of up to a million characters and more that a pattern could start over on. A reader that does takes
  // time in line with the square of the length, far past the wait, so the child process never gets to the end. One that takes time in
  // line with the length is done in moments, so the long wait only ends a run that hangs, and no time is compared.
  test("a very long line of any kind is read to its end, in time in line with its length", () => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../testing/authoring-long-lines.ts", import.meta.url))], { encoding: "utf8", timeout: 300_000, killSignal: "SIGKILL" });
    const begun = r.stdout.trim().split("\n").at(-1);
    assert.equal(begun, "read them all", `the last line begun was ${begun}: ${r.stderr}`);
  });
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
