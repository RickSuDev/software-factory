// #1005: failure reasons built from findings, which act only when an attempt fails back to Green.
import { FINDINGS_REASON_LINE } from "../../core/failure-reason.ts";

export const line = (): string => FINDINGS_REASON_LINE;
