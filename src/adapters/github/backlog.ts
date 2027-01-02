// A GitHub Projects (v2) board as a BacklogAdapter. Board reads and writes use the project token on a user-owned
// board and the App on an org one. Issue comments, labels and closing always go through the App.
import { boardOctokit, type GitHubRateLimits } from "./rate-limit.ts";
import { CLOSE_COMMENT_MS, type IssueClose } from "../../core/issue-close.ts";
import type { ItemState } from "../../core/states.ts";
import { CLAIM_MARKER } from "../contract.ts";
import type { ChildIssue, FileSplitDeps, SplitBoard } from "../../gate/file-split.ts";
import type { BacklogAdapter, CloseReason, FactoryItem, FactoryWebhookEvent, PersonComment, IssueStanding, LabelChange } from "../types.ts";
import type { AppLike, GitHubClient } from "./repo-host.ts";
import { type PostClient, safePosts } from "./safe-posts.ts";

export type FieldMap = {
  acceptanceCriteriaHeading: string;
  statusField: string;
  statusFor: Record<ItemState, string | null>;
  optInLabel: string;
  sprintField: string | null;
  readinessFields: string[];
};

export type GitHubBacklogConfig = {
  app: AppLike;
  installationId: number;
  owner: { type: "user" | "org"; login: string };
  projectToken: string | null;
  projectNumber: number;
  fieldMap: FieldMap;
  /**
   * #826: the rate-limit tracker the owner's board token's requests are paced by, under boardKey(owner login), since the
   * token's budget is the owner's own. Unset, they go unpaced.
   */
  rateLimits?: GitHubRateLimits;
};

type Field = { id: string; name: string; options?: { id: string; name: string }[] };
type Project = { id: string; fields: Field[] };
type RawItem = {
  id: string; updatedAt: string;
  fieldValues: { nodes: { text?: string; number?: number; name?: string; field?: { name: string } }[] };
  content: { number?: number; title?: string; body?: string; state?: string; createdAt?: string; updatedAt?: string; repository?: { nameWithOwner: string }; labels?: { nodes: { name: string }[] } } | null;
};
type Located = { item: FactoryItem; itemId: string };
/** What a write needs of an item on the board: its project item and its issue's repo. */
type Placed = { itemId: string; repo: string };

/** The board field the claims are ordered by (PBI 320), and the owner sets from an item's page (#755). */
const PRIORITY = "Priority";

const PROJECT = (scope: "user" | "organization") => `query($login: String!, $number: Int!) {
  ${scope}(login: $login) { projectV2(number: $number) { id fields(first: 50) { nodes {
    ... on ProjectV2FieldCommon { id name }
    ... on ProjectV2SingleSelectField { id name options { id name } } } } } } }`;

const ITEMS = `query($id: ID!, $after: String) { node(id: $id) { ... on ProjectV2 { items(first: 100, after: $after) {
  pageInfo { hasNextPage endCursor }
  nodes { id updatedAt
    fieldValues(first: 30) { nodes {
      ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { name } } }
      ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { name } } }
      ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } } } }
    content { ... on Issue { number title body state createdAt updatedAt repository { nameWithOwner } labels(first: 50) { nodes { name } } } } } } } } }`;

// #755: the board's own search, asked for "#N", so a write finds one issue's item in one request on a board of any size. An
// issue's projectItems come back empty for an issue that is on the factory's board, so they can't answer it. The variable
// is `q` because Octokit refuses one named `query`.
const FIND_ITEM = `query($id: ID!, $q: String) { node(id: $id) { ... on ProjectV2 { items(first: 20, query: $q) {
  nodes { id content { ... on Issue { number repository { nameWithOwner } } } } } } } }`;

const SET_OPTION = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } } }`;

// PBI 264: who has edited an issue's body. Each node names an editor, the App's own bot included; a deleted
// account's is null. An issue nobody has edited has none.
const BODY_EDITS = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) {
  userContentEdits(first: 100) { nodes { editor { __typename login } } } } } }`;
