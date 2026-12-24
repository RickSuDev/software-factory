// #1053: a re-run check the repo host doesn't list yet hasn't finished.
import { CI_RERUN_UNLISTED_LINE } from "../../core/ci-wait.ts";

export const line = (): string => CI_RERUN_UNLISTED_LINE;
