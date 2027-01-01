import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dropSkipMarkers, holdsSkipMarker, squashMessage as squashOf, type PrCommit } from "./skip-ci.ts";

/** The squash message of a PR by octo whose commits, given as their messages, are octo's too. */
const squashMessage = (title: string, n: number, messages: string[]) =>
  squashOf(title, n, messages.map((message) => by("octo", message)), "octo");
const by = (login: string | null, message: string, name = login ?? "Kim", email = `${name}@example.com`): PrCommit => ({ message, author: { name, email, login } });
/** The trailers git reads from a message. */
const trailers = (m: { commitTitle: string; commitMessage: string } | null) =>
  execFileSync("git", ["interpret-trailers", "--parse"], { input: `${m!.commitTitle}\n\n${m!.commitMessage}\n` }).toString().trim().split("\n");

describe("skip-CI markers (#1132)", () => {
  test("each bracketed marker, in any case, is a marker, and the bare words aren't", () => {
    for (const m of ["[skip ci]", "[ci skip]", "[no ci]", "[skip actions]", "[actions skip]", "[SKIP CI]", "[Skip Ci]", "[NO CI]"]) {
      assert.ok(holdsSkipMarker(`Make it pass ${m}`), m);
    }
    assert.ok(!holdsSkipMarker("The scratch commit carries skip ci"));
    assert.ok(!holdsSkipMarker("Say skip-checks: true is a trailer"));
  });

  test("a bracketed marker loses its brackets, anywhere in the message", () => {
    assert.equal(dropSkipMarkers("The scratch commit carries [skip ci]"), "The scratch commit carries skip ci");
    assert.equal(dropSkipMarkers("Subject\n\nBody [NO CI] and [Actions Skip]\n"), "Subject\n\nBody NO CI and Actions Skip\n");
  });

  test("a skip-checks trailer, in any case or spacing, is dropped and the other trailers stay", () => {
    for (const t of ["skip-checks: true", "skip-checks:true", "Skip-Checks: true", "skip-checks: TRUE"]) {
      assert.equal(dropSkipMarkers(`Make it pass\n\nRefs #482\n${t}\n`), "Make it pass\n\nRefs #482\n", t);
    }
  });

  test("a message with no marker comes back unchanged", () => {
    const m = "Make it pass\n\nRefs #482\n\n";
    assert.equal(dropSkipMarkers(m), m);
  });

  test("the squash message is sent only when the title or a commit holds a marker", () => {
    assert.equal(squashMessage("Add orders", 57, ["Add order scenarios", "Make it pass"]), null);
    assert.deepEqual(squashMessage("Add orders", 57, ["Add order scenarios", "Make it pass [skip ci]"]),
      { commitTitle: "Add orders (#57)", commitMessage: "* Add order scenarios\n\n* Make it pass skip ci" });
    assert.deepEqual(squashMessage("Say what [skip ci] does", 57, ["Add order scenarios", "Make it pass"]),
      { commitTitle: "Say what skip ci does (#57)", commitMessage: "* Add order scenarios\n\n* Make it pass" });
  });

  test("a PR with one commit gets that commit's subject and number as the title, and the rest as the body", () => {
    assert.deepEqual(squashMessage("Add orders", 57, ["Make it pass [skip ci]\n\nThe body.\n\nRefs #482\n"]),
      { commitTitle: "Make it pass skip ci (#57)", commitMessage: "The body.\n\nRefs #482" });
    assert.deepEqual(squashMessage("A PR title [skip ci]", 7, ["Only commit"]), { commitTitle: "Only commit (#7)", commitMessage: "" });
  });

  test("a marker in more than one pair of brackets leaves no marker", () => {
    for (const m of ["Quote the wiki link [[skip ci]]", "Say [[[NO CI]]]", "Say [ [skip ci] ]", "Both [[skip ci]] and [[ci skip]]"]) {
      const out = dropSkipMarkers(m);
      assert.ok(!holdsSkipMarker(out), `still holds a marker: ${out}`);
    }
    assert.equal(dropSkipMarkers("Quote the wiki link [[skip ci]]"), "Quote the wiki link skip ci");
  });

  test("a bare mention in the title or a commit is sent without its @, and a backticked one or an email address isn't a mention (#1610)", () => {
    assert.deepEqual(squashMessage("Orders tagged @local stay off CI", 57, ["Add order scenarios", "Cover @smoke\n\nCo-Authored-By: Pat <pat@example.com>"]),
      { commitTitle: "Orders tagged local stay off CI (#57)", commitMessage: "* Add order scenarios\n\n* Cover smoke\n\nCo-Authored-By: Pat <pat@example.com>\n\n---------\n\nCo-authored-by: Pat <pat@example.com>" });
    assert.deepEqual(squashMessage("Add orders", 57, ["Orders tagged @local stay off CI\n\nThe body."]),
      { commitTitle: "Orders tagged local stay off CI (#57)", commitMessage: "The body." });
    assert.equal(squashMessage("Run `@local` orders apart", 57, ["Mail orders@example.com", "Cover ``@ac-1``"]), null);
  });

  test("a title or commit with a marker and a mention loses both, even when taking one out would make the other (#1610)", () => {
    for (const [title, sent] of [
      ["Say what [skip ci] does for @local orders", "Say what skip ci does for local orders"],
      ["Quote [@skip ci]", "Quote skip ci"],
      ["Quote @[skip ci]", "Quote skip ci"],
    ] as const) {
      assert.equal(squashMessage(title, 57, ["Add a", "Add b"])?.commitTitle, `${sent} (#57)`);
      assert.equal(squashMessage("Add orders", 57, [title])?.commitTitle, `${sent} (#57)`);
    }
  });

  test("the message ends with GitHub's credits: each commit author but the PR's, then each co-author, once an address (#1610)", () => {
    const sent = squashOf("Orders tagged @local", 57, [
      by("octo", "Add orders\n\nCo-authored-by: Pat <pat@example.com>"),
      by(null, "Cover orders\n\nCo-Authored-By: Patricia <PAT@example.com>\nCo-Authored-By: Octo <octo@example.com>"),
      by("lee", "Fix a typo"),
    ], "Octo");
    assert.ok(sent!.commitMessage.endsWith("* Fix a typo\n\n---------\n\nCo-authored-by: Kim <Kim@example.com>\nCo-authored-by: lee <lee@example.com>\nCo-authored-by: Pat <pat@example.com>"), sent!.commitMessage);
    assert.deepEqual(trailers(sent), ["Co-authored-by: Kim <Kim@example.com>", "Co-authored-by: lee <lee@example.com>", "Co-authored-by: Pat <pat@example.com>"]);
  });

  test("a PR's only commit keeps its co-authors, and its author is credited when the PR is someone else's (#1610)", () => {
    const message = "Cover @local\n\nThe body.\n\nCo-Authored-By: Pat <pat@example.com>";
    assert.equal(squashOf("t", 57, [by("octo", message)], "octo")!.commitMessage, "The body.\n\nCo-authored-by: Pat <pat@example.com>");
    assert.equal(squashOf("t", 57, [by("lee", message)], "octo")!.commitMessage,
      "The body.\n\nCo-authored-by: lee <lee@example.com>\nCo-authored-by: Pat <pat@example.com>");
    assert.equal(squashOf("t", 57, [by("lee", "Cover @local\n\nThe body.")], "octo")!.commitMessage, "The body.\n\nCo-authored-by: lee <lee@example.com>");
    assert.equal(squashOf("t", 57, [by("lee", "Cover @local")], "octo")!.commitMessage, "Co-authored-by: lee <lee@example.com>");
  });

  test("a PR's only commit names each co-author once, at the end, wherever its message names them (#1610)", () => {
    const only = (body: string) => squashOf("t", 57, [by("octo", `Cover @local\n\n${body}`)], "octo");
    const pat = "Co-authored-by: Pat <pat@example.com>";
    const session = "Claude-Session: https://claude.ai/code/session_1";
    assert.equal(only(`Body.\n\n${pat}\n${session}`)!.commitMessage, `Body.\n\n${session}\n\n${pat}`);
    assert.equal(only(`Body.\n\n${pat}\n\n${session}\n${pat}`)!.commitMessage, `Body.\n\n${session}\n\n${pat}`);
    assert.deepEqual(trailers(only(`Body.\n\n${pat}\n${session}`)), [pat]);
    // The PR author's own address, which GitHub's credits leave out, is kept.
    const own = "Co-authored-by: Octo <octo@example.com>";
    assert.equal(only(`Body.\n\n${own}\n${pat}\n${session}`)!.commitMessage, `Body.\n\n${session}\n\n${pat}\n${own}`);
  });
});
