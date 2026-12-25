// #1128: the worker keeps its first lines of output beside its newest, so a busy log can't push out a start line.
import { OUTPUT_KEPT_LINE } from "../tee-lines.ts";

export const line = (): string => OUTPUT_KEPT_LINE;
