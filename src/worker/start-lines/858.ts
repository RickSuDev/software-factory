// #858: the cell API's 400 that the run's branch doesn't hold a commit the cell just pushed waits on CI instead of
// failing the attempt. GitHub is seldom that slow to show a pushed commit, so the worker says so as it starts.
import { NOT_ON_BRANCH_YET_LINE } from "../../cell/ci-cap.ts";

export const line = (): string => NOT_ON_BRANCH_YET_LINE;
