// #1562: a hold set while a tick applies a release is rare, so the worker says a release leaves it standing.
export const line =
  "worker: releasing an item's hold ends only the holds set before the release, so a hold set while the scheduler applies it stands (#1562)";
