# Factory manager design

Epic: #1228. Written 25 December 2026. Status: the Product Owner answered both open questions on 25 December, and the build plan comes next. Nothing here is built.

"The owner" below is the Product Owner. "The watching session" is the Claude Code session that watches the Floor today and signs in as the owner. Lines marked **My call** are the author's proposals. Everything under "What the owner decided" is the owner's.

## Why

Each cell works on one item and sees nothing else. Decisions that need the whole picture go to the owner or to the watching session. In the 24 hours to 10:57 UTC on 25 December, the database recorded these under the owner's name:

| Decision | Count |
|---|---|
| Scenarios approved | 33 |
| Scenarios sent back | 32 |
| Questions answered | 12 |
| Rule changes approved | 19 |
| Settings changed | 15 |
| Items marked Start now | 10 |
| Items re-queued | 9 |

Three things are wrong with that. The history can't show whether the owner or the session decided. Nothing on the Floor sums up what happened. And the Retro sees one item at a time, so its follow-ups repeat each other.

## What the owner decided

- **Shape.** Cells report to the manager, and the manager reports to the owner.
- **Authority.** The manager decides everything and reports it afterwards. The owner can reverse a decision.
- **Limits.** Only the owner changes the manager's own rules, its budget and how it's judged.
- **Evidence.** Every decision rests on data. With none, the manager files an item to collect some, and decides once it's in.
- **Urgent decisions.** The manager takes the safest step that can be undone, marks it "decided without data", and still files the item to collect it.
- **Collecting.** Data is collected until the owner discards it.
- **Learning.** Each lesson is tried first and kept only if the data shows it helped.
- **Reports.** Live figures and decisions at all times, a simple report every 15 minutes, and a written one every morning and evening.
- **Order of quality, speed and cost.** Undecided until three missing figures are in.
- **Budget.** No limit of its own.
- **Success.** The owner makes fewer decisions, and reverses fewer of the manager's.
- **Logs.** Aspire 17, with logs sent through OpenTelemetry.
- **Approach.** One long-running agent in its own service.

## Goals

- The owner reads the Floor and knows what happened, what was decided and why, and what needs them.
- Every decision can be traced to its evidence and to whoever made it.
- The manager keeps working when the worker restarts or hangs.

## Non-goals

- Replacing cells. Each item keeps its own cell, and the manager never writes an item's code.
- Production deploys, which spec §2 leaves out of v1.
- Azure, for now. `infra/main.bicep` defines one control app and none of the split services, so the manager joins them when they move there. **My call.**
- Turning on the risk tiers. They're recorded today and not enforced (`src/risk/shadow.ts`), and every PR needs one approval.
- Working for more than one factory.

## It has failed if

- it gets a good score by hiding things the owner would have wanted to see
- a summary of its conversation makes it forget a decision, a lesson or a limit
- text in an issue, a PR or a log makes it act against the owner
- it loosens a check before the data supports that

## Approaches considered

| | A. A job inside the worker | B. One long-running agent in its own service | C. Its own service, a fresh agent for each decision |
|---|---|---|---|
| Gains | Least to build, nothing new to run | Remembers the day, follows a problem across items | Each decision traced and tested alone |
| Gives up | Stops and hangs with the worker | Its conversation fills up and gets summarised | Knows only what code collects for it |

**The owner picked B.** The author recommended C, because a long conversation loses detail. The watching session shows how often that happens: its transcript holds 75 summaries in 21 days, about one an hour on 25 December. So this design treats the conversation as something that can be lost at any time. Everything the manager must not forget is in the database.

## How it works

### The service

`manager` is a new long-running app beside `api`, `cell-api`, `bff` and `worker`. It has two parts, and the first works without the second:

1. **Code.** It reads new rows from the database, keeps the figures, writes the 15-minute report, runs the manager's tools and watches the agent.
2. **One agent session.** It runs on the Agent SDK, through `src/agent/run.ts`, the only module that imports it. The session's id is saved, so the service resumes the same conversation after a restart.

### How cells report

