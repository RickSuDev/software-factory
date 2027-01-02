# software-factory

- Design spec: `docs/superpowers/specs/2026-11-05-software-factory-design.html`. §14 holds the settled decisions; build on them.
- Phase 0 plan: `docs/superpowers/plans/2026-11-05-phase-0-walking-skeleton.md`. Platform test results land in `docs/superpowers/spikes/`.
- Agent SDK types: grep the installed `@anthropic-ai/claude-agent-sdk` declarations under `node_modules` for the pinned version's exact shapes. The web reference is 330k characters.
- Issue and PR references: in text GitHub renders, write `#376`, never `PBI 376`, so GitHub links it. That covers commit messages, PR titles and bodies, and any comment you write. Put no closing word (fix, close, resolve, in any tense) right before `#N`, since a merge would close that issue. A PR names its item with `Refs #N`.
- Findings: put every finding on record each time it happens, so the owner can see how often. A finding is a bug, a wrong call by the factory, wasted work or a gap, whoever or whatever finds it.
  - When an open issue covers it, comment there with the context: the date, the item with its stage and attempt or the CI run, the message or log line quoted, and what it cost, such as a wait or a second attempt. Read the comments first, and skip an occurrence already there.
  - When no open issue does, file one labelled `factory`, plus `bug` when something is broken, with the same context. If the newest closed issue that covers it was closed as not planned, comment on that one instead and leave it closed. Otherwise the new issue links each closed one.
  - A flaky test goes on the open issue labelled `flaky` that names the test, or on a new issue with that label. The factory does this itself for a CI re-run that passes.
  - When a finding keeps coming back, raise its open item's priority and give the count as the reason. When its issue was closed as not planned, tell the owner the count. The item's Retro may record an occurrence you already did, so count items and attempts, not comments.
  - A problem in a PR's own change stays in that PR's review. A subagent reports its findings to the session that started it, and that session records them. An agent in a factory cell records nothing and ends its last message exactly as its brief asks, since the item's Retro reads the whole run.
- Missing data: decisions rest on recorded facts.
  - When an item you file depends on a fact no record holds, also file an item labelled `data-collection` and `factory` that collects it.
  - When a decision depends on a fact no record holds, do the same, and decide once the data is in.
  - The data collection item says what to record, where, and which decision needs it.
  - It also holds a `## Enough data` section with one line that says how much data is enough, in one of three forms: `20 red attempts`, where the word before "attempts" is one of `understand`, `specify`, `red`, `green`, `self-review`, `open-pr`, `pr-review` or `address`, `10 finished items` or `7 days`. With no such line, it holds nothing back once it closes.
  - File the item that needs the fact as blocked by the data collection item, and name that item in its body.
  - Check every issue with the `data-collection` label, open or closed, whoever filed it, before you file one.
  - An open one that covers the fact blocks the item that needs it, and you file no second one.
  - A closed one that covers the fact is linked from the item and blocks it until the amount of data it asks for is in.
  - A closed one that covers the fact is linked and blocks nothing when that data is already in, when it names no amount, or when it was closed as not planned.
- Item priority: judge an item by what waits on it, even when nothing is formally blocked. Set board Priority 1 when merged items can't reach Done without it, or when it leaves rows under Waiting on you that the owner can't act on. Use Start now, the Floor's override for an item that is queued or whose question is answered, when it blocks other items or the factory loses time each hour it waits. Finished code still counts, since its PR and first review each need a free slot. After a red main's bug item, the factory claims Start now items, then items with the `bug` label, then items with the `data-collection` label, then those back from review, then by priority (`orderBy` in `src/store/items.ts`). So a Priority 1 item without `bug` waits behind every bug, and behind every data collection item unless it has the `data-collection` label. Comment the reason on the issue with each priority change or Start now.
- Startup lines: a line the worker prints as it starts, as live evidence, gets its own file in `src/worker/start-lines/`, named after its issue. The comment at the top of `src/worker/start-lines.ts` says how to add one.

## Docs move with behaviour

- A commit that changes observable behaviour must update, in that same commit, every passage that describes that behaviour in the spec and in the Phase 0 plan doc. Observable behaviour includes engine logic, clamps, defaults, thresholds and state handling.
- Before committing, search the spec and the Phase 0 plan doc for the changed function, field or concept, and fix any passage that no longer matches.
- A follow-up docs-only commit is not an acceptable substitute.
- The future-`since` clamp in commit 8567cd8 is the example of what goes wrong otherwise. That commit changed behaviour without updating the spec or the Phase 0 plan doc, so an Open PR attempt failed on the mismatch and the factory spent an extra Green attempt on the docs alone.
