// #974: a stage that re-runs failed CI checks ends its claim through ci_pending.
import { CI_RERUN_LINE } from "../../core/ci-wait.ts";

export const line = (): string => CI_RERUN_LINE;
