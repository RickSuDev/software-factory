// `node scripts/ci-failures.ts <log>...` prints the failing tests CI's failed machines name (src/core/failing-tests.ts).
import { readFileSync } from "node:fs";
import { failureSummary } from "../src/core/failing-tests.ts";

process.stdout.write(failureSummary(process.argv.slice(2).map((f) => readFileSync(f, "utf8"))));
