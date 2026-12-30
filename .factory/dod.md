# Definition of Done: software-factory

An Increment of the software factory is done when every line below holds. The factory adds its own line on top: every scenario passes on main.

- [ ] Typecheck, unit tests and scenarios pass, and the AppHost compiles and lints. `run: npm run typecheck && npm test && npm run bdd -- --tags "not @local"` `ci: ci`
- [ ] Prose rules hold in every Markdown and HTML file. `run: node scripts/prose-lint.mjs $(git ls-files '*.md' '*.html')`
- [ ] The spec and the Phase 0 plan describe any behaviour this change adds or alters, in the same PR.
- [ ] The diff holds no real credential: any secret, token or connection string in it is a test placeholder.
- [ ] The PR body's "Live evidence" section names one check that proves the change in the running factory: the item's own start line, or an API route and what its answer holds. The start line stands in `src/worker/start-lines/<issue number>.ts` and ends with `(#<issue number>)`, and the worker prints it as it starts. An ordinary log message is no evidence. A change to no file the factory runs, such as docs or tests alone, says so there, naming nothing in backticks.

No line asks the PR body to name its plan task or spec section. `dor.md` already requires that of every item before the factory takes it, and the PR links its item with `Refs #n`. The cell checks these lines in a container without `gh`, mostly before the PR opens, so such a line was usually left for the person who merges, and the factory then waited for a person to tick it before it merged.

The factory checks the "Live evidence" line against the PR body before the PR opens, and a body without the section fails it. Once CI passes on main, an item whose section names a log line or a route stays Accepted until the running factory, on a commit that contains the merge, prints that line or answers that route with what the section says. A log line is written in backticks. A route is written `GET /route` in backticks, followed by what its answer holds in backticks.

The AppHost half of the first line runs only in the `ci` check, which stands in for the line once it reports. Its types come from `aspire restore`, which fetches the AppHost's integrations from NuGet, and a cell's egress allowlist doesn't reach NuGet.

The first line can only pass once PBI 1 has added the `typecheck`, `test` and `bdd` scripts. PBI 1's own Increment is done when those scripts exist and pass.
