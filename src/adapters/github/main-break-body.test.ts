// #1185: the bug item a red main files, as GitHub's board hands it back to the poller, still counts as filed as is.
// The adapter puts its dedupe marker above the body, which the scheduler's stored copy doesn't hold.
import assert from "node:assert/strict";
import { test } from "node:test";
import { githubBacklog } from "./backlog.ts";
import { bugItem, filedAsIs } from "../../scheduler/main-break.ts";

test("the bug item GitHub's board hands the poller is still the body the scheduler kept (#1185)", async () => {
  let issue = "";
  const client = {
    async request(route: string, p: Record<string, any> = {}) {
      if (route === "GET /app") return { data: { id: 42, slug: "factory" } };
      if (route.startsWith("POST /repos/{owner}/{repo}/issues")) { issue = p.body; return { data: { id: 5, node_id: "N5", number: 5, title: p.title, html_url: "u5" } }; }
      if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}") return { data: { id: 5, node_id: "N5", number: 5, user: { type: "Bot", login: "factory[bot]" } } };
      return { data: [] };
    },
    async graphql(q: string) {
      if (q.includes("projectV2(number")) return { organization: { projectV2: { id: "P1", fields: { nodes: [{ id: "F1", name: "Status", options: [{ id: "O1", name: "Backlog" }] }] } } } };
      if (q.includes("addProjectV2ItemById")) return { addProjectV2ItemById: { item: { id: "I5" } } };
      if (q.includes("updateProjectV2ItemFieldValue")) return {};
      return { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "I5", updatedAt: "2026-12-25T00:00:00Z", fieldValues: { nodes: [] },
        content: { number: 5, title: "main is red", body: issue, state: "OPEN", updatedAt: "2026-12-25T00:00:00Z", repository: { nameWithOwner: "o/r" }, labels: { nodes: [{ name: "factory" }] } } }] } } };
    },
  };
  const board = githubBacklog({ app: { octokit: client, getInstallationOctokit: async () => client }, installationId: 1, owner: { type: "org", login: "acme" }, projectToken: null, projectNumber: 1,
    fieldMap: { acceptanceCriteriaHeading: "Acceptance criteria", statusField: "Status", optInLabel: "factory", sprintField: null, readinessFields: [], statusFor: { Eligible: "Backlog", NotReady: null } as never } } as never);
  const { title, body } = bugItem({ sha: "m3rg001", branch: "main", prNumber: 57, prUrl: null, itemExternalId: "482", checks: [{ name: "test", url: "u", tests: ["parses the config"] }] });
  const id = await board.fileItem({ title, body, labels: [], repo: "o/r" }, "main-break:m3rg001");
  const onBoard = await board.getItem(id);
  assert.ok(issue.startsWith("<!-- factory:main-break:m3rg001 -->\n"), "the adapter files the marker above the body");
  assert.equal(filedAsIs(body, onBoard!.body), true);
  assert.equal(filedAsIs(body, `${onBoard!.body}\n\nAlso check the config loader.`), false);
});
