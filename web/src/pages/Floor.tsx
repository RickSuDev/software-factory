// Floor in the SPA (redesign step 8b): the factory's banners, its two lists, "Waiting on you" and "Production Line"
// (PBI 430), and an operator's Controls, as today's Floor in src/http/views.ts shows them. Since step 8c (PBI 280) it
// also shows when the worker last ticked, with the count of outbox rows set aside beside it, and a "Scheduler not
// ticking" banner once that heartbeat is more than a minute old. Since PBI 337 it lists every Failed item under
// "Failed", with when and why it failed. Since #1623 a line under "Waiting on you" counts and links to the Not ready
// items on hold, which that list leaves out.
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CiFailure, ClaimKey, FloorData, FloorProps, MainBreak, PartOf, ProductionLineRow, WaitingOnYouRow } from "../api.ts";
import { failedLine, fileSize, localTime } from "../../../src/http/format.ts";
import { queuedState } from "../../../src/core/waiting-for-cell.ts";
import { drainDone } from "../drain-done.ts";
import { FLOOR_KINDS } from "../forms.ts";
import { runPath } from "../routes.ts";
import { age, blockedReason, drainLine, heartbeatLine, mainRedLead, overdueLine, recheckLine, restartLine, schedulerBanner } from "../lines.ts";
import { A, Banner, CostCell, DataCollectionBadge, Empty, H2, IssueRef, ItemName, Message, onSubmitWith, Standing, WaitsOnOwner } from "./parts.tsx";

export { submitFloorControls } from "../forms.ts";

const FACTORY_STATE: Record<string, string> = { pause: "Paused", kill: "Killed" };
const short = (sha: string) => sha.slice(0, 7);

/** A list of rows, or the note that says the list is empty. */
function List({ rows, empty }: { rows: ReactNode[]; empty: string }) {
  return rows.length ? <ol className="ml-6 list-decimal space-y-1">{rows}</ol> : <Empty>{empty}</Empty>;
}

/** A split child's "part of #N" (PBI 430), linking to its parent's Run detail. */
function PartOfLink({ p }: { p: PartOf | undefined }) {
  return p ? <> <span className="text-muted-foreground">part of <A href={runPath(p.id)}>#{p.external_id}</A></span></> : null;
}

/** What a row of "Waiting on you" waits on (PBI 430), in words. */
function WaitsOnYou({ w, zone }: { w: WaitingOnYouRow; zone: string }) {
  switch (w.why) {
    case "sign-off": return <>Waits on your sign-off.</>;
    case "question": return <>Waits on your answer to the question “{w.question ?? ""}”</>;
    case "review": return <>Waits on your review of its PR.</>;
    case "feature-change": return <WaitsOnOwner path={runPath(w.id)} />;
    case "not-ready": return <>Not ready. The readiness gate turned it down, failing:<ul className="ml-6 list-disc">{(w.failed ?? []).map((l, i) => <li key={i}>{l}</li>)}</ul></>;
    case "failed-on-main": return <>{recheckLine(w.rechecked ?? null, zone, false)}.</>;
    case "live-evidence": return <LiveEvidenceLine e={w.live_evidence} />;
  }
}

/** #1623: how many Not ready items are on hold, with a link to each one's Run detail. Without one there's no line. */
function OnHoldLine({ items }: { items: NonNullable<FloorData["notReadyOnHold"]> }) {
  if (items.length === 0) return null;
  return (
    <Empty>
      {items.length} Not ready {items.length === 1 ? "item is" : "items are"} on hold: {items.map((r, i) => <span key={r.id}>{i > 0 && ", "}<ItemName r={r} /></span>)}.
    </Empty>
  );
}

/** PBI 960: an Accepted item whose live evidence hasn't shown: the check, what the factory found and the commit it runs. */
function LiveEvidenceLine({ e }: { e: WaitingOnYouRow["live_evidence"] }) {
  if (!e) return <>Waits on its live evidence.</>;
  return <>Waits on its live evidence: the factory checks for {e.check}, running commit <code>{short(e.commit)}</code>. {e.found}</>;
}

