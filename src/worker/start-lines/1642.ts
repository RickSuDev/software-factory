// #1642: a hold set on a finished item while a tick runs is rare, so the worker says the tick leaves it standing.
export const line =
  "worker: a scheduler tick ends only the overrides it has read on a finished item, so a hold set on a Failed item while the tick runs stands (#1642)";
