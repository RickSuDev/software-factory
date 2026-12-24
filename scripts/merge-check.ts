// `npm run merge-check` (#1073): the quick check CI runs on the merge of a PR's head into its base's tip, on the branch
// "merge-check/pr-<number>", before the factory merges a PR that is behind its base. It fails on a step that two step
// files define, naming the step and both files.
//
// Not built yet: it fails on every tree, so no tree passes it until it is.
process.stderr.write("npm run merge-check: the merge check isn't built yet\n");
process.exitCode = 1;
