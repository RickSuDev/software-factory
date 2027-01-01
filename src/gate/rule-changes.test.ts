import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkRuleChanges, isFactoryRule, judgedRuleNames, judgedRules, namesOtherRule, onlyOutsideRules, parseRuleChanges, placeHolds, placeName, ruleChangeAfters, ruleChangesHash, rulesSection, ruleText, SPEC_PATH, specSections, withoutRulesSection, wordDiff,
} from "./rule-changes.ts";

const section = (s: string) => `Lead.\n\n## Acceptance criteria\n\n- One\n\n${s}\n`;

test("an item with no rules section reads no rule change", () => {
  assert.deepEqual(parseRuleChanges("Lead.\n\n## Acceptance criteria\n\n- One\n"), []);
  assert.equal(rulesSection("Lead."), null);
});

test("a section under another heading isn't read", () => {
  assert.deepEqual(parseRuleChanges(section("## Rule changes\n\n### Spec §6\n**Before**\n> A.\n\n**After**\n> B.")), []);
});

test("each entry gives its place, its Before and its After, in the section's order", () => {
  const body = section([
    "## Changes the factory's rules", "",
    "### Spec §6", "**Before**", "> A lease lasts ten minutes", "> and renews every minute.", "", "**After**", "> A lease lasts five minutes.", "",
    "### `policy/dor.md`", "**Before**", "> The item fits one Sprint.", "", "**After**", "> The item fits one Sprint and has a Size of 8 or less.", "",
    "## Notes", "", "### Spec §5", "**Before**", "> Not read.",
  ].join("\n"));
  assert.deepEqual(parseRuleChanges(body), [
    { place: { kind: "spec", section: "§6" }, before: "A lease lasts ten minutes and renews every minute.", after: "A lease lasts five minutes." },
    { place: { kind: "policy", path: "policy/dor.md" }, before: "The item fits one Sprint.", after: "The item fits one Sprint and has a Size of 8 or less." },
  ]);
});

test("an entry missing a part reads it as null", () => {
  const body = section("## Changes the factory's rules\n\n### Spec § 6\n**After**\n> B.\n");
  assert.deepEqual(parseRuleChanges(body), [{ place: { kind: "spec", section: "§6" }, before: null, after: "B." }]);
});

const spec = `<!doctype html><html><body>
<section id="lifecycle">
  <h2><span class="n">05</span>PBI lifecycle</h2>
  <p>A NotReady item moves to Eligible when a readiness input changes.</p>
</section>
<section id="sop">
  <h2><span class="n">06</span>SOP</h2>
  <ul><li><b>Claiming.</b>

  The scheduler renews it every 60 seconds and the item goes back to <code>Queued</code>,

  branch intact.</li><li>Next&nbsp;rule.</li></ul>
</section>
</body></html>`;

test("a spec section's rule text is its HTML read as prose, inline markup dropped and blocks apart", () => {
  const t = ruleText(spec, { kind: "spec", section: "§6" });
  assert.equal(t, "Claiming. The scheduler renews it every 60 seconds and the item goes back to Queued, branch intact. Next rule.");
  assert.equal(ruleText(spec, { kind: "spec", section: "§9" }), null);
});

test("the spec's sections are each read as ruleText reads it, with their headings (PBI 752)", () => {
  const sections = specSections(spec);
  const six = sections.find((s) => s.section === "§6");
  assert.ok(six);
  assert.equal(six.text, ruleText(spec, { kind: "spec", section: "§6" }));
  assert.equal(specSections("no sections here").length, 0);
});

