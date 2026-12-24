// #1012: how the live evidence check reads a PR body, which it does only when CI passes on main.
import { LIVE_EVIDENCE_READING_LINE } from "../../scheduler/live-evidence.ts";

export const line = (): string => LIVE_EVIDENCE_READING_LINE;
