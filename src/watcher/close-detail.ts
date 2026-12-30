// #879: how an item's issue closed, read as the item is withdrawn. The poller and the `pr_closed` webhook share it, so
// whichever one withdraws the item first records who closed the issue and the comment they closed it with.
import type { BacklogAdapter } from "../adapters/types.ts";
import { withdrawalDetail } from "../core/issue-close.ts";

/** How long the `pr_closed` webhook waits for the read: GitHub wants a delivery answered within 10 seconds. */
export const WEBHOOK_CLOSE_READ_MS = 5_000;

/**
 * The detail for the item's `withdrawn` transition, from its issue's read with the comments around the close. An open
 * issue gives none. A failed read is logged and gives none: a person stopped the work, and the withdrawal never waits on
 * naming who. Given `limitMs`, a read that takes longer is logged and gives none too, as a request to GitHub can wait out
 * a rate limit first. The webhook passes one, and the poller waits, since nothing waits on its answer.
 */
export async function readCloseDetail(adapter: BacklogAdapter, externalId: string, repo: string | null, limitMs?: number): Promise<ReturnType<typeof withdrawalDetail>> {
  if (!adapter.readIssue) return {};
  let timer: NodeJS.Timeout | undefined;
  try {
    const read = adapter.readIssue(externalId, repo, { closeComments: true });
    if (limitMs === undefined) return withdrawalDetail(await read);
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${limitMs} ms`)), limitMs);
    });
    return withdrawalDetail(await Promise.race([read, limit]));
  } catch (e) {
    console.error(`reading who closed issue ${externalId} failed, so its item is withdrawn without it:`, e);
    return {};
  } finally {
    clearTimeout(timer);
  }
}