test("the check holds each Before to main word for word and names the entry that's off", async () => {
  const files: Record<string, string> = { [SPEC_PATH]: spec, "policy/dor.md": "# Definition of Ready\n\n- [ ] The item fits one Sprint.\n" };
  const read = async (path: string) => files[path] ?? null;
  const got = await checkRuleChanges([
    { place: { kind: "spec", section: "§6" }, before: "Claiming. The scheduler renews it every 60 seconds and the item goes back to Queued, branch intact.", after: "X." },
    { place: { kind: "spec", section: "§6" }, before: "Claiming. The scheduler renews it every 90 seconds", after: "X." },
    { place: { kind: "spec", section: "§6" }, before: "renews it every 60 sec", after: "X." },
    { place: { kind: "spec", section: "§6" }, before: "renews it every 60 seconds", after: "X." },
    { place: { kind: "policy", path: "policy/dor.md" }, before: "The item fits one sprint.", after: "X." },
    { place: { kind: "policy", path: "policy/dor.md" }, before: "The item fits one Sprint.", after: null },
    { place: { kind: "spec", section: "§5" }, before: null, after: "X." },
    { place: { kind: "policy", path: "policy/nope.md" }, before: "A.", after: "B." },
  ], read);
  assert.deepEqual(got.map((c) => c.problem ?? null), [
    null,
    "The Before quoted for spec section §6 doesn't match main word for word.",
    "The Before quoted for spec section §6 doesn't match main word for word.",
    null,
    "The Before quoted for policy/dor.md doesn't match main word for word.",
    "The entry for policy/dor.md gives no After.",
    "The entry for spec section §5 gives no Before.",
    "main holds no policy/nope.md, so the Before quoted for it doesn't match main.",
  ]);
});

test("a heading that isn't a spec section or a policy file is never read", async () => {
  const asked: string[] = [];
  const read = async (path: string) => (asked.push(path), "secret");
  const paths = ["aspire-apphost/keycloak/factory-realm.json", "policy/../.env", "policy/sub/dor.md", ".factory/sub/dor.md", "factory/dor.md", "policy/dor.md.bak"];
  const got = await checkRuleChanges(paths.map((path) => ({ place: { kind: "policy" as const, path }, before: "secret", after: "X." })), read);
  assert.deepEqual(asked, []);
  assert.deepEqual(got.map((c) => c.problem), paths.map((p) => `${p} isn't a spec section or a policy file of the factory.`));
});

