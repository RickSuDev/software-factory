import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dropSkipMarkers, holdsSkipMarker, squashMessage } from "./skip-ci.ts";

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
});
