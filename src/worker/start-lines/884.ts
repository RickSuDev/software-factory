// #884: a merge that changes only a .factory/ policy file the factory reads from main asks for no restart.
import { POLICY_NO_RESTART_LINE } from "../cell-image.ts";

export const line = (): string => POLICY_NO_RESTART_LINE;