A cell already records each stage's result and message in `stage_run`, and each change of state in `event`. That is its report. The manager's code turns new rows into short messages for the agent. Cells get no new call to make, and they can't send the agent instructions.

Code wakes the agent for the events below and leaves it asleep otherwise. **My call.**

- an item asks a question or waits for a sign-off, a rule approval, a rewrite or a PR approval
- an item fails or stalls, or `main` turns red
- the factory needs a restart, or a limit is close
- a trial or a data collection has reached its end
- the morning or evening report is due

### The brief

The brief is a page that code writes from the database: the manager's rules and limits, open decisions, lessons in force, collections, and what is running now. The agent gets it when a session starts and again after every summary. The SDK's `SessionStart` hook covers both, because it also runs after a summary, with `compact` as its source. If a session can't be resumed, a new one starts from the brief alone. A test proves this by starting a new session and asking for the same decision.

### What the agent can do

The agent has a fixed list of tools and no shell.

- **Reading.** Items, stage results, transcripts, CI logs, PR diffs, a read-only copy of `main`, and read-only queries of the factory's database without its credential tables.
- **Deciding.** One tool for each kind of decision in the table below. Each tool requires a reason and its evidence, and refuses a call that has neither evidence nor the "decided without data" mark.

The tools use the functions the API already uses, such as `decide()` in `src/control/decisions.ts` and `setOverride()` in `src/store/overrides.ts`. They act as the manager's own row in `user`, with a new `manager` role. Three things have to be added for that:

- `decide()` lets only a Product Owner sign off scenarios, so it has to accept the manager for the groups the owner has turned on.
- `decide()`, `approveRuleChange()` and `changeSetting()` save every decision as made by a `human`. They need a third kind of actor, so the history names the manager and never the owner.
- Nothing in the factory sets an item's priority on the board or approves a PR today.

**Limits are in code, not in the prompt.** The manager's role can't use the kill switch, change its own rules, budget or measures, discard a collection, or turn on its own powers. A rule change that touches any of these waits for the owner.

**The manager can't approve a change to itself.** These places are protected: the manager's section of the spec, `policy/manager.md` with its rules and measures, `src/manager/`, the migrations for its tables, and the code that checks these limits. Code compares each PR's changed files with that list. A PR that touches one needs the owner's own approval, even when its item has no rules section. The reviewer only comments on such a PR, because its approval would carry the owner's name. **My call.**

**Outside text is data.** Issues, PRs, comments and logs reach the agent fenced, as they reach other agents today (`src/core/fence.ts`). The repo is public, so anyone can write some of that text. The fixed tools and the limits in code are the real protection, because a fence can fail.

### Decisions and Reverse

A decision is saved before it takes effect, in the same transaction when the change is in the database. Each one holds:

- what was decided, for which item, and who decided
- the evidence: figures with the query behind them, and links to runs, commits or files
- everything it approves. A rewrite that carries a rule change lists both.
- what the manager expects to happen, and when to check
- what did happen, filled in later by code
- whether it was reversed, by whom and why

The owner's own decisions are saved the same way, so the two can be compared.

**A reversed decision goes to the owner.** The manager can't decide the same thing for that item again until the item reaches another stage or its text changes. Otherwise it could repeat the decision the owner just undid. **My call.**

| Decision | What Reverse does |
|---|---|
| Start now, priority, hold, re-queue | Puts the earlier value back. A re-queued item that has already run is held |
| A setting, such as the WIP limit | Restores the earlier value |
| Scenarios approved or sent back | Sends the item back to sign-off, until its PR merges |
| A question answered | Asks the question again, until its PR merges |
| A feature change request decided | Undoes the commit it made and locks the earlier scenarios again, until its PR merges |
| Stop run, unlock scenarios | Re-queues the item, or locks the scenarios again |
| A rule change or rewrite approved | Withdraws the approval, until its PR merges |
| A PR approved | Withdraws the approval. After the merge, files an item to undo the change |
| An issue filed or closed | Closes or reopens it |
| Drain, pause, resume, restart | Can't be reversed. The report says so |

