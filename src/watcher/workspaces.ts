// #447: the Workspaces' PBI sources. A Workspace is a named set of repos with one PBI source: a GitHub Project board,
// a label of its own, or every issue with the factory's opt-in label. The worker polls them beside the boards
// config/sources.yml names. Each poll reads the Workspaces afresh, so a change on the dashboard needs no restart.
//
// Nothing here takes an issue yet: poll() does nothing, and no item comes from a Workspace.
import type { AppLike } from "../adapters/github/repo-host.ts";
import type { BacklogAdapter } from "../adapters/types.ts";
import type { PollDeps } from "./poller.ts";

export type WorkspacesDeps = Omit<PollDeps, "adapter" | "sourceId" | "rateLimits"> & {
  /** The factory's GitHub App. A Workspace's repos can be in several of its installations. */
  app: AppLike;
  /** GITHUB_PROJECT_TOKEN, which reads a user's board, or null when it isn't set. */
  projectToken: string | null;
};

export type Workspaces = {
  /** One pass over every Workspace's PBI source, as pollOnce is one over a board. */
  poll(): Promise<void>;
  /** The backlog of an item a Workspace took, by the item's `source_id`, or undefined for any other source. */
  backlogFor(sourceId: string): BacklogAdapter | undefined;
};

export function workspaces(_deps: WorkspacesDeps): Workspaces {
  return {
    async poll() {},
    backlogFor: () => undefined,
  };
}
