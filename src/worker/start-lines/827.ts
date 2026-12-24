// #827: agent test runs, which act only when an agent runs a test command.
import { TEST_RUN_LINE } from "../../core/pipefail.ts";

export const line = (): string => TEST_RUN_LINE;
