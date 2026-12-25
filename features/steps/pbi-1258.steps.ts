// Step definitions for features/pbi-1258-lend-pr-slot-while-ci-runs-at-open-pr.feature.
//
// Every scenario runs on #711's harness, whose hooks also run for @pbi-1258: PBI 89's control plane on PBI 4's test
// database, with a fake board and a fake repo host, the real scheduler ticking on the real clock with a launcher that
// records each cell it starts, and the cell API on that same control plane. #735's Before runs for @pbi-1258 too. The
// other steps are #711's, #735's, #899's, #921's and PBI 515's, which set up the WIP policy, the items with an open
// factory PR waiting on CI at open-pr or pr-review, CI on a commit, new items and items part-way through their run,
// claim order, and read the items' states, the cells started, the loans and the renewals.
//
// The contract these steps set up, which the code reads:
// - An item with an open factory PR "Queued at open-pr" whose head is H is #711's item Queued at a stage whose claim
//   ended while CI on H still ran (PBI 515's `ci_pending`): its open run resumes at open-pr with every stage before it
//   passed, and its PR is open on the repo host and recorded on the run, with H as its head.
// - "CI on S has finished with the check C passed" is the repo host's CI on commit S finished, with check C concluded
//   `success` and no check still pending, so the commit's combined status is `success`. #899's step says the same of
//   `failed`.
import { Given } from "@cucumber/cucumber";
import type { CiCheck } from "../../src/adapters/types.ts";
import { host } from "./pbi-515-db.steps.ts";

const REPO = "octo/repo";
const re = (s: string) => new RegExp(`^${s}$`);

Given(re(`CI on "([^"]+)" has finished with the check "([^"]+)" passed`), function (sha: string, check: string) {
  const h = host(this);
  const key = `${REPO}@${sha}`;
  h.pendingChecks.set(key, []);
  const checks: CiCheck[] = [...(h.ciChecks.get(key) ?? []).filter((x) => x.name !== check),
    { name: check, conclusion: "success", url: "https://github.com/acme/widgets/actions/runs/7201", completedAt: new Date().toISOString() }];
  h.ciChecks.set(key, checks);
  h.checks.set(key, checks.some((x) => x.conclusion === "failure") ? "failure" : "success");
});
