// #879: how an item's issue closed, read as the item is withdrawn. The poller and the `pr_closed` webhook share it, so
// whichever one withdraws the item first records who closed the issue and the comment they closed it with.
import type { BacklogAdapter } from "../adapters/types.ts";
import { withdrawalDetail } from "../core/issue-close.ts";

/**
 * The detail for the item's `withdrawn` transition, from its issue's read with the comments around the close. An open
 * issue gives none. A failed read is logged and gives none: a person stopped the work, and the withdrawal never waits on
 * naming who.
 */
export async function readCloseDetail(adapter: BacklogAdapter, externalId: string, repo: string | null): Promise<ReturnType<typeof withdrawalDetail>> {
  if (!adapter.readIssue) return {};
  try {
    return withdrawalDetail(await adapter.readIssue(externalId, repo, { closeComments: true }));
  } catch (e) {
    console.error(`reading who closed issue ${externalId} failed, so its item is withdrawn without it:`, e);
    return {};
  }
}