### Reports on the Floor

```
FACTORY MANAGER                                    working, last decision 3 min ago
Needs you (1)     PR #1240 changes the manager's own limits             [Open]
Result today      Done 9 | red main 0 min | waiting for CI 61% | your decisions 4
Decisions         21:44  Started #1166 first: #1168 waits on it          [Why] [Reverse]
                  21:31  Sent back #1194's scenarios: 20 repeats, max 3  [Why] [Reverse]
Learned           On trial: re-run CI once before asking   day 3 of 14
Suggestions       Give CI 10 machines: shard 1 is slowest in 8 of 10 runs
Collecting        Bugs found after Done    feeds: quality order          [Discard]
Reports           21:45 | 21:30 | 21:15 | Evening, 24 Dec | Morning, 24 Dec
```

- **Every 15 minutes.** Code fills in a fixed form: Start now, Priority 1 and Priority 2 items with their progress, what changed, and what needs the owner. It uses no AI, so it still arrives when the agent is stopped.
- **Morning and evening.** The agent writes a page: results against the day before, the decisions that mattered, what it got wrong, and what it suggests. They come at 8:00 and 18:00 in the owner's time zone. **My call.**
- **Suggestions.** These are for things only the owner can change. Everything else is a decision.

### Collecting data

A collection has a name, the decision it feeds, a start date and a cost. Its item is Done once the collection runs, and the collection stays on the Floor until the owner discards it. The manager can suggest a discard.

The first three are the owner's missing figures. The definitions are **my call**:

1. **Bugs found after Done.** When a `bug` item is fixed, the manager names the Done item whose commit introduced it, or records that it found none.
2. **The owner's time on each item.** The time from opening an item's page to deciding on it, counting at most 15 minutes for one visit.
3. **What a skipped check would have let through.** For each check, the problems it caught that no later check caught. No check has to be skipped to measure this.

### Lessons

A lesson has a statement, the figure it should move, that figure before the trial, an end date and a result. Code compares the figure at the end, and the lesson is kept or dropped. A lesson with no figure goes to the owner to keep or drop.

A lesson can change how the manager decides. It can't change what a cell's agents are told, because that is a rule of the factory. For that, the manager files an item like any other.

The manager also reads the Retro's follow-ups before they become issues. It joins those that repeat each other or an open item.

### When something goes wrong

- **The agent stops answering.** After 10 minutes on one event, code ends the call and resumes the session. After three in a row, it starts a new session from the brief. The Floor says so each time. **My call.**
- **The service is down.** The Floor shows since when. Items keep moving, and their questions wait for the owner, as they do today.
- **Claude's usage limit is reached.** The manager pauses with the cells. The 15-minute report carries on.
- **GitHub's limit is reached.** Its calls go through the shared tracker, `src/adapters/github/rate-limit.ts`.
- **The factory needs newer code.** The manager does what `watch-floor.mjs --restart` does today. It prepares the restart, waits for the cells, brings the checkout up to `main`, runs migrations, builds the web app, restarts the services and checks them. It restarts itself last. If a step fails, it stops there, keeps the factory from claiming items and tells the owner. A change that needs an install or the AppHost restarted by hand goes to the owner.

## Starting with a trial

**My call.** The manager first runs with every deciding tool in trial. It records what it would decide, and nothing changes. Its answer stays hidden until the owner has decided, so it can't sway them.

**What counts as a match.** For an approval, both chose the same thing. For an answer, the reasons for sending something back or a Flow decision, the owner marks the manager's version Agree or Disagree on the Floor. An unmarked one doesn't count.

**Whose decisions count.** Only the owner's. The watching session gets its own user before the trial, so its decisions stop being saved as the owner's. It stops deciding in a group once the manager takes that group over.

The owner turns on the manager's powers one group at a time:

1. **Flow.** Start now, priority, hold, stop run, re-queue, CI re-runs, drain, pause, resume, restarts, and filing or closing items.
2. **Items.** Scenario sign-offs and unlocks, questions, rewrites that change no rule, and feature change requests.
3. **Settings and merges.** Settings and PR approvals.
4. **Rules.** Rule changes. The owner turns this on once they say the three missing figures are in. Until then no rule changes without the owner, so the manager can't loosen a check.

