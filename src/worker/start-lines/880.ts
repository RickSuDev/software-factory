// #880: a proposed rewrite dropped because its rules section doesn't hold against main.
import { RULES_HOLD_LINE } from "../../gate/readiness.ts";

export const line = (): string => RULES_HOLD_LINE;
