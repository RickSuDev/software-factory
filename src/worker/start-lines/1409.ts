// #1409: a command's processes are stopped by their process group, and on Windows, where there are none, by the process
// tree. A command reaches its time limit rarely, so the worker says how it's stopped as it starts.
import { GROUPS } from "../../core/process-group.ts";

export const line = (): string =>
  `worker: a command past its time limit is stopped with every process it started, by its ${GROUPS ? "process group" : "process tree"} on ${process.platform} (#1409)`;