/**
 * PBI 985: the poller passes the item's PR over while the cell's last Definition of Done check at its head failed a
 * line. Names the PR, each failed line with its text, and the head in full, since a later attempt's head replaces it.
 * When no check has run at the head, the run's newest check decides, and the row names the commit it ran at apart from
 * the head.
 */
function MergeWithheldLine({ m }: { m: NonNullable<WaitingOnYouRow["merge_withheld"]> }) {
  const one = m.lines.length === 1;
  const atHead = m.checkedSha === m.headSha;
  return (
    <>
      The factory won't merge PR #{m.prNumber} while Definition of Done {one ? "line" : "lines"} {m.lines.map((l) => l.line).join(", ")} {one ? "fails" : "fail"}{" "}
      {atHead
        ? <>at its head <code>{m.headSha}</code></>
        : <>at <code>{m.checkedSha}</code>, the last commit checked, while no check has run at its head <code>{m.headSha}</code></>}:
      <ul className="ml-6 list-disc">{m.lines.map((l) => <li key={l.line}>line {l.line} “{l.text}”{l.reason ? `: ${l.reason}` : ""}</li>)}</ul>
    </>
  );
}

/** "1 more item is queued." or "N more items are queued.", under Production Line. */
const moreQueued = (n: number) => `${n} more ${n === 1 ? "item is" : "items are"} queued.`;

/** A row of "Production Line" (PBI 430): In flight's columns for an InProgress item, its state and badges for a queued one. */
function LineRow({ r, now, k }: { r: ProductionLineRow; now: Date; k: ClaimKey | undefined }) {
  const busy = r.state === "InProgress";
  return (
    <TableRow>
      <TableCell className="whitespace-normal">
        <ItemName r={r} pr={r} /><PartOfLink p={r.partOf} />
        {r.badges.map((b) => <span key={b}> <Badge variant="secondary">{b}</Badge></span>)}
        {r.data_collection && <> <DataCollectionBadge /></>}
        <Standing k={k} waiting={r.claimable === true} dataCollection={r.data_collection === true} />
        {r.waitsOn.length > 0 && <> <span className="text-muted-foreground">{blockedReason(r.waitsOn)}</span></>}
        {r.ci_overdue && <> <span className="text-muted-foreground">{overdueLine(r.ci_overdue, now)}</span></>}
      </TableCell>
      <TableCell>{busy ? r.state : queuedState(r)}</TableCell>
      <TableCell>{busy ? (r.ci_failure ? <FixingCiStage f={r.ci_failure} /> : r.stage ?? "") : ""}</TableCell>
      <TableCell>{busy ? age(r.since, now) : ""}</TableCell>
      {busy ? <CostCell usd={r.cost} /> : <TableCell />}
      <TableCell className="text-muted-foreground whitespace-normal">{busy ? r.message ?? "" : ""}</TableCell>
    </TableRow>
  );
}

/** A failed check's name, linked to its run when its address is https, so a link a cell sent can't run script. */
export function CheckLink({ c }: { c: CiFailure["checks"][number] }) {
  return /^https:\/\//.test(c.url) ? <A href={c.url}>{c.name}</A> : <>{c.name}</>;
}

/** The Stage cell for an item fixing CI (PBI 292): the checks that failed and the commit, in place of "green". */
function FixingCiStage({ f }: { f: CiFailure }) {
  return (
    <>
      fixing CI{" "}
      <span className="text-muted-foreground">
        {f.checks.length ? f.checks.map((c, i) => <span key={i}>{i > 0 && ", "}<CheckLink c={c} /></span>) : "no check the factory could read"} failed on <code>{short(f.sha)}</code>
      </span>
    </>
  );
}

