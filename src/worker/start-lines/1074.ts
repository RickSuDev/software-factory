// #1074: the Definition of Done lines that name no CI check, run before address's and PR review's push.
import { PRE_PUSH_DOD_LINE } from "../../core/pre-push.ts";

export const line = (): string => PRE_PUSH_DOD_LINE;
