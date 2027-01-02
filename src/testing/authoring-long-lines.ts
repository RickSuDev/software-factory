// #538: reads one very long line of each kind that a pattern in authoring.ts or rule-changes.ts could start over on: a
// long run of one sign, or a short piece over and over. authoring.test.ts runs it as a process of its own, since a
// pattern that starts over holds its process for many minutes and only killing it ends that. It prints each kind as it begins
// it, so the last one printed is the one that hangs, and "read them all" at the end.
import { writeSync } from "node:fs";
import { parseCriteria } from "../policy/policy.ts";
import { authoringFaults, namesWhatItImplements } from "../gate/authoring.ts";
import { RULES_HEADING, SPEC_PATH } from "../gate/rule-changes.ts";

/** Makes the longest lines over a million characters, where starting over from every character takes hundreds of billions of steps. */
const K = 20_000;
const LINES = {
  "a word": "a".repeat(60 * K), "opening brackets": "[".repeat(60 * K), "section signs": "§".repeat(60 * K), "emphasis marks": "*_".repeat(30 * K),
  "spaces": `x${" ".repeat(60 * K)}x`, "signs in a word": `a${".".repeat(60 * K)}b spec section`, "a word before the name": `${"a".repeat(60 * K)} b spec section`,
  "links with no end": "[a](".repeat(15 * K), "links with an open bracket": "[a](b(c)".repeat(8 * K), "spec sections": "or spec section ".repeat(4 * K),
  "sections of": "a section of ".repeat(5 * K), "a spec's": "spec's a ".repeat(7 * K), "a data URI": `data:image/png;base64,${"iVBORw0K+/".repeat(6 * K)}`,
  "sections left unchanged": "no §6 is unchanged, and ".repeat(3 * K), "a list of sections": `${"§6, ".repeat(15 * K)}are unchanged`, "spaces after a no": `§6 no${" ".repeat(60 * K)}x`,
  "a word after a no": `§6 no ${"a".repeat(60 * K)}`, "leaves": `§6 not ${"leaves ".repeat(8 * K)}`, "quotes in an unchanged line": `§6 unchanged ${'"'.repeat(60 * K)}`,
  "brackets in an unchanged line": `§6 unchanged ${"(".repeat(60 * K)}`, "changes before a no": `§6 ${"changes ".repeat(7 * K)}no`, "spaces in an unchanged line": `§6${" ".repeat(60 * K)}unchanged`,
  "spaces after a comma": `§6 unchanged,${" ".repeat(60 * K)}x`, "ands": `§6 unchanged${" and".repeat(15 * K)}`,
  "sections and a no": `no ${"§6 and ".repeat(15 * K)}x`, "sections left alone": "leaves §6 alone and §5 ".repeat(4 * K), "nots": `§6 ${"not ".repeat(20 * K)}`, "signs after a no": `§6 no x${",".repeat(60 * K)}x`,
  "spaces in an entry's heading": `### a${" ".repeat(60 * K)}x`, "marks in an entry's heading": `### a${"#".repeat(60 * K)}x`, "signs in an entry's path": `### a${".".repeat(60 * K)}x`,
  "spaces after a label": `### Spec §6\n\n**After**${" ".repeat(60 * K)}\rx`, "spaces that open a heading": `###${" ".repeat(60 * K)}\rx`,
  "spaces in an After": `### Spec §6\n\n**After**\n> a${" ".repeat(60 * K)}x`,
};

const dor = {
  criteria: parseCriteria(
    "- [ ] An item that changes the factory's own rules says so under a `## Changes the factory's rules` section.\n- [ ] The item names the plan task or spec section it implements.",
  ),
};
const spec = '<section><h2><span class="n">06</span> Engine</h2><p>A lease lasts ten minutes.</p></section>';
const main = async (path: string) => (path === SPEC_PATH ? spec : null);
for (const [name, line] of Object.entries(LINES)) {
  writeSync(1, `${name}\n`);
  namesWhatItImplements(line);
  await authoringFaults(`${RULES_HEADING}\n\n${line}`, dor, main);
}
writeSync(1, "read them all\n");
