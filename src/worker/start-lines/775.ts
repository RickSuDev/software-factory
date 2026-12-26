// #775: the worker starts its polls, its outbox and its other timed loops only once its first scheduler tick has ended,
// so that tick never races them for a queued item's row lock.
export const line = "The worker starts its polls, outbox and other timed loops once its first scheduler tick has ended (#775).";