test("without the factory's repo, an entry's Before can't be checked and fails", async () => {
  const [c] = await checkRuleChanges([{ place: { kind: "spec", section: "§6" }, before: "A.", after: "B." }], undefined);
  assert.match(c.problem ?? "", /couldn't read main/);
});

test("the hash covers each rule's place, Before and After, and nothing else", () => {
  const a = [{ place: { kind: "spec" as const, section: "§6" }, before: "A.", after: "B." }];
  assert.equal(ruleChangesHash(a), ruleChangesHash([{ ...a[0], problem: "x" } as never]));
  assert.notEqual(ruleChangesHash(a), ruleChangesHash([{ ...a[0], after: "C." }]));
});

test("the judge's rules are read as spec sections and policy paths", () => {
  assert.deepEqual(judgedRules(["§6", "spec § 5", "Spec §7.2", " policy/dor.md ", 3, ""]), ["§6", "§5", "§7", "policy/dor.md"]);
  assert.deepEqual(judgedRules(undefined), []);
  // PBI 687: a stage in spec §6's stage table keeps its name, and §7 and §8 aren't the factory's rules.
  assert.deepEqual(judgedRuleNames(["§6 address stage", "§6", "the Specify stage in §6"]), [
    { key: "§6", name: "the address stage in spec section §6", rule: true }, { key: "§6", name: "spec section §6", rule: true }, { key: "§6", name: "the Specify stage in spec section §6", rule: true },
  ]);
  // A §7 entry that says more than §7 alone, and names no other place the engine reads, needs cover like any rule.
  assert.deepEqual(judgedRuleNames(["§7", "§7 and the state machine", "§7 and §6 address stage", "policy/dor.md, on WIP in §7"]).map((r) => [r.key, r.rule]), [
    ["§7", false], ["§7", true], ["§6", true], ["policy/dor.md", true],
  ]);
  assert.deepEqual(["§5", "§6", "§7", "§8", "policy/dor.md"].map(isFactoryRule), [true, true, false, false, true]);
  // Every place an entry names is its own rule, and words naming a §5 or §6 rule are kept in its name.
  assert.deepEqual(judgedRules(["§§7, 6", "§7/§5", "policy/dor.md, on WIP in §7", ".factory/config.yml WIP limits (§7)"]), ["§7", "§6", "§5", "policy/dor.md"]);
  assert.deepEqual(judgedRuleNames(["§5 NotReady state", "the leases in §6", "Spec §7.2"]).map((r) => r.name), [
    "spec section §5 (NotReady state)", "spec section §6 (leases)", "spec section §7",
  ]);
  // Only a "§" or a "§§" list makes a number a section, and only a policy file's whole path or a bare Markdown name is a path (#857).
  assert.deepEqual(judgedRules(["§6 leases/claims", "§6 leases, e.g. renewal", "§6 and 10-minute leases", "docs/superpowers/specs/2026-11-05-software-factory-design.html §6", "§7, 6", "dor.md §5"]), ["§6", "§7", "§5", "dor.md"]);
  assert.equal(placeName({ kind: "spec", section: "§6" }), "spec section §6");
});

test("#857: a path no rule change can name is dropped from the judge's rules", () => {
  assert.deepEqual(judgedRules(["sop/default.yml", "§6"]), ["§6"]);
  assert.deepEqual(judgedRules(["`sop/default.yml`", "spec §6"]), ["§6"]);
  assert.deepEqual(judgedRules(["sop/default.yml", "src/gate/readiness.ts"]), []);
  assert.deepEqual(judgedRules(["docs/superpowers/plans/2026-11-05-phase-0-walking-skeleton.md", "§6"]), ["§6"]);
  assert.deepEqual(judgedRules([".factory/dor.md", "`policy/pr-review.md`", "§6"]), [".factory/dor.md", "policy/pr-review.md", "§6"]);
});

test("#857: a rule the judge names only in words, or a policy file by its bare name, still needs cover", () => {
  for (const named of ["the state machine", "section 5", "policy file format", "dor.md", "the approvals", "leases/claims", "policy/", "policy/*.md", "the lock, e.g. renewal", "the state machine in src/store/items.ts"]) {
    assert.deepEqual(judgedRuleNames(["§6", named]), [
      { key: "§6", name: "spec section §6", rule: true }, { key: named, name: named, rule: true },
    ], named);
    assert.deepEqual(judgedRules([named]), [named]);
  }
  assert.deepEqual(judgedRules(["the rules line of dor.md", ".factory/dod.md (dod.md)"]), ["dor.md", ".factory/dod.md"]);
});

test("#857: a path no rule change can name is dropped with the filler around it", () => {
  for (const named of ["sop/default.yml (the default SOP)", "src/gate/readiness.ts:68", "src/gate/readiness.ts:68-70", "src/gate/readiness.ts, lines 68 and 70", "the file `sop/default.yml`", "sop/default.yml and src/gate/readiness.ts", "src/policy/policy.ts.", "src/policy/", "docs/*.md", "default.yml", "CLAUDE.md", ".factory/config.yml",
    "cell/Dockerfile", "Dockerfile", ".github/CODEOWNERS", "CODEOWNERS", ".dockerignore", ".gitignore", "aspire-apphost/.gitignore",
    "https://github.com/RickSuDev/software-factory/blob/main/sop/default.yml", "https://github.com/RickSuDev/software-factory/blob/main/sop/default.yml?plain=1#L8-L10"])
    assert.deepEqual(judgedRules([named]), [], named);
});

test("#857: the spec named by its path with no section still needs cover, and with a section gives that section alone", () => {
  for (const named of [SPEC_PATH, `${SPEC_PATH}#sop`, `${SPEC_PATH}:2377`, `the file ${SPEC_PATH}`, `https://github.com/RickSuDev/software-factory/blob/main/${SPEC_PATH}`, `sop/default.yml and ${SPEC_PATH}`])
    assert.deepEqual(judgedRules(["§6", named]), ["§6", named], named);
  assert.deepEqual(judgedRules([`\`${SPEC_PATH}\``]), [SPEC_PATH]);
  assert.deepEqual(judgedRules([`${SPEC_PATH} §6`]), ["§6"]);
});

test("#857: a policy file or folder named in another letter case still needs cover, in the judge's spelling", () => {
  for (const named of ["Policy/dor.md", ".Factory/dor.md", "POLICY/DOR.MD", "DOR.MD", "Policy/", ".Factory/", ".Factory"])
    assert.deepEqual(judgedRules(["§6", named]), ["§6", named], named);
  assert.deepEqual(judgedRules(["DOR.MD/DOD.MD"]), ["DOR.MD", "DOD.MD"]);
});

test("#857: an entry with any other word beside its path still needs cover, since the words may name a rule", () => {
  for (const named of ["src/store/items.ts (item states)", "Eligible to Queued in src/store/items.ts", "how approvals are counted in src/gate/approvals.ts", "section 5 in src/store/items.ts",
    "src/store/items.ts: 10-minute renewal", "cell/Dockerfile (the cell's image)"])
    assert.deepEqual(judgedRules([named, "§6"]), [named, "§6"], named);
});

test("#857: a policy file the judge names is kept whatever words surround its path", () => {
  for (const named of [
    "policy/pr-review.md (the review rubric)",
    "policy file policy/pr-review.md",
    "`policy/pr-review.md` rubric",
    "./policy/pr-review.md",
    "/policy/pr-review.md",
    "policy/pr-review.md, line 2",
    "policy/pr-review.md:2",
    "The rubric is in policy/pr-review.md.",
  ]) assert.deepEqual(judgedRules(["§6", named]), ["§6", "policy/pr-review.md"], named);
  assert.deepEqual(judgedRules(["policy/pr-review.md and .factory/dor.md"]), ["policy/pr-review.md", ".factory/dor.md"]);
});

test("#1646: a rule named in words beside a policy file's full path is a rule of its own", () => {
  const path = "policy/pr-review.md";
  for (const [named, ...words] of [
    [`${path} and the state machine`, "the state machine"],
    [`${path}, the state machine`, "the state machine"],
    [`\`${path}\`, and \`the state machine\`.`, "the state machine"],
    [`the state machine and ${path}`, "the state machine"],
    [`the state machine in ${path}`, "the state machine"],
    [`${path} (the state machine)`, "the state machine"],
    [`${path}, leases and red proof`, "leases", "red proof"],
    [`${path} as well as the item states`, "the item states"],
    [`${path} & the address stage`, "the address stage"],
    [`${path} and section 5`, "section 5"],
    [`${path} and sections 5 and 6`, "section 5", "section 6"],
    [`${path}, sections 5, 6 and 7`, "section 5", "section 6"],
    [`${path} and sections 5/6`, "section 5", "section 6"],
    [`${path}, section 5 and 10-minute leases`, "section 5", "10-minute leases"],
    [`${path} / section 6`, "section 6"],
    [`${path} and sections 4-6`, "section 5", "section 6"],
    [`${path} and sections 4 to 7`, "section 5", "section 6"],
    [`${path} and sections 4 through 6`, "section 5", "section 6"],
    [`${path} and sections 5–7`, "section 5", "section 6"],
    [`${path} and sections 2, 4-5 and 8`, "section 5"],
    [`${path} (the line on red proof) and the state machine`, "the state machine"],
    [`${path} (the rubric for the PR review stage) and the state machine`, "the state machine"],
    [`${path} (criterion on the scenario lock) and leases`, "leases"],
    [`${path} (the rubric, the line on leases and red proof) and the state machine`, "the state machine"],
    [`the line on red proof in ${path} and the state machine`, "the state machine"],
    [`the line about leases in ${path} and the state machine`, "the state machine"],
    [`the rubric for the PR review stage in ${path} and the state machine`, "the state machine"],
    [`the line about leases and red proof in ${path} and the state machine`, "the state machine"],
    [`${path} and which stages need approval`, "which stages need approval"],
    [`${path}, the line on red proof, the state machine`, "the state machine"],
    [`${path} (the line on red proof, leases) and the state machine`, "the state machine"],
    [`${path} line 5 / the state machine`, "the state machine"],
    [`${path}, the rubric on tests and the state machine`, "the state machine"],
    [`${path} and the policy file format`, "the policy file format"],
    [`https://github.com/RickSuDev/software-factory/blob/main/${path}#L8 and the scenario lock`, "the scenario lock"],
    [`${path}, src/store/items.ts and approval counting`, "approval counting"],
  ]) {
    assert.deepEqual(judgedRules([named]), [path, ...words], named);
    assert.deepEqual(judgedRuleNames([named]).map(({ sections, ...r }) => r), [path, ...words].map((key) => ({ key, name: key, rule: true })), named);
  }
  assert.deepEqual(judgedRules([`${path}, §7 and the state machine`]), ["§7", path, "the state machine"]);
  assert.deepEqual(judgedRules([`policy/dor.md, the line about leases and ${path} and the state machine`]), ["policy/dor.md", path, "the state machine"]);
  assert.deepEqual(judgedRules([`${path}, the line on red proof in §6 and the state machine`]), ["§6", path, "the state machine"]);
  assert.deepEqual(judgedRules([`${path}, the line on red proof in section 6 and the state machine`]), [path, "the state machine"]);
});

test("#1646: words that only tell of the policy file, or belong to a section beside it, name no rule of their own", () => {
  const path = "policy/pr-review.md";
  for (const named of [`${path}, the review rubric`, `${path} (the PR review stage's rubric)`, `${path} (PR review stage)`, `${path}, for the PR review stage`, `${path}, section 5.1`, `${path} section 5`, `${path} sections 5 and 6`, `${path} and sections 7 and 8`, `${path} and sections 1-4`, `${path} and sections 7-10`,
    `${path}, used at the PR review stage`, `${path}, which the PR review stage reads`, `${path}, read by the PR review stage`, `${path} (the rubric, as applied in the PR review stage)`,
    `${path}, the line about leases`, `${path} (line on red proof)`, `the approval counting line in ${path}`, `${path}, the wording of the state machine line`,
    `the line about leases and red proof in ${path}`, `${path} line on leases and red proof`, `${path}, the line about leases and red proof`, `${path} (the line naming the state machine, leases and red proof)`, `${path} and its criterion on the address stage`,
    `${path}, the review policy`, `${path}, lines 2 and 5`, `${path} and src/worker/lease.ts`, `${path} and the WIP limits`, `${path} and section 7`])
    assert.deepEqual(judgedRules([named]), [path], named);
  assert.deepEqual(judgedRules([`${path} and policy/dor.md`]), [path, "policy/dor.md"]);
  assert.deepEqual(judgedRules([`${path} and §6 leases/claims`]), ["§6", path]);
  assert.deepEqual(judgedRules([`${path}, §6 PR review/address stage`]), ["§6", path]);
});

test("#857: a policy file named by its GitHub link, through the repo's name or in a slash-joined list still needs cover", () => {
  const repo = "https://github.com/RickSuDev/software-factory";
  for (const path of [".factory/dor.md", "policy/dor.md"]) {
    for (const named of [
      `${repo}/blob/main/${path}`,
      `[the rubric](${repo}/blob/main/${path}#L8)`,
      `${repo}/blob/${"0a".repeat(20)}/${path}?plain=1`,
      `${repo}/blob/factory/pbi-857-r1/${path}`,
      `https://raw.githubusercontent.com/RickSuDev/software-factory/refs/heads/main/${path}`,
      `software-factory/${path}`,
      `RickSuDev/software-factory/${path}`,
      `/home/me/software-factory/${path}`,
    ]) assert.deepEqual(judgedRules(["§6", named]), ["§6", path], named);
    assert.deepEqual(judgedRules([`${path}/.factory/dod.md`]), [path, ".factory/dod.md"]);
    assert.deepEqual(judgedRules([`.factory/dod.md/${path}`]), [".factory/dod.md", path]);
    assert.deepEqual(judgedRules([`sop/default.yml/${path}`]), [path]);
    assert.deepEqual(judgedRules([`§6/${path}`]), ["§6", path]);
    assert.deepEqual(judgedRules([`${path}/§6`]), ["§6", path]);
  }
  assert.deepEqual(judgedRules(["dor.md/dod.md"]), ["dor.md", "dod.md"]);
});

test("#857: a path that only contains a policy file's path isn't a policy file", () => {
  for (const named of ["docs/policy/x.md", "./docs/policy/x.md", "../policy/x.md", "my-policy/x.md", "src/policy/policy.ts", "policy/x.md.bak", "policy/x.md/y", "policy/sub/x.md",
    "software-factory/docs/policy/x.md", "https://github.com/RickSuDev/software-factory/blob/main/docs/policy/x.md"])
    assert.deepEqual(judgedRules(["§6", named]), ["§6"], named);
});

test("#857: a path no entry can name is dropped from the named rules too, and never leaves §7 passing alone", () => {
  assert.deepEqual(judgedRuleNames(["sop/default.yml", "§6", "policy/pr-review.md (the review rubric)"]), [
    { key: "§6", name: "spec section §6", rule: true }, { key: "policy/pr-review.md", name: "policy/pr-review.md", rule: true },
  ]);
  // The raw list still shows the dropped name, and an entry that hides one behind §7 needs §7 covered.
  assert.equal(onlyOutsideRules(["§7", "sop/default.yml"]), false);
  assert.deepEqual(judgedRuleNames([".factory/config.yml WIP limits (§7)"]).map((r) => [r.key, r.rule]), [["§7", true]]);
});

test("PBI 687: an entry counts as outside the factory's rules only when it names §7 or §8 and nothing else", () => {
  for (const r of [["§7"], ["Spec §7.2"], ["§7 and §8"], ["§8 dashboard", "§7 WIP limits"]]) assert.equal(onlyOutsideRules(r), true, r.join());
  for (const r of [[], ["§7 and §6 address stage"], ["§7/§6"], ["§§7, 6"], ["§7, §5"], ["policy/dor.md, on WIP in §7"], [".factory/config.yml WIP limits (§7)"], [".factory/config.yml", "§7"], ["section 7"], ["§78"], ["§7 and the state machine"], ["§7 leases"], ["§7 and the scenario lock"], ["§7, 6"]]) {
    assert.equal(onlyOutsideRules(r), false, r.join());
  }
  assert.equal(namesOtherRule("The item has no rules section."), false);
  assert.equal(namesOtherRule("It changes the scheduler in spec §7."), false);
  assert.equal(namesOtherRule("The item states it implements spec §7 and has no rules section."), false);
  for (const t of ["It changes the address stage.", "It changes spec §6.", "It changes section 5.", "It edits policy/dor.md.", "It edits .factory/config.yml.", "It edits dor.md.", "The item changes the state machine.", "It changes when a lease ends.", "It changes approval counting.", "It changes the scenario lock.", "It changes red proof.", "It changes the path floors.", "It changes the NotReady state.", "It adds a state.", "It changes a state transition."]) assert.equal(namesOtherRule(t), true, t);
});

test("the word diff marks only the words that change on each side", () => {
  const d = wordDiff("A lease lasts ten minutes and the worker renews it every minute.", "A lease lasts five minutes and the worker renews it every thirty seconds.");
  assert.deepEqual(d.before.filter((w) => w.changed).map((w) => w.text), ["ten", "minute."]);
  assert.deepEqual(d.after.filter((w) => w.changed).map((w) => w.text), ["five", "thirty", "seconds."]);
  assert.equal(d.before.map((w) => w.text).join(" "), "A lease lasts ten minutes and the worker renews it every minute.");
});

test("a .factory/ policy heading is read by its first word, so a description may follow it", async () => {
  const body = ["## Changes the factory's rules", "", "### `.factory/dor.md` line 8, the rules criterion", "**Before**", "> The item fits one Sprint.", "**After**", "> The item fits one Sprint or less.", ""].join("\n");
  const [ch] = parseRuleChanges(body);
  assert.deepEqual(ch.place, { kind: "policy", path: ".factory/dor.md" });
  const [c] = await checkRuleChanges([ch], async (p) => (p === ".factory/dor.md" ? "- [ ] The item fits one Sprint.\n" : null));
  assert.equal(c.problem, undefined);
});

test("#638: a policy file holding an emphasised After as written holds it, as does one without the emphasis", () => {
  const place = { kind: "policy" as const, path: ".factory/dor.md" };
  const after = "A lease lasts *five* minutes.";
  assert.equal(placeHolds("- [ ] A lease lasts *five* minutes.\n", place, after), true);
  assert.equal(placeHolds("- [ ] A lease lasts five minutes.\n", place, after), true);
  assert.equal(placeHolds("* A lease lasts *five* minutes.\n* Another rule.\n", place, "A lease lasts five minutes."), true);
  assert.equal(placeHolds("- [ ] A lease lasts *ten* minutes.\n", place, after), false);
});

test("#638: a spec After with two globs holds where the spec holds it as written", () => {
  const html = '<section><h2><span class="n">06</span> S</h2><p>The guard reads <code>src/*.ts</code> and <code>test/*.ts</code> files.</p></section>';
  assert.equal(placeHolds(html, { kind: "spec", section: "§6" }, "The guard reads `src/*.ts` and `test/*.ts` files."), true);
  assert.equal(placeHolds(html, { kind: "spec", section: "§6" }, "The guard reads `src/*.ts` and `lib/*.ts` files."), false);
});

test("#638: each line of a policy After that opens a list item has to open a line of the file", () => {
  const place = { kind: "policy" as const, path: ".factory/dor.md" };
  const after = "- [ ] The item fits one Sprint.\n- [ ] The item names its owner.";
  assert.equal(placeHolds("# DoR\n\n- [ ] The item fits one Sprint.\n- [ ] The item names its owner.\n", place, after), true);
  assert.equal(placeHolds("# DoR\n\n- [ ] The item fits one Sprint. - [ ] The item names its owner.\n", place, after), false);
  // A wrapped sentence, its second line opening no block, holds however the file breaks it.
  assert.equal(placeHolds("- [ ] The item fits one Sprint and\n  names its owner.\n", place, "- [ ] The item fits one Sprint\nand names its owner."), true);
});

test("#638: ruleChangeAfters keeps each After's quote lines as written, and parseRuleChanges still joins them", () => {
  const body = ["## Changes the factory's rules", "", "### `.factory/dor.md`", "**Before**", "> - [ ] One.", "", "**After**", ">", "> - [ ] One.", "> - [ ] Two.  ", ">", "", "### Spec §6", "**Before**", "> a", ""].join("\n");
  assert.deepEqual(ruleChangeAfters(body), [{ heading: ".factory/dor.md", after: "- [ ] One.\n- [ ] Two." }, { heading: "Spec §6", after: null }]);
  assert.equal(parseRuleChanges(body)[0]!.after, "- [ ] One. - [ ] Two.");
});

test("a body without its rules section loses the section's entries too (PBI 687)", () => {
  const body = section("## Changes the factory's rules\n\n### Spec §7\n\n**Before**\n> a\n\n**After**\n> b\n\n## Notes\n\n- kept");
  assert.equal(withoutRulesSection(body), "Lead.\n\n## Acceptance criteria\n\n- One\n\n## Notes\n\n- kept");
  assert.equal(withoutRulesSection("Lead.\n"), "Lead.\n");
});