// #371: who last edited each comment, since REST doesn't say. One nobody edited has no lastEditedAt.
const COMMENT_EDITORS = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on IssueComment { id lastEditedAt editor { login } } } }`;
const ADD_TO_PROJECT = `mutation($project: ID!, $content: ID!) {
  addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } } }`;

/** The list items under the `heading` heading of an issue body, up to the next heading. */
export function acceptanceCriteria(body: string, heading: string): string[] {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, "").trim().toLowerCase() === heading.toLowerCase());
  if (start === -1) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break;
    const m = line.match(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.+)$/);
    if (m) out.push(m[1].trim());
  }
  return out;
}

/** Whether GitHub's user object is a bot's, an App's own included. */
const bot = (u: any): boolean => u?.type === "Bot" || str(u?.login).endsWith("[bot]");
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/**
 * Maps a GitHub webhook to a factory event. Comments and reviews by bot users, the App's own included, map to
 * `ignored`, so the factory never reacts to its own posts. Anything unknown or malformed is `ignored`; it never throws.
 */
export function parseGitHubWebhook(headers: Record<string, string>, body: unknown): FactoryWebhookEvent {
  try {
    const b = body as any;
    const event = headers["x-github-event"];
    if (!b || typeof b !== "object") return { kind: "ignored" };
    const repo = str(b.repository?.full_name);
    if (event === "issues" && b.issue?.number) return { kind: "item_changed", externalId: str(b.issue.number) };
    if (event === "issue_comment" && b.action === "created" && b.issue?.number && b.comment && repo) {
      if (bot(b.comment.user)) return { kind: "ignored" };
      return { kind: "comment", externalId: str(b.issue.number), repo, login: str(b.comment.user?.login), body: str(b.comment.body), commentId: str(b.comment.id),
        ...(b.comment.created_at ? { postedAt: str(b.comment.created_at) } : {}) };
    }
    if (event === "pull_request" && b.action === "closed" && b.pull_request?.number && repo) {
      // `by` lets the webhook tell the factory's own close, which already moved the item, from anyone else's,
      // another App's included (repo.trusted_bot names the factory's).
      return b.pull_request.merged
        ? { kind: "pr_merged", prNumber: b.pull_request.number, repo, mergeSha: str(b.pull_request.merge_commit_sha) }
        : { kind: "pr_closed", prNumber: b.pull_request.number, repo, by: str(b.sender?.login) };
    }
    if (event === "pull_request_review" && b.action === "submitted" && b.review && b.pull_request?.number && repo) {
      if (bot(b.review.user)) return { kind: "ignored" };
      const state = str(b.review.state).toLowerCase();
      if (state !== "approved" && state !== "changes_requested" && state !== "commented") return { kind: "ignored" };
      return { kind: "review", prNumber: b.pull_request.number, repo, state, submittedAt: str(b.review.submitted_at), author: str(b.review.user?.login), body: str(b.review.body) };
    }
    if (event === "check_suite" && b.action === "completed" && b.check_suite?.head_sha && repo) {
      return { kind: "checks_completed", sha: str(b.check_suite.head_sha), repo };
    }
    // ponytail: a dependency change re-reads the blocked issue; the payload field is read defensively.
    if (event === "issue_dependencies" && (b.blocked_issue?.number ?? b.issue?.number)) {
      return { kind: "item_changed", externalId: str(b.blocked_issue?.number ?? b.issue?.number) };
    }
    // projects_v2_item names an item node, not an issue number, so the next poll picks the change up instead.
    return { kind: "ignored" };
  } catch {
    return { kind: "ignored" };
  }
}

/** A GitHub backlog, with the board and repo writes that filing a split needs (PBI 144). */
export type GitHubBacklog = BacklogAdapter & { splitBoard: SplitBoard };

/**
 * What filing a split needs from a board's field map. A child goes in the status the board shows Eligible items in,
 * or NotReady ones. A field map with neither leaves the board alone, so its splits are only proposed.
 */
export function splitFiling(board: SplitBoard, fieldMap: FieldMap): FileSplitDeps | undefined {
  const backlogStatus = fieldMap.statusFor?.Eligible ?? fieldMap.statusFor?.NotReady ?? null;
  if (!backlogStatus) return undefined;
  return { board, optInLabel: fieldMap.optInLabel, backlogStatus, criteriaHeading: fieldMap.acceptanceCriteriaHeading };
}

const CLOSE_REASONS: readonly CloseReason[] = ["completed", "not_planned", "duplicate"];

/** What readIssue answers for an issue that was deleted: closed, with no labels and no close reason (PBI 579). */
const deleted = (): IssueStanding => ({ closed: true, labels: [], deleted: true });

type RestIssue = { id: number; node_id: string; number: number; title: string; body?: string | null; html_url: string; user?: { type?: string; login?: string }; pull_request?: unknown; repository_url?: string;
  state?: string; state_reason?: string | null; closed_by?: { login?: string } | null; closed_at?: string | null; labels?: (string | { name?: string })[] };

/** Reads the issue over REST, or answers null for one that was deleted. Any other failed read throws. */
async function issueOrDeleted(gh: GitHubClient, at: { owner: string; repo: string; issue_number: number }): Promise<RestIssue | null> {
  try {
    return (await gh.request("GET /repos/{owner}/{repo}/issues/{issue_number}", at)).data as RestIssue;
  } catch (e) {
    // A deleted issue counts as closed (#579). GitHub answers 410 Gone for one, or sometimes 404. It also answers
    // 404 for an issue in a repo the App can't see, and 410 for every issue in a repo with Issues turned off, so
    // either means deleted only when the repo itself reads and has Issues turned on.
    const status = (e as { status?: number })?.status;
    if (status !== 404 && status !== 410) throw e;
    let hasIssues: unknown;
    try {
      hasIssues = ((await gh.request("GET /repos/{owner}/{repo}", { owner: at.owner, repo: at.repo })).data as { has_issues?: boolean }).has_issues;
    } catch {
      throw e;
    }
    if (hasIssues !== true) throw e;
    return null;
  }
}

/**
 * #1548: whether a label write failed with `e` because its issue was deleted. No later write to it can succeed, so the
 * caller counts it as done. A read that fails says nothing, so the write's own error stands and is tried again.
 */
async function refusedAsDeleted(gh: GitHubClient, at: { owner: string; repo: string; issue_number: number }, e: unknown): Promise<boolean> {
  const status = (e as { status?: number })?.status;
  if (status !== 404 && status !== 410) return false;
  return issueOrDeleted(gh, at).then((found) => found === null, () => false);
}

/**
 * #879: who closed the issue and when, from its own read, and with `withComments` the comments posted around the close,
 * one more request. Those are all withdrawalDetail reads. `since` skips the older ones, so one page holds them on an issue of any length. Comments that can't be read are left
 * out and logged: how the issue stands matters more than the comment it closed with.
 */
async function closeOf(gh: GitHubClient, at: { owner: string; repo: string; issue_number: number }, found: RestIssue, withComments: boolean): Promise<IssueClose> {
  const closedBy = found.closed_by?.login;
  const closedAt = found.closed_at;
  if (!closedBy || !closedAt) return {};
  if (!withComments) return { closedBy, closedAt };
  try {
    const since = new Date(Date.parse(closedAt) - CLOSE_COMMENT_MS).toISOString();
    const list = (await gh.request("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...at, since, per_page: 100 })).data as
      { body?: string; created_at: string; user?: { login?: string } | null }[];
    return { closedBy, closedAt, comments: list.map((c) => ({ login: c.user?.login ?? "", body: c.body ?? "", postedAt: c.created_at })) };
  } catch (e) {
    console.error(`reading the comments issue ${at.issue_number} in ${at.owner}/${at.repo} closed with failed:`, e);
    return { closedBy, closedAt };
  }
}

type RestComment = { id: number; node_id: string; body?: string | null; created_at: string; updated_at: string; user?: { login?: string; type?: string } | null };

/**
 * #371: the node ids of the comments someone other than their author edited last. Anyone who can write to the repo can
 * edit another person's comment, so such a text must not count as its author's decision. Only comments changed since they
 * were posted are looked up, so most reads cost no extra request.
 */
async function editedByOthers(gh: Pick<PostClient, "graphql">, comments: RestComment[]): Promise<Set<string>> {
  const changed = comments.filter((c) => c.updated_at !== c.created_at);
  if (changed.length === 0) return new Set();
  const author = new Map(changed.map((c) => [c.node_id, c.user!.login!.toLowerCase()]));
  const { nodes } = await gh.graphql<{ nodes: ({ id: string; lastEditedAt: string | null; editor: { login: string } | null } | null)[] }>(COMMENT_EDITORS, { ids: [...author.keys()] });
  return new Set(nodes.flatMap((n) => (n?.lastEditedAt && n.editor?.login.toLowerCase() !== author.get(n.id) ? [n.id] : [])));
}

export function githubBacklog(cfg: GitHubBacklogConfig): GitHubBacklog {
  if (cfg.owner.type === "user" && !cfg.projectToken) {
    throw new Error("githubBacklog: a user-owned project needs the github-project-token secret, and projectToken is null");
  }
  // #1560: both clients make each text they post safe, so a tag in one mentions no one.
  let installation: Promise<PostClient> | undefined;
  const app = () => (installation ??= (cfg.app.getInstallationOctokit(cfg.installationId) as Promise<GitHubClient>).then(safePosts));
  const BoardKit = boardOctokit(cfg.owner.login, cfg.rateLimits);
  const userBoard = cfg.projectToken ? safePosts(new BoardKit({ auth: cfg.projectToken }) as unknown as GitHubClient) : null;
  const board = async () => (cfg.owner.type === "user" && userBoard ? userBoard : app());

  let project: Promise<Project> | undefined;
  const resolve = (): Promise<Project> =>
    (project ??= (async () => {
      const scope = cfg.owner.type === "user" ? "user" : "organization";
      const res = await (await board()).graphql<any>(PROJECT(scope), { login: cfg.owner.login, number: cfg.projectNumber });
      const p = res[scope].projectV2;
      return { id: p.id, fields: p.fields.nodes.filter((f: Field) => f.id) };
    })().catch((e) => {
      // A failed lookup isn't cached, so one rate limit or token blip doesn't break the adapter until a restart.
      project = undefined;
      throw e;
    }));

  const toItem = (raw: RawItem, rank: number, projectId: string): FactoryItem | null => {
    const c = raw.content;
    if (!c?.number || !c.repository) return null;
    const values = new Map(raw.fieldValues.nodes.filter((v) => v.field?.name).map((v) => [v.field!.name, str(v.text ?? v.number ?? v.name)]));
    return {
      sourceId: projectId, externalId: String(c.number), title: c.title ?? "", body: c.body ?? "",
      acceptanceCriteria: acceptanceCriteria(c.body ?? "", cfg.fieldMap.acceptanceCriteriaHeading),
      labels: (c.labels?.nodes ?? []).map((l) => l.name), status: values.get(cfg.fieldMap.statusField) ?? "", rank,
      repo: c.repository.nameWithOwner,
      // The Priority field orders the claims (PBI 320), so it comes through beside the readiness fields. It's judged only
      // when the repo lists it as a readiness field too.
      fields: Object.fromEntries([...new Set([...cfg.fieldMap.readinessFields, PRIORITY])].filter((f) => values.has(f)).map((f) => [f, values.get(f)!])),
      ...(cfg.fieldMap.readinessFields.includes(PRIORITY) ? {} : { orderOnly: [PRIORITY] }),
      closed: c.state !== "OPEN", updatedAt: [raw.updatedAt, c.updatedAt ?? ""].sort().at(-1)!,
      ...(c.createdAt ? { createdAt: c.createdAt } : {}),
    };
  };

  // Each read pages through the whole board, 100 items a page. A poll reads it once (PBI 470): listEligible hands the
  // poller every item it found, and the writes after it find an item's repo and project item in what the last read
  // saw, so none of them reads the board again. An item that read didn't see is looked for in a fresh read.
  // externalId is the issue number, so a board mixing repos with clashing numbers resolves to the first one, and the
  // poller resolves its board the same way. What a read saw is kept until the next read, a write made between polls
  // included, so writeItem retries a refused project item with a fresh read.
  let seen = new Map<string, Placed>();
  const boardName = `the board ${cfg.owner.login} project ${cfg.projectNumber}`;
  const scan = async (): Promise<Located[]> => {
    const p = await resolve();
    const gh = await board();
    const out: Located[] = [];
    let after: string | null = null;
    do {
      const res: any = await gh.graphql(ITEMS, { id: p.id, after });
      const page = res?.node?.items;
      if (!page) throw new Error(`reading ${boardName} failed: GitHub's answer had no project`);
      for (const raw of page.nodes as RawItem[]) {
        const item = toItem(raw, out.length + 1, p.id);
        if (item) out.push({ item, itemId: raw.id });
      }
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after);
    const fresh = new Map<string, Placed>();
    for (const l of out) if (!fresh.has(l.item.externalId)) fresh.set(l.item.externalId, { itemId: l.itemId, repo: l.item.repo as string });
    seen = fresh;
    return out;
  };
  const locate = async (externalId: string): Promise<Placed> => {
    if (!seen.has(externalId)) await scan();
    const found = seen.get(externalId);
    if (!found) throw new Error(`no issue #${externalId} on project ${cfg.projectNumber}`);
    return found;
  };
  const issue = async (externalId: string) => {
    const [owner, repo] = (await locate(externalId)).repo.split("/");
    return { owner, repo, issue_number: Number(externalId) };
  };

  // Given the issue's repo, a call goes straight to the issue without finding it on the board, which an item taken off
  // the board needs (PBI 583).
  const issueIn = async (externalId: string, repo?: string | null) => {
    const [owner, name] = repo ? repo.split("/") : [];
    return owner && name ? { owner, repo: name, issue_number: Number(externalId) } : await issue(externalId);
  };

  const setItemOption = async (itemId: string, fieldName: string, name: string, signal?: AbortSignal) => {
    const p = await resolve();
    const field = p.fields.find((f) => f.name === fieldName);
    const option = field?.options?.find((o) => o.name.trim() === name.trim());
    if (!field || !option) throw new Error(`project ${cfg.projectNumber} has no ${fieldName} option "${name}"`);
    const gh = await board();
    signal?.throwIfAborted();
    // Octokit takes `request` as its own option, not as a variable of the mutation.
    await gh.graphql(SET_OPTION, { project: p.id, item: itemId, field: field.id, option: option.id, ...(signal ? { request: { signal } } : {}) });
  };
  const setItemStatus = (itemId: string, status: string) => setItemOption(itemId, cfg.fieldMap.statusField, status);

  // #755: searches the board for the one issue's project item and remembers it. The search also matches other issues' text,
  // so only the item of that number in `repo` counts. It finds none when the issue isn't on the board or isn't in `repo`,
  // as after a transfer, and the caller then reads the whole board. So it does when the search still has `refused`, the
  // item GitHub just refused a write for.
  const findOnBoard = async (externalId: string, repo: string, refused?: string, signal?: AbortSignal): Promise<void> => {
    const p = await resolve();
    const gh = await board();
    signal?.throwIfAborted();
    try {
      const res: any = await gh.graphql(FIND_ITEM, { id: p.id, q: `#${externalId}`, ...(signal ? { request: { signal } } : {}) });
      const nodes = res?.node?.items?.nodes as (Pick<RawItem, "id" | "content"> | null)[] | undefined;
      if (!nodes) throw new Error("GitHub's answer had no project");
      const found = nodes.find((n) => String(n?.content?.number) === externalId && n?.content?.repository?.nameWithOwner === repo);
      if (found && found.id !== refused) seen.set(externalId, { itemId: found.id, repo });
      else console.error(`searching ${boardName} found no ${found ? "new " : ""}item for ${repo}#${externalId}, so the whole board is read for it`);
    } catch (e) {
      signal?.throwIfAborted();
      console.error(`searching ${boardName} for ${repo}#${externalId} failed, so the whole board is read for it:`, e);
    }
    // A search that answers after the change was given up mustn't lead to a read of the board.
    signal?.throwIfAborted();
  };

  // The last read's project item goes stale when the issue is taken off the board and put back, which gives it a
  // new one, so a write refused for a remembered one tries again with a fresh read, unless `signal` has given it up.
  // Given the issue's repo, the board is searched for the item first, and the whole board is read only when that finds none.
  const writeItem = async (externalId: string, write: (itemId: string) => Promise<void>, signal?: AbortSignal, repo?: string | null) => {
    const remembered = seen.get(externalId);
    if (remembered) {
      try {
        return await write(remembered.itemId);
      } catch {
        signal?.throwIfAborted();
        seen.delete(externalId);
      }
    }
    if (repo) await findOnBoard(externalId, repo, remembered?.itemId, signal);
    await write((await locate(externalId)).itemId);
  };

  // A child the factory just filed isn't on the board yet, so filing remembers each issue's repo as it learns it.
  const repoOf = new Map<string, string>();
  const ref = async (externalId: string) => {
    const known = repoOf.get(externalId);
    if (!known) return issue(externalId);
    const [owner, repo] = known.split("/");
    return { owner, repo, issue_number: Number(externalId) };
  };
  const child = (repo: string, i: RestIssue): ChildIssue => {
    repoOf.set(String(i.number), repo);
    return { externalId: String(i.number), title: i.title, url: i.html_url };
  };
  // The App's own bot login, read once with the App's JWT. Filing trusts only the issues this App opened.
  let appLogin: Promise<string> | undefined;
  const ownLogin = () => (appLogin ??= cfg.app.octokit.request("GET /app").then(({ data }) => {
    const slug = (data as { slug?: string } | null)?.slug;
    if (!slug) throw new Error("GET /app returned no slug, so the factory can't tell its own issues apart");
    return `${slug}[bot]`;
  }).catch((e) => { appLogin = undefined; throw e; }));
  const rest = async (externalId: string) => (await (await app()).request("GET /repos/{owner}/{repo}/issues/{issue_number}", await ref(externalId))).data as RestIssue;
  const repoFromApi = (url: string | undefined, fallback: string) => url?.match(/\/repos\/([^/]+\/[^/]+)$/)?.[1] ?? fallback;

  const splitBoard: SplitBoard = {
    async subIssues(parentId) {
      const p = await ref(parentId);
      const list = (await (await app()).request("GET /repos/{owner}/{repo}/issues/{issue_number}/sub_issues", { ...p, per_page: 100 })).data as RestIssue[];
      // Each sub-issue comes with its body and who opened it, so a filed child is found by its split marker here,
      // however old it is, and only one this App opened counts (PBI 226).
      const own = await ownLogin();
      return list.map((i) => ({ ...child(repoFromApi(i.repository_url, `${p.owner}/${p.repo}`), i), body: i.body ?? "",
        openedByApp: i.user?.type === "Bot" && i.user.login === own }));
    },
    async findIssues(repo, text) {
      const [owner, name] = repo.split("/");
      // ponytail: the repo's newest 100 issues, not search, which can lag a just-filed child by minutes. A child
      // filed more than 100 issues ago and never linked would be filed again.
      const list = (await (await app()).request("GET /repos/{owner}/{repo}/issues", { owner, repo: name, state: "all", sort: "created", direction: "desc", per_page: 100 })).data as RestIssue[];
      // Only this App's own issues count. The marker can be worked out from public data, so a person or another App
      // (say github-actions in a workflow) could otherwise plant one and stop a child from being filed.
      const own = await ownLogin();
      return list.filter((i) => !i.pull_request && i.user?.type === "Bot" && i.user.login === own && (i.title.includes(text) || (i.body ?? "").includes(text))).reverse().map((i) => child(repo, i));
    },
    async createIssue(repo, title, body, labels = []) {
      const [owner, name] = repo.split("/");
      // Labels go on in the same request, so a child never exists without the label it was filed with (PBI 237).
      const params = { owner, repo: name, title, body, ...(labels.length > 0 ? { labels } : {}) };
      const created = (await (await app()).request("POST /repos/{owner}/{repo}/issues", params)).data as RestIssue;
      return child(repo, created);
    },
    async addSubIssue(parentId, childId) {
      const { id } = await rest(childId);
      await (await app()).request("POST /repos/{owner}/{repo}/issues/{issue_number}/sub_issues", { ...(await ref(parentId)), sub_issue_id: id });
    },
    async boardStatus(externalId) {
      const repo = repoOf.get(externalId);
      const found = (await scan()).find((l) => l.item.externalId === externalId && (!repo || l.item.repo === repo));
      return found ? found.item.status : null;
    },
    async addToBoard(externalId, status) {
      const p = await resolve();
      // Adding an issue that's already on the board returns its existing item, so a retry only sets the status.
      const res: any = await (await board()).graphql(ADD_TO_PROJECT, { project: p.id, content: (await rest(externalId)).node_id });
      await setItemStatus(res.addProjectV2ItemById.item.id, status);
    },
    async addRepoIssue(repo, number, status) {
      const [owner, name] = repo.split("/");
      const { node_id } = (await (await app()).request("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number })).data as RestIssue;
      const res: any = await (await board()).graphql(ADD_TO_PROJECT, { project: (await resolve()).id, content: node_id });
      await setItemStatus(res.addProjectV2ItemById.item.id, status);
    },
    async blockedBy(externalId) {
      const list = (await (await app()).request("GET /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by", { ...(await ref(externalId)), per_page: 100 })).data as RestIssue[];
      return list.map((i) => String(i.number));
    },
    async addBlockedBy(externalId, blockerId) {
      const { id } = await rest(blockerId);
      await (await app()).request("POST /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by", { ...(await ref(externalId)), issue_id: id });
    },
    async removeLabel(externalId, label) {
      try {
        await (await app()).request("DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}", { ...(await ref(externalId)), name: label });
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e;
      }
    },
    async authorship(externalId) {
      // GraphQL names a bot by its slug, REST by `<slug>[bot]`, so both are compared without the suffix.
      const own = (await ownLogin()).replace(/\[bot\]$/, "");
      const ours = (u: { __typename?: string; type?: string; login?: string } | null | undefined) =>
        !!u && (u.__typename ?? u.type) === "Bot" && (u.login ?? "").replace(/\[bot\]$/, "") === own;
      const opened = await rest(externalId);
      const { owner, repo, issue_number } = await ref(externalId);
      const res: any = await (await app()).graphql(BODY_EDITS, { owner, name: repo, number: issue_number });
      const editors = ((res.repository?.issue?.userContentEdits?.nodes ?? []) as { editor: { __typename?: string; login?: string } | null }[]).map((n) => n.editor);
      return { openedByApp: ours(opened.user), editedByOthers: editors.some((e) => !ours(e)), editedByApp: editors.some(ours) };
    },
    // #1560: the body goes as given, since an accepted rewrite holds what a person wrote, and a mention of theirs stays
    // one. src/gate/readiness.ts makes the factory's own text safe first: proposeRewrite puts in code each name the person
    // didn't mention, and repairChild each name in a split child's rewrite.
    async editBody(externalId, body) {
      await (await app()).request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", { ...(await ref(externalId)), body }, { asWritten: true });
    },
  };

  return {
    capabilities: { webhooks: true },
    splitBoard,

    async listEligible(cursor) {
      const all = await scan();
      // >= rather than >: timestamps have one-second precision, and the poller's upsert makes a repeat harmless.
      const changed = (c: string | null) => all.map((l) => l.item).filter((i) => !i.closed && i.labels.includes(cfg.fieldMap.optInLabel) && i.updatedAt >= (c ?? ""));
      const newest = all.map((l) => l.item.updatedAt).sort().at(-1);
      return { items: changed(cursor), cursor: newest ?? cursor ?? "", board: all.map((l) => l.item), since: changed };
    },

    async getItem(externalId) {
      return (await scan()).find((l) => l.item.externalId === externalId)?.item ?? null;
    },

    async readIssue(externalId, repo, opts) {
      // The issue itself, over REST, so an item a board read left out is judged on what its issue says (PBI 520).
      const [owner, name] = repo ? repo.split("/") : [];
      // With no repo given or known from the last read, it throws rather than read the board again (PBI 470).
      const known = owner && name ? `${owner}/${name}` : repoOf.get(externalId);
      if (!known) throw new Error(`no repo known for issue ${externalId}`);
      const [o, r] = known.split("/");
      const gh = await app();
      const found = await issueOrDeleted(gh, { owner: o, repo: r, issue_number: Number(externalId) });
      if (!found) return deleted();
      const closed = found.state !== "open";
      const labels = (found.labels ?? []).map((l) => (typeof l === "string" ? l : l.name ?? ""));
      // How a closed issue was closed (PBI 426). An issue closed before GitHub kept a reason has none, and says nothing.
      const reason = closed && CLOSE_REASONS.find((r) => r === found.state_reason);
      return { closed, labels, ...(reason ? { closedAs: reason } : {}), ...(closed ? await closeOf(gh, { owner: o, repo: r, issue_number: Number(externalId) }, found, opts?.closeComments === true) : {}) };
    },

    async openDependencies(externalId, repo) {
      const [owner, name] = repo ? repo.split("/") : [];
      const i = owner && name ? { owner, repo: name, issue_number: Number(externalId) } : await issue(externalId);
      const blockers = (await (await app()).request("GET /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by", { ...i, per_page: 100 })).data as { number: number; state: string }[];
      return blockers.filter((b) => b.state === "open").map((b) => String(b.number));
    },

    async claim(externalId) {
      await (await app()).request("POST /repos/{owner}/{repo}/issues/{issue_number}/labels", { ...(await issue(externalId)), labels: [CLAIM_MARKER] });
    },

    async release(externalId, repo) {
      try {
        await (await app()).request("DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}", { ...(await issueIn(externalId, repo)), name: CLAIM_MARKER });
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e;
      }
    },

    async addLabel(externalId, label, repo) {
      const gh = await app();
      const at = await issueIn(externalId, repo);
      try {
        await gh.request("POST /repos/{owner}/{repo}/issues/{issue_number}/labels", { ...at, labels: [label] });
      } catch (e) {
        if (!(await refusedAsDeleted(gh, at, e))) throw e;
      }
    },

    async removeLabel(externalId, label, repo) {
      const gh = await app();
      const at = await issueIn(externalId, repo);
      try {
        await gh.request("DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}", { ...at, name: label });
      } catch (e) {
        // GitHub also answers 404 for an issue the App can't see, where the label may still be on. Only its answer that
        // the issue doesn't carry the label, or a deleted issue, counts as off, or the next poll would take the label for a person's.
        const { status, message } = e as { status?: number; message?: string };
        if (status === 404 && /label does not exist/i.test(message ?? "")) return;
        if (!(await refusedAsDeleted(gh, at, e))) throw e;
      }
    },

    async labelChanges(externalId, repo) {
      const gh = await app();
      const at = await issueIn(externalId, repo);
      const out: LabelChange[] = [];
      // GitHub lists an issue's events oldest first, so its latest change is on the last page.
      for (let page = 1; ; page++) {
        const events = (await gh.request("GET /repos/{owner}/{repo}/issues/{issue_number}/events", { ...at, per_page: 100, page })).data as
          { event?: string; label?: { name?: string }; actor?: { login?: string } | null; created_at: string }[];
        for (const e of events) {
          if ((e.event !== "labeled" && e.event !== "unlabeled") || !e.label?.name) continue;
          out.push({ label: e.label.name, change: e.event === "labeled" ? "added" : "removed", login: e.actor?.login ?? null, at: e.created_at });
        }
        if (events.length < 100) return out;
      }
    },

    async issueComments(externalId, repo, since) {
      const gh = await app();
      const at = await issueIn(externalId, repo);
      const out: PersonComment[] = [];
      for (let page = 1; ; page++) {
        let list: RestComment[];
        try {
          list = (await gh.request("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...at, ...(since ? { since } : {}), per_page: 100, page })).data as RestComment[];
        } catch (e) {
          // Nobody can comment on a deleted issue, and its read would fail on every poll.
          if (await refusedAsDeleted(gh, at, e)) return [];
          throw e;
        }
        const people = list.filter((c) => c.user?.login && !bot(c.user));
        const foreign = await editedByOthers(gh, people);
        for (const c of people) if (!foreign.has(c.node_id)) out.push({ id: String(c.id), login: c.user!.login!, body: c.body ?? "", postedAt: c.created_at });
        if (list.length < 100) return out;
      }
    },

    async comment(externalId, body, dedupeKey, repo, mentions) {
      const gh = await app();
      // Given the issue's repo, the comment goes straight to the issue, so one taken off the board gets it too (PBI 583).
      const i = await issueIn(externalId, repo);
      const marker = `<!-- factory:${dedupeKey} -->`;
      // ponytail: one page of 100 comments is checked for the marker; an issue with more could get a repeat.
      const existing = (await gh.request("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...i, per_page: 100 })).data as { body?: string; user?: { type?: string } }[];
      // Only a bot's comment counts. The repo is public and the keys are guessable, so a person could otherwise post
      // the marker first and stop the factory's comment from ever appearing.
      if (existing.some((c) => c.user?.type === "Bot" && c.body?.includes(marker))) return;
      await gh.request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...i, body: `${marker}\n${body}` }, { mentions });
    },

    async setStatus(externalId, status) {
      await writeItem(externalId, (itemId) => setItemStatus(itemId, status));
    },

    // The options that are a priority, 1 to 5, as the poller reads the field (boardPriority). Any other name is left out.
    // The project's fields are read again each time, since the owner may have changed the options on the board.
    async priorityOptions() {
      project = undefined;
      const field = (await resolve()).fields.find((f) => f.name === PRIORITY);
      return (field?.options ?? []).map((o) => o.name.trim()).filter((n) => /^[1-5]$/.test(n)).map(Number);
    },

    async setPriority(externalId, priority, signal, repo) {
      try {
        await writeItem(externalId, (itemId) => setItemOption(itemId, PRIORITY, String(priority), signal), signal, repo);
      } catch (e) {
        // The field's options may have changed on the board since they were read, so the next call reads them again.
        project = undefined;
        throw e;
      }
    },

    async linkPr(externalId, prUrl) {
      await this.comment(externalId, `Pull request: ${prUrl}`, `pr:${prUrl}`);
    },

    async close(externalId) {
      await (await app()).request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", { ...(await issue(externalId)), state: "closed", state_reason: "completed" });
    },

    // PBI 255: a filed issue carries the dedupe key as a marker, so a retry finds the App's own issue and files no
    // second one, since findIssues trusts only the App's own issues. It gets the board's opt-in label along with the caller's, and goes on the board where the factory
    // reads new work, so the poller takes it in as it does any item.
    async fileItem({ title, body, labels, repo }, dedupeKey) {
      if (!repo) throw new Error("filing an item needs a repo to open its issue in");
      const marker = `<!-- factory:${dedupeKey} -->`;
      // A retry after a lost answer finds the issue and still puts it on the board, which a second add leaves as it is.
      const [owner, name] = repo.split("/");
      const filed = (await splitBoard.findIssues(repo, marker))[0] ?? child(repo, (await (await app()).request("POST /repos/{owner}/{repo}/issues", {
        owner, repo: name, title, body: `${marker}\n${body}`, labels: [...new Set([...labels, cfg.fieldMap.optInLabel])],
      })).data as RestIssue);
      const status = cfg.fieldMap.statusFor.Eligible ?? cfg.fieldMap.statusFor.NotReady;
      if (status) await splitBoard.addToBoard(filed.externalId, status);
      else await (await board()).graphql(ADD_TO_PROJECT, { project: (await resolve()).id, content: (await rest(filed.externalId)).node_id });
      return filed.externalId;
    },

    parseWebhook: parseGitHubWebhook,
  };
}
