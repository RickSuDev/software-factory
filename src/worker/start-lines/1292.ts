// #1292: a claim at green after a stall keeps the CI failure its Green was fixing, and asks instead of crashing.
import { CI_FAILURE_KEPT_LINE } from "../../cell/ci-failure.ts";

export const line = (): string => CI_FAILURE_KEPT_LINE;
