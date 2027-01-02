# Phase 0 runbook

How to run the factory day to day, and the record of what Phase 0 proved. ["Getting started" in the README](../../../README.md#getting-started) covers installing it, `aspire run`, the secrets it asks for and signing in.

## Controls

Floor has Pause, Drain, Resume, Prepare restart and the kill switch. An item's page has Hold, Stop the run and Re-queue. Each one asks for a reason.

| To do this | Press | What happens |
|---|---|---|
| Stop taking new work, and let running stages finish | Drain | Each cell ends at its next stage boundary. Press Resume to go on |
| Stop at once, for a short while | Pause | Each cell stops in the middle of its stage and nothing new starts. After Resume, an item that was running can wait up to 5 minutes for its old claim to run out, then starts that stage again |
| Stop everything in an emergency | Kill switch | The worker stops every cell itself, without waiting for the cell to answer. Resume ends it, with the same wait as Pause |
| Stop one item | Stop the run | Its cell stops, and the item goes to Failed and on hold. Its branch and PR stay. Re-queue carries on with the same run, and uses up the item's hold and Start now |
| Keep one item from starting | Hold | It stays on hold until you release it |
| Load merged code the services run | Prepare restart | Cells end at their next stage boundary, then you restart the services. Floor asks for this when `main` needs it |

Drain, Pause and the kill switch stay on through a restart of the factory until someone presses Resume. Only Prepare restart ends by itself when the worker starts.

### Tested live on 2027-01-01

Pressed through the dashboard's own route on the running factory, each one a few seconds into a stage. The time is from the press until the container had stopped, or until the item was Queued again. All times are UTC.

| Control | Pressed | On | Took | Limit |
|---|---|---|---|---|
| Pause | 10:15:59 | #717, address | 15.4 s | 30 s |
| Stop the run | 10:22:10 | #1674, pr-review | 8.3 s | 30 s |
| Re-queue | 10:22:19 | #1674 | 25.8 s | 30 s |
| Kill switch | 10:23:06 | #717, address | 12.2 s | 60 s |

No cell ran during the pause or the kill switch, checked 45 seconds after each cell had stopped. The factory took up work again after both.

Drain and Hold were checked against the factory's own records instead. Across 92 drains and 137 holds since 2026-11-13, no item was claimed more than 30 seconds into a drain, and no held item was claimed more than 30 seconds after its hold.

## Replace a key or token

1. Press Prepare restart on Floor, and wait until no item is running.
2. Press Ctrl+C on `aspire run`.
3. Run `pwsh scripts/set-local-secrets.ps1`. It asks for each value in turn, and Enter keeps the current one.
4. Run `aspire run` again. The factory takes work again by itself.

Clear the clipboard and its history after pasting a token.

- **The GitHub App's key.** Generate a new private key on the App's settings page, save the `.pem`, and give its path at `github-app-key-path`. Delete the old key on the same page once the factory has started.
- **The Claude token.** Run `claude setup-token`, then enter the token at `claude-oauth-token` and today's date at `claude-token-created-at`, which drives the expiry banner.
- **The board token.** It's your `gh` token, so it changes when you sign in to `gh` again. Sign in with `gh auth login -s project`, since a token without that scope can't reach the board. Then run `gh auth token | Set-Clipboard` and paste it at `github-project-token`.
- **Withdrawing the board token.** In GitHub, open Settings > Applications > Authorized OAuth Apps and revoke GitHub CLI. That signs `gh` out on every machine.

## Back up the factory, and restore a backup

On the Configuration page, set the backup folder to the full path of a folder that OneDrive uploads, on the machine the factory runs on. The folder must be there already. Once a day the factory then writes one file there, such as `factory-backup-20270302T030000Z.gz`, with its database and the files in its blob storage. It keeps the newest 7 and deletes only files it wrote. After a restore, newer backups than the restored one stay there too, until you [delete them by hand](#which-backup-files-the-factory-deletes-after-a-restore). Floor shows when the last good backup finished and its size, and warns when one failed or the last good one is more than 2 days old.

The factory can't tell whether OneDrive has uploaded a backup. It reports only that the file was written, so look at OneDrive's own status now and then.

**A backup isn't encrypted.** Anyone who can open the folder can read it. It holds every cell's transcript and report, each user's email address, GitHub login and sign-in subject, and every answer, decision and setting. So choose a folder that only you can open, not one that is shared or that an employer can read.

The folder can't be inside the factory's own checkout, whose repo is public. Only an operator sees its path on the dashboard.

A backup that was cut short or lost doesn't count towards the newest 7, and the factory never deletes a file whose size isn't the one it wrote.

### What a backup doesn't hold

- Sign-in sessions aren't in a backup, so everyone signs in again after a restore.
- Keycloak's own data isn't in a backup. Keycloak loads its accounts from `aspire-apphost/keycloak/factory-realm.json` on every start, so copy any account you added there to the new machine.
- The secrets Aspire holds aren't in a backup. Set them again on a new machine, as listed below.

### Restore

The command fills an empty database and empty blob storage. It stops with an error, and changes nothing, when the database holds an item, the blob storage holds a file, or the backup isn't whole. It also stops with an error when the blob storage leaves a call unanswered for 10 minutes. If only one of the two data volumes was lost, the other still holds data, so remove that volume too before you start. Keep a copy of it until the restore has worked.

1. On a new machine, follow ["Getting started" in the README](../../../README.md#getting-started) up to the first start, and let OneDrive download the backup.
2. Move `config/sources.yml` out of the checkout, so the factory reads no board and its new database holds no item.
3. Run `aspire run`, and set these again when it asks, or with `pwsh scripts/set-local-secrets.ps1`:
   - `claude-oauth-token`, with its date at `claude-token-created-at`.
   - `claude-api-key`, if the factory had one.
   - `github-project-token`.
   - `cell-secret`, a new random value.
   - `github-webhook-secret`, a new random value, or the one GitHub's webhook was given if it reaches the factory.
   - `bff-session-key`, a new random value of 32 bytes in base64.
   - `oidc-client-secret`, only for a published factory. `aspire run` doesn't ask for it.
   - `github-app-key-path`, `github-app-id` and `dev-login`, which aren't secrets.
4. Once `migrate` has finished, stop `worker`, `api`, `cell-api` and `bff` in the Aspire dashboard. Leave Postgres and the storage running.
5. In the Aspire dashboard, open the `worker` resource and copy its `FACTORY_DB_URI` and `FACTORY_BLOB`. Set both as environment variables in a new terminal, in the checkout. They can change with each start, so copy them from this one.
6. Run the restore command with the backup's file name and its folder:

   ```
   npm run restore -- factory-backup-20270302T030000Z.gz --folder "<backup folder>"
   ```

7. Press Ctrl+C on `aspire run`, put `config/sources.yml` back, and run `aspire run` again. Its migrate brings an older backup's database up to date.
8. Sign in, and set the backup folder on the Configuration page again if its path is another one on this machine.

If the restore was cut off before it ended, such as by Ctrl+C, a closed terminal or a power cut, or it said that the blob storage may still hold files, the database is still empty but the blob storage may hold some of the files. The next try then stops, because the blob storage already holds files. Press Ctrl+C on `aspire run`, remove the new storage volume (`docker volume ls` lists it), and run `aspire run` again. Then go on from step 4, with the new `FACTORY_BLOB`. Check that it's the new machine's volume, or the one made for this restore, before you remove it.

An item that was running when the backup was taken starts its stage again once its old claim has run out.

#### Which backup files the factory deletes after a restore

The restore command prints two lists when they apply:

- **Backups the factory takes over.** When the folder the backups were written to is gone, such as on a new machine, the factory counts the ones it knows of in `--folder` as its own, as long as each has the size it was written with. It deletes each once it's past the newest 7, even if `--folder` is an archive of yours. Copy any you want to keep to another folder. While the old folder is still there, the factory takes nothing over.
- **Backup files the factory has no record of.** These include every backup made after the one you restored, and may include copies of your own. The factory never deletes them, so they stay beside the newest 7. Delete the ones you don't need by hand.

## Users

Phase 0 has one user, the local realm's `owner`, and nobody has added a second. The dashboard has no form for it. From the code, these are the steps:

1. In `aspire-apphost/keycloak/factory-realm.json`, add the account to `users` with an `id` you choose, a new UUID. Keycloak loads its accounts from that file on every start, so an account with no `id` would get a different one each time and lose its access. Put it after `owner`, because the factory makes the first account with an `id` and a password its owner.
2. Start the factory again and sign in to the dashboard as `owner`.
3. In that page's browser console, send the user to the API. `role` is `viewer`, `operator` or `owner`, and `product_owner: true` lets the person sign off scenarios. `github_login` is optional.

```js
await fetch("/bff/v1/users", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ issuer: "http://localhost:7430/realms/factory", subject: "<the id>", role: "viewer", github_login: "<login>" }),
})
```

## How Phase 0 ended

Spec §13 gives the exit conditions. Running in Azure moved to Phase 4 on 2027-01-01, by the owner's decision.

| Condition | Result on 2027-01-01 |
|---|---|
| One item from the board to Done under `aspire run` | #105, on 2026-11-07, described below |
| 10 factory PRs merged, each approved by a person | Met, with 395 merged. The first 24 were approved and merged from the owner's account, before the factory merged PRs itself. Claude reviewer sessions that the owner started also approve through that account, and GitHub doesn't show which approvals were theirs |
| Cost per item measured | $5,068 at API rates for the 395 items behind those PRs: a median of $9.86, and $22.41 at the 90th percentile |
| The owner agrees with the shadow tiers | Yes, on a random sample of 15 of 393 tiered PRs |

The sample held 5 High, 6 Medium and 4 Low PRs. The owner agreed with 13 tiers and changed two:

- **#283, PR #436.** Medium, should be High. It added a service that holds the GitHub App's credentials, and the classifier saw only part of its diff (#1634).
- **#695, PR #1201.** Medium, should be Low. It touched only test helpers.

Of all 39 Low PRs, 31 changed only tests and docs. Two of the others changed the proxy that limits what a cell can reach, harmlessly, which is why #1692 asks for a list of this repo's sensitive paths. It should ship before Phase 1 lets a Low PR merge with no person.

## Live runs

### #105, the first live item

The first PBI the factory took from its board and built itself, end to end, on 2026-11-07. All times are UTC.

- **Item.** [#105](https://github.com/ricksu978/software-factory/issues/105), "An activity log, so the owner can see what the factory is doing".
- **Run.** `3cd20dfc-5747-499a-903f-2eb2d55ac318`, on branch `factory/pbi-105-r1`. The id is the folder that holds the run's transcripts, `transcripts/<runId>/` (plan Task 12, `POST /upload-url`).
- **PR.** [#108](https://github.com/ricksu978/software-factory/pull/108), merged at 23:30 as `1a4a355`. The item reached Done at 23:35, once CI on `main` passed.
- **Cost.** $8.38 on `claude-opus-5-5`, from the dashboard's `/phase0` report. $3.65 of it went on attempts that failed or had to run again: Specify's first ($0.3687), the first self-review ($1.2640), the first open-pr ($0.4237), and the Green rerun ($1.0985) and second self-review ($0.4938) that open-pr's failure forced. Those are the stage costs from #105's Run detail, to four places, and they sum to $3.6487.
- **Shadow tier.** Medium.

| Time | What happened |
|---|---|
| 08:50 | Labelled `factory` |
| 08:52 | Passed readiness, and a cell started |
| 08:55 | Scenarios posted for sign-off: 14 written, 16 run with one outline's three examples |
| 09:02 | Signed off in Run detail, and Red started |
| 09:37 | Green committed |
| 10:30 | Blocked: "Self-review didn't approve in 5 rounds" |
| 11:47 | Answered, after the first fix below, and the run resumed |
| 16:23 | While this machine couldn't resolve `api.github.com`, the item was claimed again and its new cell exited without its context |
| 16:30 | Another cell resumed the run, the fifth since 08:52 |
| 16:33 | PR opened |
| 23:35 | Done, and the board's Auto-close workflow closed the issue a second later |

Four problems came out of the run.

- **Self-review needed the exact word.** The reviewer ended five clean rounds with `OPEN: 0`, and the engine approved only on `APPROVED`. Fixed in [#106](https://github.com/ricksu978/software-factory/pull/106).
- **A fresh clone had no dependencies.** The cell that resumed after the answer ran open-pr's `dod.md` check with nothing installed and exited 127, which forced the Green rerun and second self-review above. [#95](https://github.com/ricksu978/software-factory/issues/95)'s Specify failed the same way. An optional `commands.setup` in repo config, run before any stage, fixed it in [#109](https://github.com/ricksu978/software-factory/pull/109).
- **No network meant no context.** The cell API builds a cell's context from GitHub, so a cell started while `api.github.com` didn't resolve exited at once. The factory claimed the item again once GitHub answered, and needed nobody.
- **The board closed the issue itself.** The Project's "Auto-close issue" workflow was still on, so it closed #105 the moment the factory set its status to Done. GitHub records the owner, `ricksu978`, as the closer, not the factory's App. Plan Task 18 Step 2 has the factory own the board, and the owner turned the workflow off on 2026-11-08.
