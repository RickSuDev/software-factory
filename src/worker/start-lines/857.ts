// #857: of the rules the readiness judge names, the rules section is held only to the places a rule change can name.
import { JUDGED_RULES_LINE } from "../../gate/rule-changes.ts";

export const line = (): string => JUDGED_RULES_LINE;
