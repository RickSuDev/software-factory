// #1073: the poller checks the merged result of a ready PR behind its base before it merges it.
import { MERGE_CHECK_LINE } from "../../watcher/merge-check.ts";

export const line = (): string => MERGE_CHECK_LINE;
