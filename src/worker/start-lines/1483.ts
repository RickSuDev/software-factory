// #1483: open-pr acts on CI that failed on the head before it starts its agent session.
import { OPEN_PR_FAILED_CI_LINE } from "../../cell/ci-cap.ts";

export const line = (): string => OPEN_PR_FAILED_CI_LINE;
