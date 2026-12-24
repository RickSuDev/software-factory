// #985: the poller merges no PR while a Definition of Done line fails at its head.
import { DOD_MERGE_HOLD_LINE } from "../../watcher/poller.ts";

export const line = (): string => DOD_MERGE_HOLD_LINE;
