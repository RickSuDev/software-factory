import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { describeCheck, isFactoryRepo, liveEvidenceSection, parseLiveEvidence } from "./live-evidence.ts";

const body = (section: string) => `## Problem\n\nIt asked.\n\n## Live evidence\n\n${section}\n\n## Review focus\n\nThe \`x\` file.`;

describe("liveEvidenceSection", () => {
  test("null when the body has no Live evidence heading", () => {
    assert.equal(liveEvidenceSection("## Problem\n\nIt asked."), null);
  });

  test("the text under the heading, up to the next heading of its level", () => {
    assert.equal(liveEvidenceSection(body("The worker prints `a`.\n\n### Detail\n\nmore")), "The worker prints `a`.\n\n### Detail\n\nmore");
  });
});

describe("parseLiveEvidence", () => {
  test("a log line is the first text in backticks", () => {
    assert.deepEqual(parseLiveEvidence(body("The worker prints the log line `outbox drained 0 rows`.")), { kind: "log", line: "outbox drained 0 rows" });
  });

  test("a route is `GET /route`, then what its answer holds", () => {
    assert.deepEqual(parseLiveEvidence(body("`GET /api/floor` answers with a body that holds `liveEvidence`.")),
      { kind: "route", route: "/api/floor", holds: "liveEvidence" });
  });

  test("a section naming nothing in backticks names no evidence", () => {
    assert.equal(parseLiveEvidence(body("None: this change shows nothing at run time.")), null);
  });

  test("a route with nothing said of its answer names no evidence", () => {
    assert.equal(parseLiveEvidence(body("`GET /api/floor` answers.")), null);
  });

  test("text in backticks outside the section doesn't count", () => {
    assert.equal(parseLiveEvidence(body("None.")), null);
  });

  test("no section names no evidence", () => {
    assert.equal(parseLiveEvidence("## Problem\n\nThe `x` file."), null);
  });
});

describe("describeCheck", () => {
  test("names the line or the route and what its answer holds", () => {
    assert.match(describeCheck({ kind: "log", line: "a b" }), /worker log line `a b`/);
    assert.match(describeCheck({ kind: "route", route: "/r", holds: "h" }), /`GET \/r`.*`h`/);
  });
});

describe("isFactoryRepo", () => {
  test("only the repo the running factory runs, in any case, and none when it isn't known", () => {
    assert.equal(isFactoryRepo({ repo: "Acme/Factory" }, "acme/factory"), true);
    assert.equal(isFactoryRepo({ repo: "acme/factory" }, "acme/widgets"), false);
    assert.equal(isFactoryRepo({ repo: null }, "acme/factory"), false);
    assert.equal(isFactoryRepo(undefined, "acme/factory"), false);
  });
});
