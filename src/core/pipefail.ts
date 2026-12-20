// PBI 827: the exit status of an agent's test run is the suite's own, even when its output is piped through a filter.

/**
 * PBI 827: a test run's command as bash runs it with `pipefail` set and exported through SHELLOPTS, so its exit status is
 * the suite's own when the suite fails, even when a filter later in the pipe, such as `grep`, exits 0. A `bash -c` call
 * inside it inherits the option from SHELLOPTS. `sh` (dash, in the cell) has no `pipefail`, so this needs bash. A shell
 * without the option runs the command as it would have, since `command set` doesn't stop it on an option it lacks.
 */
export const pipefailed = (command: string) => `command set -o pipefail 2>/dev/null; export SHELLOPTS; ${command}`;

/** PBI 827: `pipefailed(command)` as one `bash -c` command line, for a shell that may not be bash, such as the engine's `sh`. */
export const inBashPipefail = (command: string) => `bash -c '${pipefailed(command).replace(/'/g, `'\\''`)}'`;
