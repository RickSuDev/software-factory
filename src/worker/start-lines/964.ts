// #964: the poller answers a pending-CI question itself once CI on its commit passes or fails.
import { PENDING_CI_ANSWER_LINE } from "../../watcher/poller.ts";

export const line = (): string => PENDING_CI_ANSWER_LINE;
