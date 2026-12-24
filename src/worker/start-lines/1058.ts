// #1058: a break on main that clears with no fix merged leaves its bug item queued and comments on it.
import { CAUSE_STANDS_LINE } from "../../scheduler/main-break.ts";

export const line = (): string => CAUSE_STANDS_LINE;
