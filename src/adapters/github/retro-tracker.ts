// PBI 452: GitHub as the issue host a Retro files its retro PBIs, comments and `retro` label through, on the App's
// installation token.
import type { CloseReason } from "../types.ts";
import type { RepoLabel, RetroIssue, RetroTracker } from "../../control/retro-filing.ts";
import type { FlakyTracker } from "../../control/flaky-filing.ts";
import type { GitHubClient } from "./repo-host.ts";
import { safeRequest } from "./safe-posts.ts";

/** The most pages of 100 issues read when looking for the issues that might cover a problem. */
const MAX_PAGES = 10;

const parts = (repo: string) => {
  const [owner, name] = repo.split("/");
  if (!owner || !name) throw new Error(`"${repo}" isn't a repo as owner/name`);
  return { owner, repo: name };
};
const status = (e: unknown) => (e as { status?: number }).status;

type RestIssue = {
  number: number; title: string; body?: string | null; state: string; state_reason?: string | null; labels: (string | { name?: string })[]; pull_request?: unknown;
};

/** PBI 1028: the close reasons a closed issue can carry. Any other, or none, reads as no recorded reason. */
const CLOSE_REASONS: readonly CloseReason[] = ["completed", "not_planned", "duplicate"];

/** The RetroTracker on `client`, the installation's Octokit. */
export function githubRetroTracker(raw: () => Promise<Pick<GitHubClient, "request">>): RetroTracker {
  // #1560: each text it posts is made safe on the way, so a tag in one mentions no one.
  const client = async () => ({ request: safeRequest(await raw()) });
  /** The issues of `repo` that `query` picks, up to MAX_PAGES pages of them. */
  async function list(repo: string, query: { labels?: string; state: "open" | "all" }): Promise<RetroIssue[]> {
    const gh = await client();
    const out: RetroIssue[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const data = (await gh.request("GET /repos/{owner}/{repo}/issues", { ...parts(repo), ...query, per_page: 100, page })).data as RestIssue[];
      for (const i of data) {
        // The issues API lists pull requests too, and an issue that covers a problem is never one.
        if (i.pull_request) continue;
        const open = i.state === "open";
        const closedAs = open ? undefined : CLOSE_REASONS.find((r) => r === i.state_reason);
        out.push({
          repo, number: i.number, title: i.title, body: i.body ?? "", open,
          labels: i.labels.map((l) => (typeof l === "string" ? l : l.name ?? "")).filter(Boolean),
          ...(closedAs ? { closedAs } : {}),
        });
      }
      if (data.length < 100) break;
    }
    return out;
  }
  return {
    issuesWithLabel: (repo, label) => list(repo, { labels: label, state: "all" }),
    // PBI 547: an open ordinary PBI can cover a problem too, so the Retro reads every open issue, whatever its labels.
    openIssues: (repo) => list(repo, { state: "open" }),
    async fileIssue(repo, { title, body, labels }) {
      const { data } = await (await client()).request("POST /repos/{owner}/{repo}/issues", { ...parts(repo), title, body, labels });
      return data.number as number;
    },
    async comment(repo, number, body) {
      await (await client()).request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...parts(repo), issue_number: number, body });
    },
    async label(repo, name) {
      try {
        const { data } = await (await client()).request("GET /repos/{owner}/{repo}/labels/{name}", { ...parts(repo), name });
        return { name: data.name, color: data.color, description: data.description ?? "" } satisfies RepoLabel;
      } catch (e) {
        if (status(e) === 404) return null;
        throw e;
      }
    },
    async createLabel(repo, label) {
      try {
        await (await client()).request("POST /repos/{owner}/{repo}/labels", { ...parts(repo), ...label });
      } catch (e) {
        // Made meanwhile by someone else: the repo has the label, which is all the factory needs.
        if (status(e) === 422) return;
        throw e;
      }
    },
    async blockedBy(repo, number) {
      const { data } = await (await client()).request("GET /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by", { ...parts(repo), issue_number: number, per_page: 100 });
      // A blocker can be in another repo, which its `repository_url` names, as "https://api.github.com/repos/<owner>/<name>".
      return (data as { number: number; repository_url?: string }[]).map((i) => ({
        repo: /\/repos\/([^/]+\/[^/]+)$/.exec(i.repository_url ?? "")?.[1] ?? repo, number: i.number,
      }));
    },
    async addBlockedBy(repo, number, blocker) {
      const gh = await client();
      // GitHub takes the blocker by its id, not its number.
      const { data } = await gh.request("GET /repos/{owner}/{repo}/issues/{issue_number}", { ...parts(repo), issue_number: blocker });
      await gh.request("POST /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by", { ...parts(repo), issue_number: number, issue_id: data.id });
    },
    async readFile(repo, path) {
      try {
        // With no ref, GitHub reads the default branch's head.
        const { data } = await (await client()).request("GET /repos/{owner}/{repo}/contents/{path}", { ...parts(repo), path });
        return data.type === "file" ? Buffer.from(data.content, "base64").toString("utf8") : null;
      } catch (e) {
        if (status(e) === 404) return null;
        throw e;
      }
    },
  };
}

/**
 * PBI 917: the unified diff of pull request `number` in `repo`, what it put on its base once merged, or null when GitHub
 * has no diff to give: the PR is gone, or its diff is too large for GitHub to render.
 */
export function githubPullDiff(client: () => Promise<Pick<GitHubClient, "request">>): (repo: string, number: number) => Promise<string | null> {
  return async (repo, number) => {
    try {
      const { data } = await (await client()).request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
        ...parts(repo), pull_number: number, mediaType: { format: "diff" },
      });
      return typeof data === "string" ? data : null;
    } catch (e) {
      if (status(e) === 404 || status(e) === 406 || status(e) === 422) return null;
      throw e;
    }
  };
}

/** The most pages of 100 comments read on one issue when looking for a flaky-test comment the factory made (#1065). */
const MAX_COMMENT_PAGES = 10;

/**
 * #1065: the FlakyTracker on `client`: the RetroTracker's issues, comments and labels, and each issue's comments read
 * back.
 */
export function githubFlakyTracker(client: () => Promise<Pick<GitHubClient, "request">>): FlakyTracker {
  const t = githubRetroTracker(client);
  return {
    issuesWithLabel: t.issuesWithLabel, fileIssue: t.fileIssue, comment: t.comment, label: t.label, createLabel: t.createLabel,
    async comments(repo, number) {
      const gh = await client();
      const out: string[] = [];
      for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
        const data = (await gh.request("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...parts(repo), issue_number: number, per_page: 100, page })).data as { body?: string | null }[];
        out.push(...data.map((c) => c.body ?? ""));
        if (data.length < 100) break;
      }
      return out;
    },
  };
}
