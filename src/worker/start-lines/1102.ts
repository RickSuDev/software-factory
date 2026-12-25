// #1102: the agent that goes on after an answered question gets the question and the owner's answer in its brief.
import { ANSWERED_BRIEF_LINE } from "../../core/answered-question.ts";

export const line = (): string => ANSWERED_BRIEF_LINE;
