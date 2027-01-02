// The activity log's rows as GET /v1/activity answers them (PBI 286): what today's /activity page shows, and nothing
// it hides. The rows come from src/api/reads.ts's `activity`.
import { isOperatorOnly, valueSeen } from "../http/configuration.ts";
import { withoutFolder } from "../store/backups.ts";
import { MOVES, type ActivityRow } from "./shapes.ts";

export type ActivityEvent = {
  at: string; external_id: string | null; repo: string | null; title: string | null; kind: string;
  from: string | null; to: string | null; event: string | null;
  /** Only a setting change carries who made it, the setting and why, as the page shows them. A priority change (#755) carries who made it. */
  actor?: string | null; setting?: string | null; reason?: string | null;
  /** #1404: a setting change that cleared the coding model. */
  cleared?: boolean;
};

/**
 * Each row as the page shows it. A move (transition, override or SOP move) keeps its from and to, and a transition its
 * event. A setting change keeps its from, to, actor, setting and reason, and a priority change its from, to and actor. Any other kind carries no states.
 * Only an operator sees the backup folder's path (#1732): for anyone else it's out of the from, the to and the reason.
 */
export function activityLog(rows: ActivityRow[], canOperate: boolean): ActivityEvent[] {
  return rows.map((r) => {
    const row = { at: r.at.toISOString(), external_id: r.external_id, repo: r.repo, title: r.title, kind: r.kind };
    if (r.kind === "setting") {
      const setting = r.setting ?? "";
      const seen = (v: string | null) => valueSeen(setting, v, canOperate);
      const paths = !canOperate && isOperatorOnly(setting) ? [r.from, r.to].filter((p) => p !== null) : [];
      const reason = r.reason ? paths.sort((a, b) => b.length - a.length).reduce(withoutFolder, r.reason) : null;
      return { ...row, from: seen(r.from), to: seen(r.to), event: null, actor: r.actor ?? null, setting: r.setting ?? null, reason, ...(r.cleared ? { cleared: true } : {}) };
    }
    if (r.kind === "priority") return { ...row, from: r.from, to: r.to, event: null, actor: r.actor ?? null };
    const move = MOVES.has(r.kind);
    return { ...row, from: move ? r.from : null, to: move ? r.to : null, event: r.kind === "transition" ? r.event : null };
  });
}
