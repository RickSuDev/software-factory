// #1175: a commit with an unfinished check suite that holds a check run reads as pending.
import { CI_SUITE_UNFINISHED_LINE } from "../../adapters/github/repo-host.ts";

export const line = (): string => CI_SUITE_UNFINISHED_LINE;
