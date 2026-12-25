// #1249: a failed merge check's send-back stores a log that holds a NUL, and the branch stays until it is stored.
import { MERGE_CHECK_SEND_BACK_LINE } from "../../watcher/merge-check.ts";

export const line = (): string => MERGE_CHECK_SEND_BACK_LINE;
