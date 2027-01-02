// The stand-in for GitHub #447's scenarios run the factory on. It holds the issues and pull requests of several repos
// and any number of Project boards, and answers the REST routes and GraphQL queries the factory's GitHub adapters send.
// It answers as GitHub does where that matters to a Workspace's poll:
// - A repo's issue list holds its pull requests too, each marked with `pull_request`. It's open issues only unless asked
//   otherwise, 30 to a page unless `per_page` says more, and never more than 100 to a page.
// - A board holds issues of any repo, open and closed, 100 to a page.
// - Each account has an App installation of its own, which sees that account's repos and answers 404 for any other.
// A route or query it doesn't know throws, so a new call the factory makes is answered on purpose.
import type { AppLike } from "../../src/adapters/github/repo-host.ts";

export type FakeIssue = {
  repo: string; number: number; title: string; labels: string[]; closed: boolean; pullRequest: boolean;
  createdAt: string; updatedAt: string; body: string;
  /** The issue's status on each board it's on, by the board's address. */
  boards: Map<string, string>;
  comments: { id: number; body: string; login: string; createdAt: string }[];
  events: { event: "labeled" | "unlabeled"; label: { name: string }; actor: { login: string }; created_at: string }[];
};

const STATUSES = ["Backlog", "Ready", "In progress", "In review", "Done"];
const PAGE = 100;
const BOT = "factory[bot]";

const notFound = (what: string, message = "Not Found") => Object.assign(new Error(`${message} - ${what}`), { name: "HttpError", status: 404 });

