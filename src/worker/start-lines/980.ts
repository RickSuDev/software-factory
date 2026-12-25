// #980: an address attempt that carries a failed Definition of Done line runs the PR addresser on it.
import { CARRIED_DOD_LINE } from "../../cell/engine.ts";

export const line = (): string => CARRIED_DOD_LINE;
