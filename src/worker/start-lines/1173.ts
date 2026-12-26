// #1173: an interrupted call returns once its turn ends, which acts only when an agent left a background command running.
import { LEFT_TASKS_LINE } from "../../agent/run.ts";

export const line = (): string => LEFT_TASKS_LINE;
