import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SPEC_PATH } from "../gate/rule-changes.ts";
import { changedTextBlock, changedTextNote, CHANGED_TEXT_HEADING } from "./approved-text.ts";
import { changedApprovedText, fileVersions } from "./changed-text.ts";

const quote = (t: string) => t.replace(/^/gm, "> ");
const body = (...entries: [string, string, string][]) => ["## Changes the factory's rules", "",
  ...entries.flatMap(([h, before, after]) => [`### ${h}`, "**Before**", quote(before), "", "**After**", quote(after), ""])].join("\n");
const section = (html: string, n = 6) => `<section><h2><span class="n">${String(n).padStart(2, "0")}</span> S</h2>\n${html}\n</section>`;

/** The changed sentences of one §6 entry, `history` being the section's HTML on main, oldest first. */
async function changedIn(history: string[], before: string, after: string): Promise<[string, string | null][]> {
  const got = await changedApprovedText(body(["Spec §6", before, after]), async function* (p) {
    assert.equal(p, SPEC_PATH);
    for (const h of [...history].reverse()) yield section(h);
  });
  return got.flatMap((c) => c.sentences.map((s): [string, string | null] => [s.approved, s.current]));
}

test("a reworded sentence comes with main's wording now, from the newest version that held the approved one", async () => {
  assert.deepEqual(await changedIn(["<p>A one. B two. C three.</p>", "<p>A one. B <b>two</b> mid. C three.</p>", "<p>A one. B\n new &amp; last. C three.</p>"],
    "A one.", "A changed. B two."), [["B two.", "B new & last."]]);
});

test("a removed sentence has no wording now, and so has one whose section is gone", async () => {
  assert.deepEqual(await changedIn(["<p>A one. B two. C three.</p>", "<p>A one. C three.</p>"], "A one.", "A new. B two."), [["B two.", null]]);
  const got = await changedApprovedText(body(["Spec §6", "A one.", "A new."]), async function* () { yield section("<p>X.</p>", 7); yield section("<p>A one.</p>"); });
  assert.deepEqual(got[0]!.sentences, [{ approved: "A one.", current: null }]);
});

test("when main removed one sentence and reworded its neighbour, each gets its own answer", async () => {
  assert.deepEqual(await changedIn(["<p>Start. The owner is told of each retry. A lease lasts ten minutes. End.</p>", "<p>Start. A lease lasts five minutes. End.</p>"],
    "Start.", "Begin. The owner is told of each retry. A lease lasts ten minutes."),
  [["The owner is told of each retry.", null], ["A lease lasts ten minutes.", "A lease lasts five minutes."]]);
});

test("a sentence main split, merged into another or moved isn't called removed", async () => {
  const s = "A lease lasts ten minutes and the cell renews it.";
  assert.deepEqual(await changedIn([`<p>Start. ${s} End.</p>`, "<p>Start. A lease lasts ten minutes. The cell renews it. End.</p>"], "Start.", `Go. ${s}`),
    [[s, "A lease lasts ten minutes. The cell renews it."]]);
  assert.deepEqual(await changedIn(["<p>Start. The cell renews its lease. A lapsed item waits for the owner. End.</p>", "<p>Start. The cell renews its lease, and a lapsed item waits for the owner. End.</p>"],
    "Start.", "Go. The cell renews its lease. A lapsed item waits for the owner."),
  [["The cell renews its lease.", "The cell renews its lease, and a lapsed item waits for the owner."], ["A lapsed item waits for the owner.", "The cell renews its lease, and a lapsed item waits for the owner."]]);
  assert.deepEqual(await changedIn([`<p>Start. ${s} Mid. End.</p>`, "<p>Start. Mid. A lease lasts nine minutes and the cell renews it. End.</p>"], "Start.", `Go. ${s}`),
    [[s, "A lease lasts nine minutes and the cell renews it."]]);
});

test("a short sentence main merged into the one beside it isn't called removed, and is replaced on purpose when the Before quotes the merge", async () => {
  const cases: [string, string, string][] = [
    ["The owner is told.", "The item waits.", "The owner is told and the item waits."],
    ["The owner is told by comment.", "The item then waits for an answer.", "The owner is told by comment, and the item waits until someone replies."],
    ["The item is told.", "The item waits.", "The item is told and waits."],
  ];
  for (const [one, two, merged] of cases) {
    const history = [`<p>Start. ${one} ${two} End.</p>`, `<p>Start. ${merged} End.</p>`];
    assert.deepEqual(await changedIn(history, merged, `${one} ${two}`), []);
    assert.deepEqual(await changedIn(history, "Start.", `Go. ${one} ${two}`), [[one, merged], [two, merged]]);
  }
  // A new sentence after the merge doesn't take the place of the one merged.
  assert.deepEqual(await changedIn(["<p>Start. The owner is told. The item waits. End.</p>", "<p>Start. The owner is told and the item waits. Retries stop. End.</p>"],
    "The owner is told and the item waits.", "The owner is told. The item waits."), []);
});

