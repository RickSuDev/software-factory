// #447: the issues of one repo as a BacklogAdapter, for a repo in a Workspace. Issues are read over REST, by their label
// or by number, so they need to be on no board. Everything the factory writes to an issue goes the way githubBacklog
// writes it. The board calls go to the board of the Workspace that owns the item, where it has one.
import type { BacklogAdapter, FactoryItem } from "../types.ts";
import { acceptanceCriteria, githubBacklog, issueOrDeleted, type FieldMap, type GitHubBacklog, type RestIssue } from "./backlog.ts";
import type { AppLike, GitHubClient } from "./repo-host.ts";

export type RepoBacklogConfig = {
  app: AppLike;
  installationId: number;
  /** The repo, as the factory's `repo` row names it, which each item it gives carries. */
  repo: string;
  fieldMap: FieldMap;
  /**
   * The board an item's owning Workspace takes PBIs from, as it holds this repo's issues, or null when it takes them from
   * none, or none owns the item.
   */
  boardOf(externalId: string): Promise<GitHubBacklog | null>;
  /** The labels to file a new issue with, so that a Workspace takes it, and the board it has to be on, if any. */
  filing(): Promise<{ label: string; board: GitHubBacklog | null }>;
};

export type RepoBacklog = BacklogAdapter & {
  /** Every open issue, pull requests left out, that carries `label`. */
  labelled(label: string): Promise<FactoryItem[]>;
  /** Writes an accepted rewrite over the issue's body. */
  editBody(externalId: string, body: string): Promise<void>;
};

const PAGE = 100;

/** Whether `labels` holds `label`. GitHub matches label names without regard to case, so this does too. */
export const hasLabel = (labels: string[], label: string): boolean => labels.some((l) => l.toLowerCase() === label.toLowerCase());

export function repoBacklog(cfg: RepoBacklogConfig): RepoBacklog {
  const [owner, name] = cfg.repo.split("/") as [string, string];
  // The project number names no board: no call below that would read one reaches this adapter.
  const issues = githubBacklog({
    app: cfg.app, installationId: cfg.installationId, owner: { type: "org", login: owner }, projectToken: null, projectNumber: 0, fieldMap: cfg.fieldMap, repo: cfg.repo,
  });
  const gh = () => cfg.app.getInstallationOctokit(cfg.installationId) as Promise<GitHubClient>;

  const toItem = (i: RestIssue): FactoryItem => ({
    sourceId: cfg.repo, externalId: String(i.number), title: i.title, body: i.body ?? "",
    acceptanceCriteria: acceptanceCriteria(i.body ?? "", cfg.fieldMap.acceptanceCriteriaHeading),
    labels: (i.labels ?? []).map((l) => (typeof l === "string" ? l : l.name ?? "")), status: "", rank: i.number, repo: cfg.repo, fields: {}, priorityUnread: true,
    closed: i.state !== "open", updatedAt: i.updated_at ?? "", ...(i.created_at ? { createdAt: i.created_at } : {}),
  });

  return {
    ...issues,
    capabilities: { webhooks: true },

    async labelled(label) {
      const out = new Map<string, FactoryItem>();
      for (let page = 1; ; page++) {
        // The `labels` filter splits at a comma, so a label that holds one is looked for in every open issue instead.
        const list = (await (await gh()).request("GET /repos/{owner}/{repo}/issues", {
          owner, repo: name, state: "open", sort: "created", direction: "asc", per_page: PAGE, page, ...(label.includes(",") ? {} : { labels: label }),
        })).data as RestIssue[];
        for (const i of list) {
          const item = toItem(i);
          if (!i.pull_request && hasLabel(item.labels, label)) out.set(item.externalId, item);
        }
        if (list.length < PAGE) return [...out.values()];
      }
    },

    async editBody(externalId, body) {
      await issues.splitBoard.editBody!(externalId, body);
    },

    async listEligible() {
      throw new Error(`which issues of ${cfg.repo} are taken depends on its Workspaces, so its backlog lists none by itself`);
    },

    async getItem(externalId) {
      const found = await issueOrDeleted(await gh(), { owner, repo: name, issue_number: Number(externalId) });
      return found && !found.pull_request ? toItem(found) : null;
    },

    readIssue: (externalId, _repo, opts) => issues.readIssue!(externalId, cfg.repo, opts),

    async setStatus(externalId, status) {
      const board = await cfg.boardOf(externalId);
      if (!board) return;
      try {
        await board.setStatus(externalId, status);
      } catch (e) {
        // A Workspace's board is the owner's own: its columns may have other names, and the item may have been taken off
        // it. No retry would help, and a failed one would hold up the item's later board writes.
        const why = (e as Error)?.message ?? "";
        if (!/^project \d+ has no .* option "|^no issue #\d+ on project/.test(why)) throw e;
        console.error(`${cfg.repo}#${externalId}'s status on its Workspace's board stays as it is: ${why}`);
      }
    },

    // The interface asks for the options without naming an item, and only an item's own Workspace has a board, so the
    // page offers none and the priority is set on the board itself, where the poll reads it.
    async priorityOptions() {
      return [];
    },

    async setPriority(externalId, priority, signal) {
      const board = await cfg.boardOf(externalId);
      if (!board) throw new Error("the item's Workspace takes its PBIs from no board, so there's no priority to set");
      await board.setPriority(externalId, priority, signal, cfg.repo);
    },

    async fileItem({ title, body, labels, repo }, dedupeKey) {
      const target = repo ?? cfg.repo;
      const marker = `<!-- factory:${dedupeKey} -->`;
      const { label, board } = await cfg.filing();
      const filed = (await issues.splitBoard.findIssues(target, marker))[0]
        ?? await issues.splitBoard.createIssue(target, title, `${marker}\n${body}`, [...new Set([...labels, label])]);
      const status = cfg.fieldMap.statusFor.Eligible;
      if (board && status) await board.splitBoard.addRepoIssue!(target, Number(filed.externalId), status);
      return filed.externalId;
    },
  };
}
