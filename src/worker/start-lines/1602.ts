// #1602: a hold set while a tick applies a re-queue is rare, so the worker says a re-queue leaves it standing.
export const line =
  "worker: re-queueing an item ends only the overrides set before the re-queue, so a hold set while the scheduler applies it stands (#1602)";
