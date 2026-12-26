// #1139: Open PR's check that the factory can find a PR's live evidence, which runs in a cell, not in the worker.
import { LIVE_EVIDENCE_FINDABLE_LINE } from "../../cell/live-evidence-check.ts";

export const line = (): string => LIVE_EVIDENCE_FINDABLE_LINE;