/** "acme/widgets#12" as its repo and number. */
export function issueRef(text: string): { repo: string; number: number } {
  const m = /^([^/\s#]+\/[^/\s#]+)#(\d+)$/.exec(text.trim());
  if (!m) throw new Error(`"${text}" names no issue as owner/name#number`);
  return { repo: m[1]!, number: Number(m[2]) };
}

export class FakeGitHub {
  readonly issues: FakeIssue[] = [];
  readonly #installations: string[] = [];
  #clock = Date.parse("2027-01-01T00:00:00Z");
  #ids = 0;

  #now(): string {
    this.#clock += 1000;
    return new Date(this.#clock).toISOString();
  }

  /** Puts an issue or a pull request in its repo, on `board` when one is named. */
  open(text: string, o: { labels: string[]; closed?: boolean; board?: string; pullRequest?: boolean }): FakeIssue {
    const { repo, number } = issueRef(text);
    if (this.find(repo, number)) throw new Error(`${text} is there already`);
    const at = this.#now();
    const issue: FakeIssue = {
      repo, number, title: `Issue ${text}`, labels: [], closed: o.closed ?? false, pullRequest: o.pullRequest ?? false,
      createdAt: at, updatedAt: at, body: `Lead.\n\n## Acceptance criteria\n\n- ${text} works\n`,
      boards: new Map(o.board ? [[o.board, "Backlog"]] : []), comments: [], events: [],
    };
    this.issues.push(issue);
    for (const l of o.labels) this.label(issue, l, true, "a-person");
    return issue;
  }

  find(repo: string, number: number): FakeIssue | undefined {
    return this.issues.find((i) => i.number === number && i.repo.toLowerCase() === repo.toLowerCase());
  }

  /** The issue `text` names, which must be there. */
  get(text: string): FakeIssue {
    const { repo, number } = issueRef(text);
    const found = this.find(repo, number);
    if (!found) throw new Error(`there is no issue ${text}`);
    return found;
  }

  label(i: FakeIssue, name: string, on: boolean, login: string): void {
    if (i.labels.includes(name) === on) return;
    i.labels = on ? [...i.labels, name] : i.labels.filter((l) => l !== name);
    i.updatedAt = this.#now();
    i.events.push({ event: on ? "labeled" : "unlabeled", label: { name }, actor: { login }, created_at: i.updatedAt });
  }

  setClosed(i: FakeIssue, closed: boolean): void {
    i.closed = closed;
    i.updatedAt = this.#now();
  }

  setBoard(i: FakeIssue, board: string, status: string): void {
    i.boards.set(board, status);
    i.updatedAt = this.#now();
  }

  /** The factory's App, whose installations each see one account's repos. */
  app(): AppLike {
    return {
      octokit: { request: (route, params) => this.#asApp(route, params) },
      getInstallationOctokit: async (id) => {
        const account = this.#installations[id - 1];
        if (!account) throw notFound(`installation ${id}`);
        return {
          request: (route: string, params?: Record<string, unknown>) => this.#rest(account, route, params),
          graphql: (query: string, vars?: Record<string, unknown>) => this.#graphql(query, vars),
        };
      },
    };
  }

  /** The id of the installation on `account`, the first one on GitHub being 1. */
  installation(account: string): number {
    const key = account.toLowerCase();
    if (!this.#installations.includes(key)) this.#installations.push(key);
    return this.#installations.indexOf(key) + 1;
  }

  async #asApp(route: string, p: Record<string, any> = {}): Promise<{ data: any }> {
    if (route === "GET /app") return { data: { slug: "factory" } };
    const account = route === "GET /repos/{owner}/{repo}/installation" ? p.owner
      : route === "GET /orgs/{org}/installation" ? p.org
      : route === "GET /users/{username}/installation" ? p.username : undefined;
    if (account === undefined) throw new Error(`the stand-in for GitHub doesn't answer ${route} to the App`);
    return { data: { id: this.installation(account), account: { login: account } } };
  }

  #json(i: FakeIssue) {
    const url = `https://github.com/${i.repo}/${i.pullRequest ? "pull" : "issues"}/${i.number}`;
    return {
      id: this.issues.indexOf(i) + 1, node_id: `I_${i.repo}#${i.number}`, number: i.number, title: i.title, body: i.body,
      state: i.closed ? "closed" : "open", state_reason: i.closed ? "completed" : null, labels: i.labels.map((name) => ({ name })),
      html_url: url, repository_url: `https://api.github.com/repos/${i.repo}`, created_at: i.createdAt, updated_at: i.updatedAt,
      closed_at: i.closed ? i.updatedAt : null, closed_by: i.closed ? { login: "a-person" } : null, user: { login: "a-person", type: "User" },
      ...(i.pullRequest ? { pull_request: { html_url: url } } : {}),
    };
  }

  async #rest(account: string, route: string, p: Record<string, any> = {}): Promise<{ data: any }> {
    const repo = `${p.owner}/${p.repo}`;
    if (route.includes("{repo}") && String(p.owner).toLowerCase() !== account) throw notFound(`the installation on ${account} can't see ${repo}`);
    const paged = <T>(all: T[]): { data: T[] } => {
      const size = Math.min(Number(p.per_page ?? 30), PAGE);
      const page = Number(p.page ?? 1);
      return { data: all.slice((page - 1) * size, page * size) };
    };
    if (route === "GET /repos/{owner}/{repo}") return { data: { id: 1, name: p.repo, full_name: repo, private: true, has_issues: true, owner: { login: p.owner } } };
    if (route === "GET /repos/{owner}/{repo}/issues") {
      const wanted = String(p.labels ?? "").split(",").map((l) => l.trim().toLowerCase()).filter(Boolean);
      const state = p.state ?? "open";
      const by = p.sort === "updated" ? "updatedAt" : "createdAt";
      const found = this.issues.filter((i) => i.repo.toLowerCase() === repo.toLowerCase()
        && (state === "all" || (state === "closed") === i.closed)
        && wanted.every((w) => i.labels.some((l) => l.toLowerCase() === w))
        && (!p.since || i.updatedAt >= String(p.since))).sort((a, b) => b[by].localeCompare(a[by]));
      return paged((p.direction === "asc" ? found.reverse() : found).map((i) => this.#json(i)));
    }
    if (!route.includes("/issues/{issue_number}")) throw new Error(`the stand-in for GitHub doesn't answer ${route}`);
    const i = this.find(repo, Number(p.issue_number));
    if (!i) throw notFound(`${repo}#${p.issue_number}`);
    switch (route.replace("/repos/{owner}/{repo}/issues/{issue_number}", "")) {
      case "GET ":
        return { data: this.#json(i) };
      case "PATCH ":
        if (typeof p.body === "string") i.body = p.body;
        if (p.state) this.setClosed(i, p.state === "closed");
        return { data: this.#json(i) };
      case "GET /comments":
        return paged(i.comments.filter((c) => !p.since || c.createdAt >= String(p.since)).map((c) => ({
          id: c.id, body: c.body, created_at: c.createdAt, user: { login: c.login, type: "Bot" },
        })));
      case "POST /comments":
        i.updatedAt = this.#now();
        i.comments.push({ id: ++this.#ids, body: String(p.body), login: BOT, createdAt: i.updatedAt });
        return { data: { id: this.#ids } };
      case "POST /labels":
        for (const l of p.labels as string[]) this.label(i, l, true, BOT);
        return { data: i.labels.map((name) => ({ name })) };
      case "DELETE /labels/{name}":
        if (!i.labels.includes(p.name)) throw notFound(`label ${p.name}`, "Label does not exist");
        this.label(i, p.name, false, BOT);
        return { data: i.labels.map((name) => ({ name })) };
      case "GET /events":
        return paged(i.events);
      case "GET /dependencies/blocked_by":
      case "GET /sub_issues":
        return { data: [] };
      default:
        throw new Error(`the stand-in for GitHub doesn't answer ${route}`);
    }
  }

  async #graphql(query: string, v: Record<string, any> = {}): Promise<any> {
    const scope = query.includes("organization(") ? "organization" : "user";
    if (query.includes("projectV2(number")) {
      const board = `https://github.com/${scope === "organization" ? "orgs" : "users"}/${v.login}/projects/${v.number}`;
      const options = (names: string[]) => names.map((name) => ({ id: name, name }));
      return { [scope]: { projectV2: { id: board, fields: { nodes: [
        { id: "status", name: "Status", options: options(STATUSES) },
        { id: "priority", name: "Priority", options: options(["1", "2", "3", "4", "5"]) },
      ] } } } };
    }
    // A project's id is its address here, and an item's the address and the issue on it.
    const on = () => this.issues.filter((i) => i.boards.has(v.id) && !i.pullRequest);
    const node = (i: FakeIssue) => ({
      id: `${v.id} ${i.repo}#${i.number}`, updatedAt: i.updatedAt, fieldValues: { nodes: [{ name: i.boards.get(v.id), field: { name: "Status" } }] },
      content: {
        number: i.number, title: i.title, body: i.body, state: i.closed ? "CLOSED" : "OPEN", createdAt: i.createdAt, updatedAt: i.updatedAt,
        repository: { nameWithOwner: i.repo }, labels: { nodes: i.labels.map((name) => ({ name })) },
      },
    });
    if (query.includes("items(first: 100")) {
      const from = Number(v.after ?? 0);
      const all = on();
      const more = from + PAGE < all.length;
      return { node: { items: { pageInfo: { hasNextPage: more, endCursor: more ? String(from + PAGE) : null }, nodes: all.slice(from, from + PAGE).map(node) } } };
    }
    if (query.includes("items(first: 20")) return { node: { items: { nodes: on().filter((i) => `#${i.number}` === v.q).map(node) } } };
    if (query.includes("updateProjectV2ItemFieldValue")) {
      const [board, text] = String(v.item).split(" ") as [string, string];
      if (v.field === "status") this.setBoard(this.get(text), board, String(v.option));
      return { updateProjectV2ItemFieldValue: { projectV2Item: { id: v.item } } };
    }
    if (query.includes("addProjectV2ItemById")) {
      const text = String(v.content).replace(/^I_/, "");
      const i = this.get(text);
      if (!i.boards.has(v.project)) this.setBoard(i, v.project, "");
      return { addProjectV2ItemById: { item: { id: `${v.project} ${text}` } } };
    }
    throw new Error(`the stand-in for GitHub doesn't answer the query ${query.slice(0, 80)}`);
  }
}