test("a short sentence main removed is still called removed when main reworded the one beside it", async () => {
  const history = ["<p>Start. The owner is told. The item waits. End.</p>", "<p>Start. The owner is told at once and by the cell. End.</p>"];
  assert.deepEqual(await changedIn(history, "The owner is told at once and by the cell.", "The owner is told. The item waits."), [["The item waits.", null]]);
});

test("a sentence main removed isn't called merged for a word or two it shares with the reworded sentence beside it", async () => {
  const retries = "A failed stage retries once.";
  const cases: [string, string, string][] = [
    [retries, "The owner is told.", "A failed stage retries once, unless the owner stops it."],
    ["A retry starts after a minute.", "The cell logs it.", "A retry starts after a minute in the cell."],
    [retries, "It stops.", "A failed stage retries once, unless the owner stops it."],
    [retries, "The owner gets a comment.", "A failed stage retries once, unless the owner says no in a comment."],
  ];
  for (const [kept, removed, reworded] of cases) {
    const history = [`<p>Start. ${kept} ${removed} End.</p>`, `<p>Start. ${reworded} End.</p>`];
    assert.deepEqual(await changedIn(history, reworded, `${reworded} Now. ${removed}`), [[removed, null]]);
    assert.deepEqual(await changedIn(history, "Start.", `Go. ${removed}`), [[removed, null]]);
  }
});

test("a short sentence merged with a reworded one is found by its one word of its own", async () => {
  for (const [one, two, merged] of [["The item is told.", "The item waits.", "The item is told at once and waits."], ["The item waits.", "The item is told.", "The item waits and is told."]] as const) {
    assert.deepEqual(await changedIn([`<p>Start. ${one} ${two} End.</p>`, `<p>Start. ${merged} End.</p>`], merged, `${one} ${two}`), []);
  }
});

test("a sentence reworded where it stood keeps its own rewording when the one beside it was reworded too", async () => {
  const cases: [string, string, string, string][] = [
    ["A failed stage retries once.", "The owner is told.", "A failed stage retries once, unless the owner stops it.", "The cell posts a comment."],
    ["The lease lasts ten minutes.", "The cell renews the lease.", "The lease lasts ten minutes from the cell's last renewal.", "A worker extends it."],
  ];
  for (const [one, two, newOne, newTwo] of cases) {
    const history = [`<p>Start. ${one} ${two} End.</p>`, `<p>Start. ${newOne} ${newTwo} End.</p>`];
    assert.deepEqual(await changedIn(history, newTwo, two), []);
    assert.deepEqual(await changedIn(history, "Start.", `Go. ${two}`), [[two, newTwo]]);
  }
  // Main's neighbour now holds the sentence's words, and a new sentence stands where it stood: quoting either replaces it on purpose.
  const both = ["<p>Start. The owner is told. The item waits. End.</p>", "<p>Start. The owner is told and the item waits. Retries stop. End.</p>"];
  assert.deepEqual(await changedIn(both, "Retries stop.", "The item waits."), []);
});

test("wording the Before quotes from main, whole or in part, is replaced on purpose", async () => {
  const history = ["<p>A. A lease lasts ten minutes. C.</p>", "<p>A. A lease lasts five minutes. C.</p>"];
  assert.deepEqual(await changedIn(history, "A lease lasts five minutes.", "A lease lasts ten minutes."), []);
  assert.deepEqual(await changedIn(history, "lasts five minutes", "lasts ten minutes"), []);
  // A part both wordings hold doesn't show that the Before knows the new one.
  assert.deepEqual(await changedIn(history, "A lease lasts", "A lease lasts ten minutes."), [["A lease lasts ten minutes.", "A lease lasts five minutes."]]);
});

