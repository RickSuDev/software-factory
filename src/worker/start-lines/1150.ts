// #1150: a read of CI that GitHub keeps failing counts as CI still running, so the attempt spends no retry.
import { FAILED_CI_READ_LINE } from "../../cell/ci-cap.ts";

export const line = (): string => FAILED_CI_READ_LINE;
