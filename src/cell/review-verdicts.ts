// #1376: what the PR reviewer's brief asks for in two sections of its own, and the verdicts its answer gives.
//
// - Under CHANGED_FILES_HEADING, every path the PR's diff changes at the head under review, one to a line and as it is
//   written, both paths of a rename included.
// - Under VERDICTS_HEADING, one JSON line for each thing to judge, `{"index":<n>,"criterion":"<its text>"}`: the repo's
//   pr-review.md criteria by their own numbers, then the factory's checks, numbered on from them. A check may be named
//   by the opening of its text. The same section asks for the answer below, before the last line.
// - The reviewer answers with one JSON line for each, `{"index":<n>,"status":"passed|failed","files":["<path>"]}`, where
//   `files` are the files it read for that verdict. Any other status is no verdict.
//
// The review's body then says each criterion's verdict on the line that holds the criterion's text, as "passed",
// "failed" or "no verdict".

/** The heading of the brief's list of changed files. */
export const CHANGED_FILES_HEADING = "## The files this PR changes";

/** The heading of the brief's list of verdicts to give. */
export const VERDICTS_HEADING = "## The verdicts to give";