test("wording main both moved and reworded is replaced on purpose when the Before quotes it", async () => {
  const old = "A lease lasts ten minutes.";
  const now = "Each lease now lasts five minutes.";
  const then = `<p>Start. ${old} The cell stops. End.</p>`;
  const moved = `<p>Start. The cell stops. ${now} End.</p>`;
  assert.deepEqual(await changedIn([`<p>Start. The cell stops. ${old} End.</p>`, `<p>Start. ${now} The cell stops. End.</p>`], now, old), []);
  assert.deepEqual(await changedIn([then, moved], now, old), []);
  // Quoted only in part, by words that are new.
  assert.deepEqual(await changedIn([then, moved], "now lasts five minutes", old), []);
  // An unrelated new sentence stands where it stood.
  assert.deepEqual(await changedIn([then, `<p>Start. Retries stop. The cell stops. ${now} End.</p>`], now, old), []);
  // It went where main removed an unrelated sentence.
  assert.deepEqual(await changedIn([`<p>Start. ${old} The cell stops. Retries follow. End.</p>`, moved], now, old), []);
  // It was merged with its neighbour on the way.
  const merged = "Soon the owner is told by a comment on the issue and every waiting item waits.";
  assert.deepEqual(await changedIn(["<p>Start. The owner is told by comment. The item waits. Mid. End.</p>", `<p>Start. Mid. ${merged} End.</p>`], merged, "The owner is told by comment. The item waits."), []);
});

test("a sentence main removed is still reported when the Before quotes a moved sentence that isn't its rewording", async () => {
  const old = "A lease lasts ten minutes.";
  const then = `<p>Start. ${old} The cell stops. End.</p>`;
  // Not quoted, and quoted only by words main held before.
  const moved = "<p>Start. The cell stops. Each lease now lasts five minutes. End.</p>";
  assert.deepEqual(await changedIn([then, moved], "Start.", old), [[old, null]]);
  assert.deepEqual(await changedIn([then, moved], "minutes", old), [[old, null]]);
  // About something else.
  assert.deepEqual(await changedIn([then, "<p>Start. The cell stops. The owner gets a comment. End.</p>"], "The owner gets a comment.", old), [[old, null]]);
  // The rewording of its neighbour, which moved too.
  const told = "Now the owner is told at once by the cell.";
  const gone = "The owner is told of retries.";
  assert.deepEqual(await changedIn([`<p>Start. The owner is told at once. ${gone} Mid. End.</p>`, `<p>Start. Mid. ${told} End.</p>`], told, gone), [[gone, null]]);
  // A sentence main only moved isn't new.
  const kept = "The lease of a worker lasts some minutes.";
  assert.deepEqual(await changedIn([`<p>Start. ${kept} ${old} The cell stops. It waits. End.</p>`, `<p>Start. The cell stops. It waits. ${kept} End.</p>`], kept, old), [[old, null]]);
});

test("a split sentence is quoted with both halves, however much main added to either", async () => {
  const s = "The reviewer reads the pull request against the rubric, and ends with its verdict on each open thread.";
  const [one, two] = ["The reviewer reads the pull request against the rubric", "It ends with its verdict on each open thread"];
  const more = "together with the title, body, linked issue, owner's answers, signed scenarios, earlier rounds, failing checks and every note left since";
  for (const now of [`${one}, ${more}. ${two}.`, `${one}. ${two}, ${more}.`, `${one}, ${more}. ${two}, ${more}.`]) {
    assert.deepEqual(await changedIn([`<p>Start. ${s} End.</p>`, `<p>Start. ${now} End.</p>`], "Start.", `Go. ${s}`), [[s, now]]);
    // An unrelated sentence main removed beside it doesn't claim a half.
    assert.deepEqual(await changedIn([`<p>Start. ${s} Retries stop. End.</p>`, `<p>Start. ${now} End.</p>`], "Start.", `Go. ${s}`), [[s, now]]);
  }
  const short = "The item is told and waits.";
  const split = "The item is told at once. It waits until someone replies to the comment.";
  assert.deepEqual(await changedIn([`<p>Start. ${short} End.</p>`, `<p>Start. ${split} End.</p>`], "Start.", `Go. ${short}`), [[short, split]]);
});

test("a new sentence beside a reworded one isn't quoted as its other half", async () => {
  const old = "A lease lasts ten minutes.";
  for (const beside of ["Ten retries follow.", "The owner gets a comment."]) {
    assert.deepEqual(await changedIn([`<p>Start. ${old} End.</p>`, `<p>Start. A lease lasts five minutes. ${beside} End.</p>`], "Start.", `Go. ${old}`), [[old, "A lease lasts five minutes."]]);
  }
});

