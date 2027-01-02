// #1792: a withdrawal, a lease that runs out or a second board miss during an attempt is rare, so this line is the live
// evidence that the usage such an attempt is recorded with counts each finished response's real output.
export const line = "worker: a running attempt's usage so far counts each finished response's real output tokens, not the count the response began with (#1792)";
