// #841: a test run wrapped as `bash -c $'...'` or `bash -c -- "..."`, which acts only when an agent runs one.
import { WRAPPED_TEST_RUN_LINE } from "../../agent/run.ts";

export const line = (): string => WRAPPED_TEST_RUN_LINE;
