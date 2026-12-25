// #1132: the cell takes skip-CI markers out of the commits it pushes, and the poller out of its squash merges' messages.
import { SKIP_MARKERS_LINE } from "../../core/skip-ci.ts";

export const line = (): string => SKIP_MARKERS_LINE;
