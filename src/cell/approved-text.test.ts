import assert from "node:assert/strict";
import { test } from "node:test";
import { SPEC_PATH } from "../gate/rule-changes.ts";
import { APPROVED_TEXT_HEADING, approvedTextBlock, MISSING_TEXT_HEADING, missingApprovedText, missingTextBlock, WORD_FOR_WORD } from "./approved-text.ts";

const body = (...entries: [string, string, string][]) => ["Lead.", "", "## Changes the factory's rules", "",
  ...entries.flatMap(([h, before, after]) => [`### ${h}`, "**Before**", `> ${before}`, "", "**After**", `> ${after}`, ""]), "## Notes", "### Not a rule", "> x"].join("\n");

const spec = (sections: Record<number, string>) => Object.entries(sections).map(([n, html]) =>
  `<section><h2><span class="n">${n.padStart(2, "0")}</span> S</h2>\n${html}\n</section>`).join("\n");

const reader = (files: Record<string, string>) => async (p: string) => files[p] ?? null;

test("the approved-text block holds each After text exactly under its heading's label, in order", () => {
  const b = approvedTextBlock(body(["Spec §6", "Ten.", "A lease lasts *five* minutes — every `60 s`."], ["`.factory/dor.md`", "One.", "Two & more."]));
  assert.ok(b.startsWith(`${APPROVED_TEXT_HEADING}\n`));
  assert.ok(b.includes("### Spec §6\n\nA lease lasts *five* minutes — every `60 s`."));
  assert.ok(b.indexOf("### Spec §6") < b.indexOf("### .factory/dor.md\n\nTwo & more."));
  assert.ok(!b.includes("Ten.") && !b.includes("Not a rule"));
});

test("a body without the rules section, or with none, gets no approved-text block", () => {
  assert.equal(approvedTextBlock(undefined), "");
  assert.equal(approvedTextBlock("## Rule changes\n\n### Spec §6\n**After**\n> Five."), "");
});

test("the word-for-word instruction names owner-approved text, rewording and reporting", () => {
  assert.match(WORD_FOR_WORD, /owner-approved text.*word for word, never reworded, shortened, split or merged with your own words, and add no sentence of your own inside it/);
  assert.match(WORD_FOR_WORD, /owner-approved text can't be used as written.*report it/);
});

test("an After text is missing when its spec section doesn't hold it, even if another section does", async () => {
  const b = body(["Spec §10", "Once.", "Retries twice, then asks the owner."]);
  assert.deepEqual(await missingApprovedText(b, reader({ [SPEC_PATH]: spec({ 10: "<p>Once.</p>", 11: "<p>Retries twice, then asks the owner.</p>" }) })),
    [{ label: "Spec §10", text: "Retries twice, then asks the owner." }]);
  assert.equal((await missingApprovedText(b, reader({}))).length, 1);
  assert.equal((await missingApprovedText(b, reader({ [SPEC_PATH]: spec({ 10: "<p>Retries twice, then asks the Owner.</p>" }) }))).length, 1);
});

test("markup, entities and line breaks in the spec, and emphasis in the After, don't make it missing", async () => {
  const b = body(["Spec §10", "Once.", "A stage *retries* `twice` & > 2, then asks."]);
  const html = "<p>A stage <em>retries</em>\n  <code>twice</code> &amp; &gt; 2,\n  then asks.</p>";
  assert.deepEqual(await missingApprovedText(b, reader({ [SPEC_PATH]: spec({ 10: html }) })), []);
});

test("a policy heading is looked for in its file, and a heading naming no rules file is never read", async () => {
  const b = body([".factory/dor.md", "One.", "One and two."], ["src/secret.ts", "a", "b"]);
  const read: string[] = [];
  const got = await missingApprovedText(b, async (p) => { read.push(p); return p === ".factory/dor.md" ? "# dor\n\nOne and two. More." : null; });
  assert.deepEqual(got, []);
  assert.deepEqual(read, [".factory/dor.md"]);
});

test("the missing-text block names each text, asks the reviewer for a finding and keeps main's newer words", () => {
  assert.equal(missingTextBlock([]), "");
  const r = missingTextBlock([{ label: "Spec §10", text: "Twice." }]);
  assert.ok(r.startsWith(`${MISSING_TEXT_HEADING}\n`) && r.endsWith("### Spec §10\n\nTwice."));
  assert.match(r, /finding/);
  assert.match(r, /`main` changed the same sentence after the approval, the branch keeps `main`'s newer words there and adds what the After adds/);
  assert.doesNotMatch(missingTextBlock([{ label: "Spec §10", text: "Twice." }], "addresser"), /finding/);
});

test("#1713: the missing-text block says to leave out the sentences main removed, and only those of a text it names", () => {
  const missing = [{ label: "Spec §10", text: "It is *tried* twice. The owner is told." }];
  const change = (label: string, approved: string, current: string | null) => ({ label, place: { kind: "spec" as const, section: label.slice(5) }, sentences: [{ approved, current }] });
  const changed = [change("Spec §10", "The owner is told.", null), change("Spec §10", "It is tried twice.", "It is tried thrice."), change("Spec §10", "Only the Before says this.", null), change("Spec §6", "The owner is told.", null)];
  for (const who of ["reviewer", "addresser"] as const) {
    const b = missingTextBlock(missing, who, changed);
    assert.match(b, /The branch leaves each one below out[^\n]*\n\n> The owner is told\.\n\n### Spec §10/);
    assert.equal(missingTextBlock(missing, who, changed.slice(1)), missingTextBlock(missing, who));
  }
  assert.match(missingTextBlock(missing, "reviewer", changed), /Give no finding on a text that lacks only such a sentence/);
  assert.match(missingTextBlock(missing, "addresser", changed), /A text that lacks only such a sentence needs no change/);
});

test("an After of several lines reaches the block with its lines as written, and is missing from a file that runs them together", async () => {
  const after = "- [ ] The item fits one Sprint.\n- [ ] The item names its owner.";
  const b = ["## Changes the factory's rules", "", "### .factory/dor.md", "", "**Before**", "", "> - [ ] The item fits one Sprint.", "", "**After**", "", after.replace(/^/gm, "> "), ""].join("\n");
  assert.ok(approvedTextBlock(b).endsWith(`### .factory/dor.md\n\n${after}`));
  assert.deepEqual(await missingApprovedText(b, reader({ ".factory/dor.md": `# DoR\n\n${after}\n` })), []);
  assert.deepEqual(await missingApprovedText(b, reader({ ".factory/dor.md": "# DoR\n\n- [ ] The item fits one Sprint. - [ ] The item names its owner.\n" })),
    [{ label: ".factory/dor.md", text: after }]);
});