/** One break on main (PBI 255): the commit, the PR and item it came from, and what became of its bug item. */
function MainBreakLine({ r }: { r: MainBreak }) {
  if (r.charged === null) {
    return <li><code>{r.branch}</code> was already red at commit <code>{short(r.sha)}</code>, which the factory didn't merge, so it filed no bug item. Someone needs to fix <code>{r.branch}</code>.</li>;
  }
  const from = r.pr_number !== null ? <>PR #{r.pr_number} for item <IssueRef external_id={r.charged} repo={r.repo} /></> : <>item <IssueRef external_id={r.charged} repo={r.repo} /></>;
  const bug = r.bug_external_id === null
    ? <>The factory is filing its bug item.</>
    : (
      <>
        Its bug item {r.bug_id && r.bug_title ? <ItemName r={{ id: r.bug_id, title: r.bug_title, external_id: r.bug_external_id, repo: r.repo }} /> : <IssueRef external_id={r.bug_external_id} repo={r.repo} />}{" "}
        {r.bug_state === "Failed" ? `failed to make ${r.branch} pass, so ${r.branch} stays red until it's re-queued or someone fixes it` : "is claimed first"}.
      </>
    );
  return <li>Commit <code>{short(r.sha)}</code> broke <code>{r.branch}</code>, the merge of {from}. {bug}</li>;
}

/**
 * The API's time when it read the floor, against which the worker's heartbeat is aged: the worker's clock and the API's
 * are both servers', where the viewer's may run fast or slow. A floor without it falls back to the viewer's time.
 */
const serverNow = (f: FloorData, now: Date) => (f.at ? new Date(f.at) : now);

