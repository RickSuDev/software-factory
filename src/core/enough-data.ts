// #1731: how much data a data collection PBI asks for. The PBI's
// "## Enough data" section holds one line, a whole number above zero and what it counts: attempts of one stage,
// finished items or days. Pure: src/store/data-count.ts counts.
import { STAGE_IDS } from "../config/sop.ts";

/** An amount of data: `what` is what the line counts, in its own words, and `stage` the stage whose attempts count. */
export type Amount = { need: number; what: string; stage?: string };

/** The heading of the section that holds the amount. */
export const ENOUGH_DATA_HEADING = "Enough data";

// Sign-off waits on a person and records no attempt, so an item waiting for some would never be let go.
const COUNTED_STAGES: readonly string[] = STAGE_IDS.filter((s) => s !== "sign-off");

/** The three forms, as the Retro's writer is told them. It sees stages by other names, such as "Self Review", so it's given each id. */
export const AMOUNT_FORMS = `a whole number above zero and what it counts, in one of three forms: "20 red attempts", where the word before "attempts" is one of ${COUNTED_STAGES.slice(0, -1).join(", ")} or ${COUNTED_STAGES.at(-1)}, spelled exactly so, "10 finished items" or "7 days"`;

/** The amount `line` gives, or null when it's in none of the three forms. */
export function amountOf(line: string): Amount | null {
  const m = /^([1-9]\d*) (?:(finished items|days)|(\S+) attempts)$/.exec(line.trim());
  if (!m) return null;
  const need = Number(m[1]);
  const stage = m[3];
  if (!Number.isSafeInteger(need) || (stage !== undefined && !COUNTED_STAGES.includes(stage))) return null;
  return stage === undefined ? { need, what: m[2] } : { need, what: `${stage} attempts`, stage };
}

/** The amount an issue's body asks for, or null when it has no "## Enough data" section holding one line in one of the forms. */
export function readAmount(body: string): Amount | null {
  const sections: string[][] = [];
  let open: string[] | null = null;
  let fence: string | null = null;
  // The markers the factory hides in a body it filed aren't lines of the section.
  for (const line of body.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const ticks = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (ticks && !fence) fence = ticks;
    else if (ticks && fence && ticks[0] === fence[0] && ticks.length >= fence.length) fence = null;
    else if (!fence && /^#{1,6}\s/.test(line)) {
      open = /^##\s+(.*?)\s*$/.exec(line)?.[1].toLowerCase() === ENOUGH_DATA_HEADING.toLowerCase() ? [] : null;
      if (open) sections.push(open);
      continue;
    }
    if (open && line.trim()) open.push(line);
  }
  return sections.length === 1 && sections[0].length === 1 ? amountOf(sections[0][0]) : null;
}
