// #1340: the scheduler passes over an item whose PR has merged, whatever stage the item waits at.
import { MERGED_PR_LINE } from "../../store/pr-gone.ts";

export const line = (): string => MERGED_PR_LINE;