test("a sentence main now holds only inside a longer one has changed, however it opens or ends", async () => {
  const cases: [string, string][] = [
    ["CI runs the scenarios again.", "Unless the owner stopped it, CI runs the scenarios again."],
    ["`factory.json` names the command.", "When the repo has one, factory.json names the command."],
    ["10 minutes is the limit!", "For a lease, 10 minutes is the limit!"],
    ["Green asks \"is it done?\"", "After each run, Green asks \"is it done?\""],
    ["CI runs the scenarios again", "Unless the owner stopped it, CI runs the scenarios again at once"],
    // Too short to be found by its likeness.
    ["CI waits.", "Unless the owner has already stopped the item from its page on the Floor, CI waits."],
  ];
  for (const [old, now] of cases) {
    const approved = old.replaceAll("`", "");
    const history = [`<p>Start.</p><p>${approved}</p><p>Mid. End.</p>`, `<p>Start.</p><p>${now}</p><p>Mid. End.</p>`];
    assert.deepEqual(await changedIn(history, "Start.", `Go.\n\n${old}`), [[approved, now]]);
    assert.deepEqual(await changedIn(history, old, "CI does something else."), [[approved, now]]);
    // Moved as well, with and without a new sentence where it stood.
    for (const there of ["", "<p>Retries stop.</p>"]) {
      assert.deepEqual(await changedIn([history[0]!, `<p>Start.</p>${there}<p>Mid.</p><p>${now}</p><p>End.</p>`], "Start.", `Go.\n\n${old}`), [[approved, now]]);
    }
    // The Before quotes the longer one, so the item replaces it on purpose.
    assert.deepEqual(await changedIn(history, now, old), []);
  }
});

test("a part of a sentence main never held whole and still holds, or words main only laid out anew, haven't changed", async () => {
  const long = "Unless the owner stopped it, CI runs the scenarios again.";
  assert.deepEqual(await changedIn([`<p>Start. ${long} End.</p>`, `<p>Start. ${long} Ends.</p>`], "CI runs the scenarios again.", "CI runs the scenarios twice."), []);
  assert.deepEqual(await changedIn(["<p>CI runs: one, two.</p>", "<p>CI runs:</p><ul><li>one,</li><li>two.</li></ul>"], "CI runs: one, two.", "CI runs: one."), []);
});

test("a part of a sentence main never held whole has changed once main reworded the sentence around it", async () => {
  assert.deepEqual(await changedIn(["<p>Start. When main is red, CI waits. End.</p>", "<p>Start. When main is red, CI stops. End.</p>"], "CI waits.", "CI waits for the owner."),
    [["CI waits.", "When main is red, CI stops."]]);
});

