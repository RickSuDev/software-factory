// #1167: a GitHub rate-limit refusal makes a stage attempt, a Retro's filing or an outbox row wait for the reset,
// never spend a try. It happens only once an installation's limit is reached, so the worker says so as it starts.
export const line =
  "worker: a GitHub rate-limit refusal makes a stage attempt stop and go back to Queued at its stage, and a Retro's filing or an outbox row wait for the reset, without spending a try (#1167)";