The Floor suggests a group once at least 19 of the last 20 decisions in it match. The owner can turn a group off at any time.

## PR reviews, approvals and merges

**The owner decided.** The manager approves a PR with the owner's GitHub account, through the `/review-until-merged` skill, and merges it once it's approved.

This is how PRs merge today. The factory's own app reviews each PR in its `pr-review` stage. The watching session then runs the skill, whose reviewer reads the PR with fresh eyes, opens a thread for each finding and checks each fix. When nothing is open, it approves as the owner. The factory's app then merges, once GitHub reports the PR clean and every Definition of Done line is ticked (`mergeBlocker` in `src/watcher/merge.ts`). On 25 December the reviewer raised 8 findings on #1206 and 8 on #1195, and the factory fixed all of them first.

With the manager:

- The manager starts one reviewer for each PR that reaches InReview. It runs the skill in its own cell and holds no WIP slot, because the item is only waiting. **My call.**
- The skill's reviewer instructions move into the repo, so the cell and the owner's machine use the same text. **My call.**
- The cell never holds the owner's GitHub token. It runs code from the PR, so it sends its findings and its verdict to the manager's code, which posts them. That code approves only the commit the reviewer read. **My call.**
- The factory's app still does the merge, under the same checks as today.
- GitHub shows these approvals under the owner's name. The Floor shows each one as the manager's, with Reverse.

## Logs

The factory moves from Aspire 13.6.4 to 17.0.2. The worker, the API, the cell API, the BFF, the manager and the cells send their logs through OpenTelemetry, each line with its item, run and stage. The lines still print as they do now.

On a local machine, Aspire keeps them for its last 10 runs and any the owner pins, up to 100,000 log lines a run ([Aspire docs](https://aspire.dev/dashboard/data-persistence/)). On Azure they'll go to the Log Analytics workspace in `infra/main.bicep`, which keeps 30 days.

Decision data never depends on logs. It stays in Postgres.

## Changes to the factory's rules

Each item below quotes its own Before and After text.

- **Spec §2.** The manager orders the backlog and files items, which "Writing or ordering the backlog. The Product Owner keeps that." rules out today.
- **Spec §5.** Who can sign off scenarios, answer questions and approve rule changes.
- **Spec §6.** The second review, and the manager's approval with the owner's account. Today the spec keeps the factory's app from approving a PR, "which keeps an agent out of every human slot".
- **Spec §8.** The Floor's new section, the `manager` role and Reverse.
- **Spec §4, §10, §11 and §12.** The new service, how it fails, how it runs and its tables.

## The pieces, in order

1. Move to Aspire 17.0.2.
2. Send logs through OpenTelemetry.
3. Save every decision with its evidence and who made it, add Reverse, and give the watching session its own user.
4. Add collections, with the three missing figures and Discard.
5. Add the manager's section to the Floor, with live figures and the 15-minute report.
6. Add the `manager` service with its agent, brief and reading tools, in trial.
7. Build the Flow tools, restarts included, for the owner to turn on.
8. Build the Items tools.
9. Let the manager start the second PR review, in a cell.
10. Build the Settings and merges tools, and then the Rules tools.
11. Add the morning and evening reports.
12. Add lessons, and join the Retro's repeated follow-ups.

Pieces 1 to 5 help the owner before the agent exists. Piece 3 also starts the count of reversals.

## Left to the builder

- Table and column names, and the wording of the brief
- Whether the saved conversation uses the SDK's `sessionStore`, which is marked alpha in 0.3.318, or the transcript upload that cells use
- Which model and effort the agent runs at, as long as each call's tokens and cost are recorded

## What the owner answered

1. **PR approvals.** The manager approves PRs with the owner's account through `/review-until-merged`, and merges them once approved.
2. **The trial.** Yes, with 19 of the last 20 decisions as the mark for each group.
