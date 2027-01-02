// #603: what keeps an item that is ready for its next stage from being claimed, and the words Run detail gives each. Free
// of imports, so the SPA can read it.

/** Each reason's words, as in "it waits on the WIP limit". */
export const WAIT_REASONS = {
  wip_limit: "the WIP limit",
  usage_pause: "a usage pause",
  drain: "a drain",
  restart: "a restart",
  hold: "a hold",
  blocker: "a blocker",
  /** #447: no Workspace matches the item any more and none owns it, and the poller hasn't withdrawn it yet. */
  no_workspace: "a Workspace that takes it",
  /** Other items that come first in the claim order took the free slots, or keep them for their PRs. */
  claim_order: "items ahead in the claim order",
  pause: "a pause",
  kill: "the kill switch",
  /** GitHub's rate limit holds back the claims, the item's stage or the reads of its CI. */
  rate_limit: "GitHub's rate limit",
  /** CI still runs on the commit the item's last stage pushed. */
  ci: "CI on its commit",
  /** A break on main drains the factory, and only its bug item is claimed. */
  red_main: "a red main",
  /** The open factory PRs are at review_capacity, so a free slot takes no other work. */
  review_capacity: "the review capacity",
  /** The item's PR merged or closed, and the poller hasn't moved the item on yet. */
  pr_gone: "its merged or closed PR",
  /** The item's cell failed to start, or another's did and that ended the claims that could have taken the item. */
  failed_start: "a cell that failed to start",
  /** The tick threw, such as on a failed read of GitHub, before it found anything else that holds the item. */
  failed_tick: "a scheduler tick that failed",
} as const;

export type WaitReason = keyof typeof WAIT_REASONS;
