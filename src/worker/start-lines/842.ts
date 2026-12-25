// #842: a cell session's input stays open after its first result, which acts only when a background task starts a later turn.
import { SESSION_INPUT_LINE } from "../../agent/run.ts";

export const line = (): string => SESSION_INPUT_LINE;