test("a glob keeps its stars in both quotes, in the spec and in a policy file, with or without code marks", async () => {
  const globs: [string, string][] = [["src/*.ts", "test/*.ts"], ["features/**/*.feature", "src/**/*.ts"], ["'*.md'", "'*.html'"], ["/v1/blobs/*", "/v1/*"], ["src/**", "test/**"], ["__tests__/*.ts", "a__b__c"]];
  for (const [a, b] of globs) {
    const [old, now] = [`The gate reads ${a} and ${b}, once.`, `The gate reads ${a} and ${b}, twice.`];
    const coded = `The **gate** reads \`${a}\` *and \`${b}\`*, once.`;
    const html = (s: string) => `<p>${s.replace(a, `<code>${a}</code>`).replace(b, `<code>${b}</code>`)}</p>`;
    assert.deepEqual(await changedIn([html(old), html(now)], "A one.", coded), [[old, now]]);
    const inPolicy = (s: string) => `- ${s.replace(a, `\`${a}\``).replace(b, `\`${b}\``)}\n`;
    const got = await changedApprovedText(body(["policy/dor.md", "- A one.", `- ${coded}`]), async function* () { yield inPolicy(now); yield inPolicy(old); });
    assert.deepEqual(got.map((c) => c.sentences), [[{ approved: old, current: now }]]);
    if (!a.startsWith("__")) assert.deepEqual(await changedIn([html(old), html(now)], "A one.", old), [[old, now]]);
  }
});

test("emphasis in approved text doesn't count, wherever it stands", async () => {
  for (const s of ["**A**/**B** *wait* for __main__.", "*A/B wait for main.*", "**A/B *wait* for** `main`.", "A/B (*wait*) for main."]) {
    const plain = s.includes("(") ? "A/B (wait) for main." : "A/B wait for main.";
    assert.deepEqual(await changedIn([`<p>${plain}</p>`, "<p>A/B wait for a day.</p>"], "A one.", s), [[plain, "A/B wait for a day."]]);
  }
});

test("a sentence main dropped isn't given another's wording that held its words all along", async () => {
  const other = "When main is red, CI waits.";
  assert.deepEqual(await changedIn([`<p>Start. CI waits. Mid. ${other}</p>`, `<p>Start. Mid. ${other}</p>`], "Start.", "Go. CI waits."), [["CI waits.", null]]);
  assert.deepEqual(await changedIn([`<p>Start. CI waits. Mid. ${other}</p>`, `<p>Start. CI stops. Mid. ${other}</p>`], "Start.", "Go. CI waits."), [["CI waits.", "CI stops."]]);
});

test("new text, text main still holds and text main put back haven't changed", async () => {
  assert.deepEqual(await changedIn(["<p>A one. B two.</p>", "<p>A one. B three.</p>"], "A one.", "A *one*. New `one`."), []);
  assert.deepEqual(await changedIn(["<p>A one.</p>", "<p>A two.</p>", "<p>A <i>one</i>.</p>"], "A one.", "A one. More."), []);
});

test("a policy file's list items are compared one by one, and a heading naming no rules file is never read", async () => {
  const read: string[] = [];
  const got = await changedApprovedText(body(["src/secret.ts", "a", "b"], [".factory/dor.md", "- [ ] The item has a goal", "- [ ] The item has a goal and a Size\n- [ ] The item fits one Sprint"]), async function* (p) {
    read.push(p);
    yield "# DoR\n\n- [ ] The item has a goal\n- [ ] The item fits one Sprint\n  of a week\n";
    yield "# DoR\n\n- [ ] The item has a goal\n- [ ] The item fits one Sprint\n";
  });
  assert.deepEqual(read, [".factory/dor.md"]);
  // Main still holds the criterion's words, but as part of a longer one.
  assert.deepEqual(got.map((c) => [c.label, c.sentences]), [[".factory/dor.md", [{ approved: "The item fits one Sprint", current: "The item fits one Sprint of a week" }]]]);
  const reworded = await changedApprovedText(body(["policy/dor.md", "- One is set", "- One is set now\n- Two is set"]), async function* () {
    yield "- One is set\n- Two was set\n";
    yield "- One is set\n- Two is set\n";
  });
  assert.deepEqual(reworded, [{ label: "policy/dor.md", place: { kind: "policy", path: "policy/dor.md" }, sentences: [{ approved: "Two is set", current: "Two was set" }] }]);
});

test("a body with no rules section reads nothing", async () => {
  assert.deepEqual(await changedApprovedText("Lead.", () => assert.fail("read main")), []);
});

test("the block and the note name each place, and are empty of both with nothing changed", () => {
  assert.equal(changedTextBlock([]), "");
  const changed = [{ label: "Spec §6", place: { kind: "spec" as const, section: "§6" }, sentences: [{ approved: "Old.", current: "New." }, { approved: "Gone.", current: null }] }];
  const b = changedTextBlock(changed);
  assert.ok(b.startsWith(`${CHANGED_TEXT_HEADING}\n`));
  assert.match(b, /### Spec §6\n\n- The approved text says:\n\n {2}> Old\.\n\n {2}`main` now says:\n\n {2}> New\.\n\n- `main` removed this.*\n\n {2}> Gone\.$/);
  assert.match(b, /Keep `main`'s newer words there, and add only what the After adds\./);
  assert.match(changedTextNote([...changed, ...changed]), /changed on `main` since, in spec section §6, so/);
});

test("fileVersions gives a file's versions at a commit, newest first, with a deletion as null", async () => {
  const dir = mkdtempSync(join(tmpdir(), "versions-"));
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, encoding: "utf8" }).trim();
  const all = async (at: string, path: string) => { const out: (string | null)[] = []; for await (const v of fileVersions(dir, at, path)) out.push(v); return out; };
  try {
    git("init", "-q", "-b", "main");
    const write = (text: string) => { writeFileSync(join(dir, "a.md"), text); git("add", "-A"); git("commit", "-q", "-m", "w"); };
    const texts = Array.from({ length: 45 }, (_, i) => `§ ${i}\n`);
    for (const t of texts) write(t);
    const at = git("rev-parse", "HEAD");
    git("rm", "-q", "a.md");
    git("commit", "-q", "-m", "rm");
    assert.deepEqual(await all(at, "a.md"), [...texts].reverse());
    assert.deepEqual(await all("HEAD", "a.md"), [null, ...[...texts].reverse()]);
    assert.deepEqual(await all("HEAD", "b.md"), []);
    await assert.rejects(all("nope", "a.md"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
