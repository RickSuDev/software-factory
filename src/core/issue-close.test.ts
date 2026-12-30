// #879: the detail a withdrawal records about how its item's issue closed.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { withdrawalDetail } from "./issue-close.ts";

const closedAt = "2026-12-20T10:15:00Z";

describe("withdrawalDetail", () => {
  test("names the person who closed the issue and the comment they closed it with, whatever the login's case", () => {
    const comments = [
      { login: "maria", body: "Too big?", postedAt: "2026-12-20T10:14:30Z" },
      { login: "Maria", body: "Not needed any more.", postedAt: "2026-12-20T10:14:59Z" },
      { login: "devon", body: "OK", postedAt: closedAt },
      { login: "maria", body: "Thanks all", postedAt: "2026-12-20T10:16:00Z" },
    ];
    assert.deepEqual(withdrawalDetail({ closedBy: "maria", closedAt, comments }), { closedBy: "maria", closeComment: "Not needed any more." });
  });

  test("takes the later listed of two comments posted in the same second", () => {
    const comments = ["First", "Second"].map((body) => ({ login: "maria", body, postedAt: closedAt }));
    assert.equal(withdrawalDetail({ closedBy: "maria", closedAt, comments }).closeComment, "Second");
  });

  test("gives no comment when the person's last one was posted well before the close, or is blank", () => {
    const old = { login: "maria", body: "Looks good so far", postedAt: "2026-12-18T10:15:00Z" };
    assert.deepEqual(withdrawalDetail({ closedBy: "maria", closedAt, comments: [old] }), { closedBy: "maria" });
    assert.deepEqual(withdrawalDetail({ closedBy: "maria", closedAt, comments: [{ ...old, body: " ", postedAt: closedAt }] }), { closedBy: "maria" });
    assert.deepEqual(withdrawalDetail({ closedBy: "maria", closedAt }), { closedBy: "maria" });
  });

  test("makes the comment text Postgres takes, and removes its credentials", () => {
    const comment = (body: string) => withdrawalDetail({ closedBy: "maria", closedAt, comments: [{ login: "maria", body, postedAt: closedAt }] }).closeComment;
    assert.equal(comment("Not\0 needed \uD83D"), "Not\uFFFD needed \uFFFD");
    assert.equal(comment(`Leaked ghp_${"a1B2".repeat(9)} here`), "Leaked [removed] here");
  });

  test("gives nothing for an open issue, a deleted one or no read", () => {
    assert.deepEqual(withdrawalDetail({ comments: [{ login: "maria", body: "Hi", postedAt: closedAt }] }), {});
    assert.deepEqual(withdrawalDetail(null), {});
  });
});
