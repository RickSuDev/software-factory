# PR review: factory default

The self-reviewer and the PR reviewer judge a pull request against each line below when the repo has no `.factory/pr-review.md` of its own. A repo's file replaces it whole. The engine's BDD checks run as well, and no line here can weaken them.

- [ ] The change is correct, and it breaks no behaviour that worked before. It holds for null, empty, zero, boundary and off-by-one values, for time zones, dates and encodings, and every branch it adds can run.
- [ ] The change adds no security weakness, such as untrusted input reaching a query, a shell, a file path, a URL or a page, a secret in code, config or a log, or a permission check that is missing, weakened or can be bypassed.
- [ ] The change meets every acceptance criterion of the linked item, and changes nothing the item leaves out. When the item reports a bug, a test runs the bug's failure and fails without the fix.
- [ ] The change follows the rules the repo states for itself, in its agent instructions such as `AGENTS.md` or `CLAUDE.md`, its `CONTRIBUTING.md`, its coding and test standards, its architecture and security documents and its decision records, when the repo has them. Where one of those rules disagrees with another line here, the repo's rule wins.
- [ ] Personal data reaches only the logs, stores, caches and responses it reached before the change, or the ones the item names.
- [ ] Each write the change makes lands whole and once, a read-then-write holds against a second writer, a migration keeps the rows that exist, and a value its source didn't return is reported as missing, never made up.
- [ ] Each error the change can meet is handled or passed on, each network call has a timeout, each retry or loop has a bound, and each resource the change opens is released.
- [ ] Each caller of a public API, schema, config key, event or file format the change touches still works, or the change states the deploy order it needs.
- [ ] Each query the change adds runs outside a loop, each read or result set it adds has a bound, and any work it adds to a hot path is work the item asks for.
- [ ] Each behaviour the change adds or alters has a test that fails when that behaviour is wrong.
