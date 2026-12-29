// #1346: a Retro's claims are checked before they're filed. A Retro that finds something no issue covers comes only now
// and then, so the worker says so as it starts.
import { RETRO_CLAIMS_CHECKED_LINE } from "../../control/retro-check.ts";

export const line = (): string => RETRO_CLAIMS_CHECKED_LINE;
