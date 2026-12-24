// #1034: each worker reads a waiting item's merged PR body with its own parser, which matters only after a parser fix.
import { LIVE_EVIDENCE_REREAD_LINE } from "../../scheduler/live-evidence.ts";

export const line = (): string => LIVE_EVIDENCE_REREAD_LINE;
