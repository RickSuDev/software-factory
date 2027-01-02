// #1731: an item's wait for the data a closed data collection PBI asks for, and the words that say so. It imports nothing, so the
// dashboard's pages use it too.
/** A closed data collection PBI that holds an item back: its issue, how much is in, and how much of what it asks for. */
export type DataWait = { externalId: string; repo: string | null; have: number; need: number; what: string };

/** What Floor, Run detail and the scheduler's log say of a wait, such as "Waits for data from #1575: 12 of 20 red attempts". */
export const waitLine = (w: DataWait): string => `Waits for data from #${w.externalId}: ${w.have} of ${w.need} ${w.what}`;
