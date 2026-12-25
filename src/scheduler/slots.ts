// PBI 711: how a tick shares the free WIP slots between the PR work and the rest. PBI 735: and which kept slots it lends.

/**
 * The PR work is every item with an open factory PR (`pr`) and every item one of them depends on, in claim order.
 * Each such item that keeps a slot (`keeps`: idle, not held and not blocked) takes one of the `free` slots while any
 * is left. When those items outnumber the free slots, the ones with work to do now go first, in claim order, then the
 * lending PR items, and the ones waiting on a person (FeatureChangeRequest, an unanswered question) take what's left,
 * so a PR item that waits never keeps a slot from one with work to do. `kept` is the items that keep their slot, and
 * the tick claims each that can be claimed.
 * PBI 735: a PR item waiting on CI (`lending`) can't be claimed until CI finishes, and PBI 897: nor can one InReview
 * whose PR waits on a reviewer (`lending` too) until the review sends it back, so the slot either would keep is lent:
 * `lent` names those PR items, in claim order, and each lent slot takes the next item in claim order, even at or over
 * `capacity`. Below `capacity` open factory PRs the slots left over (`others`) take other work as usual. At or over it,
 * `others` is 0: only PR work and the lent slots go on.
 * PBI 899: `waiting` is a PR item waiting on CI at any stage, the lending ones among them. One waiting at address or
 * green can't be claimed until CI finishes either, so it ranks with the lending ones, in claim order among them, after
 * the ones with work to do now and before the ones waiting on a person. #921: its slot is lent too (`lendsSlot`), and
 * so is one waiting on a person, which as a lending item ranks with them.
 */
export function shareSlots(
  free: number, work: { id: string; pr: boolean; keeps: boolean; ready: boolean; lending: boolean; waiting: boolean }[], capacity: number,
): { kept: string[]; others: number; lent: string[] } {
  if (free <= 0) return { kept: [], others: 0, lent: [] };
  const rank = (w: { ready: boolean; lending: boolean; waiting: boolean }) => (w.lending || w.waiting ? 1 : w.ready ? 0 : 2);
  // Array.prototype.sort is stable, so claim order holds within each group.
  const taken = work.filter((w) => w.keeps).sort((a, b) => rank(a) - rank(b)).slice(0, free);
  const kept = taken.filter((w) => !w.lending).map((w) => w.id);
  const lent = taken.filter((w) => w.lending).map((w) => w.id);
  return { kept, others: work.filter((w) => w.pr).length >= capacity ? 0 : free - taken.length, lent };
}

/** #1258: the worker prints this as it starts, as live evidence that a PR item waiting on CI at open-pr lends its slot. */
export const OPEN_PR_LENDING_LINE = "scheduler: a PR item Queued at open-pr while CI on its commit runs lends its kept WIP slot (#1258)";

/**
 * The stages at which a Queued PR item waiting on CI on its commit lends its kept slot: pr-review (PBI 735), address and
 * green (#921), and open-pr once its PR is open (#1258).
 */
const CI_LENDING_STAGES = new Set(["pr-review", "address", "green", "open-pr"]);

/**
 * Whether a PR item that keeps a slot lends it, since it can't be claimed while it waits. PBI 735: Queued at pr-review
 * while CI on its PR's head runs (`ciRunning`), and #921: at address or green too, and #1258: at open-pr with its PR open. PBI 897: InReview, waiting on a
 * reviewer. #921: waiting on a person, in NeedsInput with a question not yet answered (`answered` false), or in
 * FeatureChangeRequest until the Product Owner decides. Each is claimable again once CI finishes, the review sends it
 * back, the question is answered or the Product Owner decides, and then its loan is recalled.
 */
export function lendsSlot(w: { state: string; nextStage: string | null; ciRunning: boolean; answered: boolean }): boolean {
  switch (w.state) {
    case "InReview":
    case "FeatureChangeRequest":
      return true;
    case "NeedsInput":
      return !w.answered;
    case "Queued":
      return w.ciRunning && w.nextStage !== null && CI_LENDING_STAGES.has(w.nextStage);
    default:
      return false;
  }
}
