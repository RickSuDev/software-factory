// #526: a readiness check is skipped only when an item that passed meets the gate again unchanged, which is rare.
export const line = "readiness: an item unchanged since its last passing check isn't sent to the judge again (#526)";
