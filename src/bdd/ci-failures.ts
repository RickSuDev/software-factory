// CI runs the scenario suite on several machines at once (.github/workflows/ci.yml), and one last job, `ci`, passes only
// when they all did. The factory names a failed check's tests from its log, and holds a failure to be main's own only
// when every failed check names its tests. So `ci` prints the tests the failed machines' logs name, in the form
// cucumber-js's summary has, which failingTests reads.
import { failingTests } from "../core/failing-tests.ts";

/** The failing tests `logs` name, as one cucumber-js summary, or nothing when they name none, as on a type error. */
export function failureSummary(logs: string[]): string {
  const names = [...new Set(logs.flatMap((l) => failingTests(l)))];
  if (!names.length) return "";
  return ["Failed scenarios:", ...names.map((n, i) => `  ${i + 1}) ${n} # ci:${i + 1}`), `${names.length} scenarios (${names.length} failed)`, ""].join("\n");
}
