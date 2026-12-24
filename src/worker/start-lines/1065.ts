// #1065: the live evidence for flaky-test issues, which are filed only when a CI re-run passes.
import { FLAKY_RERUN_LINE } from "../../control/flaky-filing.ts";

export const line = FLAKY_RERUN_LINE;
