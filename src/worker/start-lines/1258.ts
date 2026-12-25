// #1258: a PR item Queued at open-pr while CI on its commit runs lends its kept WIP slot.
import { OPEN_PR_LENDING_LINE } from "../../scheduler/slots.ts";

export const line = (): string => OPEN_PR_LENDING_LINE;