/** The factory's state and what needs attention, each as a banner, as today's Floor shows them. */
function Banners({ f, now, zone }: { f: FloorData; now: Date; zone: string }) {
  const stale = schedulerBanner(f.workerHeartbeat, serverNow(f, now));
  return (
    <>
      {stale && <Banner>{stale}</Banner>}
      {f.mainBreaks.length > 0 && (
        <Banner id="main-red">
          <p>{mainRedLead(f.mainBreaks)}</p>
          <ul className="ml-6 list-disc">{f.mainBreaks.map((r, i) => <MainBreakLine key={i} r={r} />)}</ul>
        </Banner>
      )}
      {f.factory.map((o, i) => o.kind === "drain"
        ? <Banner key={i} done={drainDone(f)}>{drainLine(o.reason, f.running)}</Banner>
        : FACTORY_STATE[o.kind] ? <Banner key={i}>{FACTORY_STATE[o.kind]}: {o.reason}</Banner> : null)}
      {f.runWaitsUntil && <Banner>No item starts until {localTime(new Date(f.runWaitsUntil), zone)}, when the run's wait ends.</Banner>}
      {f.restart && <Banner>{restartLine(f.restart)}</Banner>}
      {f.cellImage && (
        <p className="text-muted-foreground">
          The cell image was built from commit {f.cellImage.built ? <code>{short(f.cellImage.built)}</code> : "not known: it carries no commit label, as an image built from a checkout with uncommitted edits doesn't"}.
        </p>
      )}
      {f.cellImage?.restart && (
        <Banner>
          A restart is needed to pick up main's commit <code>{short(f.cellImage.restart)}</code>. It changes code the control plane or the worker runs, so the cell image isn't rebuilt until the factory restarts.
        </Banner>
      )}
      {f.baseFails.length > 0 && (
        <Banner id="base-fails">
          <p>The base fails in cells. These items wait on it, since their Definition of Done or their CI fails the same tests on the base commit. Fix the base, then answer each item's question.</p>
          <ul className="ml-6 list-disc">
            {f.baseFails.map((r) => (
              <li key={r.id}>
                <ItemName r={r} /> <span className="text-muted-foreground">at base commit {short(r.sha)}</span>
                <ul className="ml-6 list-disc">{r.tests.map((t) => <li key={t}>{t}</li>)}</ul>
              </li>
            ))}
          </ul>
        </Banner>
      )}
      {f.claudeToken?.banner && <Banner>{f.claudeToken.banner}</Banner>}
      {f.backups?.old && <Banner>The last good backup is more than 2 days old.</Banner>}
      {f.backups?.failed && <Banner>The last backup failed. It's tried again within an hour. The reason: {f.backups.failed}</Banner>}
    </>
  );
}

/** The worker's heartbeat and, beside it, the outbox rows the worker set aside after their tenth failed attempt. */
function WorkerLine({ f, now }: { f: FloorData; now: Date }) {
  if (f.workerHeartbeat === undefined && f.outboxSetAside === undefined) return null;
  return (
    <p className="text-muted-foreground">
      {f.workerHeartbeat !== undefined && <span>{heartbeatLine(f.workerHeartbeat, serverNow(f, now))}</span>}{" "}
      {f.outboxSetAside !== undefined && <span>Outbox rows set aside: {f.outboxSetAside}</span>}
    </p>
  );
}

/** #1732: when the last good backup finished and its size, or that there's none, or that backups are off. */
function BackupLine({ b, zone }: { b: FloorData["backups"]; zone: string }) {
  if (!b) return null;
  return (
    <p className="text-muted-foreground">
      {!b.on ? "Backups are off. Set the backup folder on the Configuration page to turn them on."
        : b.lastGood ? `Last good backup: ${localTime(new Date(b.lastGood.finishedAt), zone)}, ${fileSize(b.lastGood.size)}`
          : "No backup has been made yet."}
    </p>
  );
}

export function Floor({ data: f, now, zone, message, onSubmit, onReasonField, controlsKey }: FloorProps) {
  const st = (id: string) => <Standing k={f.keys[id]} />;
  return (
    <div>
      <h1 className="mb-3 text-2xl font-semibold">Floor</h1>
      <Message text={message} />
      <Banners f={f} now={now} zone={zone} />
      <WorkerLine f={f} now={now} />
      <BackupLine b={f.backups} zone={zone} />
      <p>
        {f.waitingCount} waiting. {f.openPrs ?? 0} of {f.capacity} open factory PRs.
      </p>
      <H2>Waiting on you</H2>
      <List empty="Nothing waits on you." rows={f.waitingOnYou.map((w) => (
        <li key={w.id}>
          <ItemName r={w} pr={w} /><PartOfLink p={w.partOf} /> <span className="text-muted-foreground">{w.state}{w.since ? `, waiting ${age(w.since, now)}` : ""}</span>
          {st(w.id)} <WaitsOnYou w={w} zone={zone} />
          {w.merge_withheld && <> <MergeWithheldLine m={w.merge_withheld} /></>}
        </li>
      ))} />
      <OnHoldLine items={f.notReadyOnHold ?? []} />
      <H2>Production Line</H2>
      {f.productionLine.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              {["Item", "State", "Stage", "In stage", "Cost", "Last agent message"].map((h) => <TableHead key={h} scope="col">{h}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {f.productionLine.map((r) => <LineRow key={r.id} r={r} now={now} k={f.keys[r.id]} />)}
          </TableBody>
        </Table>
      ) : <Empty>Nothing is in production.</Empty>}
      {f.productionMore > 0 && <Empty>{moreQueued(f.productionMore)}</Empty>}
      <H2>Failed</H2>
      <List empty="No item has failed." rows={(f.failed ?? []).map((r) => (
        <li key={r.id}>
          <ItemName r={r} pr={r} /><PartOfLink p={r.partOf} />{" "}
          <span className="text-muted-foreground">{failedLine(r.event, r.failed_at ? new Date(r.failed_at) : null, zone, r.stage ?? null)}</span>
        </li>
      ))} />
      {f.canOperate && (
        <>
          <H2>Controls</H2>
          <form key={controlsKey} aria-label="Controls" className="max-w-xl space-y-2" onSubmit={onSubmitWith("reason", onSubmit && ((b, v) => onSubmit("Controls", b, v)))}>
            <label htmlFor="floor-reason" className="block text-sm font-medium">Reason</label>
            <Input
              id="floor-reason" name="reason" required
              onFocus={(e) => onReasonField?.({ value: e.currentTarget.value, focused: true })}
              onChange={(e) => onReasonField?.({ value: e.currentTarget.value, focused: true })}
              onBlur={(e) => onReasonField?.({ value: e.currentTarget.value, focused: false })}
            />
            <p className="flex flex-wrap gap-2">
              {Object.keys(FLOOR_KINDS).map((b) => <Button key={b} type="submit" variant={b === "Kill switch" ? "destructive" : "outline"}>{b}</Button>)}
            </p>
          </form>
        </>
      )}
    </div>
  );
}
