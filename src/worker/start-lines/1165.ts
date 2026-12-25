// #1165: the scheduler claims no item while GitHub's rate limit holds back its installation or the owner's board token.
import { RATE_LIMIT_CLAIM_LINE } from "../../scheduler/scheduler.ts";

export const line = (): string => RATE_LIMIT_CLAIM_LINE;
