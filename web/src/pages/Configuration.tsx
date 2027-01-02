// The Configuration page in the SPA (PBI 175), as today's in src/http/views.ts shows it: every runtime setting with its
// value as the factory's WIP policy holds it now, then every env-backed setting the API started with, read-only and
// each needing a restart. An operator gets a form beside each runtime setting they can change, asking for the change's
// reason too (PBI 176), and a button to clear an active usage pause (PBI 178); a viewer gets no form at all.
// #447: after them come the Workspaces, which an owner alone can change, and the Global settings, which hold none yet.
import type { FormEvent, ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ConfigSetting, ConfigurationProps, WorkspaceChange, WorkspaceShown, WorkspaceSource } from "../api.ts";
import { H2, Message } from "./parts.tsx";

export { submitSetting, submitWorkspace } from "../forms.ts";

/** Whether a usage pause holds new starts back at `at`: a time still to come. One that has passed is no pause (PBI 178). */
const pauseActive = (value: string | null, at: Date) => value !== null && Date.parse(value) > at.getTime();

function Value({ v }: { v: string | null }) {
  return v === null ? <span className="text-muted-foreground">not set</span> : <>{v}</>;
}

function Note({ s }: { s: ConfigSetting }) {
  return s.note ? <span className="ml-2 text-muted-foreground">{s.note}</span> : null;
}

/**
 * Hands a setting's form to `onChange` with the fields it sends, as today's page posts them: `setting`, `value`, empty
 * for a clear, and `reason`. The browser sends nothing itself.
 */
function submitted(onChange: ConfigurationProps["onChange"]) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const field = (name: string) => {
      const v = form.get(name);
      return typeof v === "string" ? v : "";
    };
    onChange?.(field("setting"), field("value"), field("reason"));
  };
}

function Change({ s, canOperate, at, onChange }: { s: ConfigSetting; canOperate: boolean; at: Date; onChange: ConfigurationProps["onChange"] }) {
  if (s.clearable && canOperate && pauseActive(s.value, at)) {
    return (
      <TableCell>
        <form className="flex flex-wrap items-center gap-2" onSubmit={submitted(onChange)}>
          <Input type="hidden" name="setting" value={s.key} />
          <Input type="hidden" name="value" value="" />
          <label htmlFor={`reason-${s.key}`}>Reason</label>
          <Input id={`reason-${s.key}`} name="reason" required className="w-48" />
          <Button type="submit" size="sm">Clear</Button>
        </form>
        <Note s={s} />
      </TableCell>
    );
  }
  if (!s.editable) return <TableCell className="text-muted-foreground">Set by the factory</TableCell>;
  if (!canOperate) return <TableCell><Note s={s} /></TableCell>;
  return (
    <TableCell>
      <form className="flex flex-wrap items-center gap-2" onSubmit={submitted(onChange)}>
        <Input type="hidden" name="setting" value={s.key} />
        <label htmlFor={`setting-${s.key}`}>New {s.label}</label>
        <Input id={`setting-${s.key}`} name="value" defaultValue={s.value ?? ""} className="w-32" />
        <label htmlFor={`reason-${s.key}`}>Reason</label>
        <Input id={`reason-${s.key}`} name="reason" required className="w-48" />
        <Button type="submit" size="sm">Change</Button>
      </form>
      <Note s={s} />
    </TableCell>
  );
}

function Head({ third }: { third: string }) {
  return (
    <TableHeader>
      <TableRow>{["Setting", "Value", third].map((h) => <TableHead key={h} scope="col">{h}</TableHead>)}</TableRow>
    </TableHeader>
  );
}

/** A Workspace's PBI source in words. "All labelled" names the factory's own opt-in label. */
const sourceLine = (s: WorkspaceSource) => (s.kind === "board" ? `Board: ${s.value}` : s.kind === "label" ? `Label: ${s.value}` : "All labelled: factory");

/** The change a Workspace's form holds, by its `data-change` and its fields as typed. */
export function workspaceChange(kind: string | undefined, field: (name: string) => string): WorkspaceChange {
  const workspace = field("workspace");
  const source = (): WorkspaceSource => {
    const source = field("source") as WorkspaceSource["kind"];
    return source === "all" ? { kind: source } : { kind: source, value: field("value") };
  };
  if (kind === "create") return { change: kind, name: field("name"), source: source() };
  if (kind === "rename") return { change: kind, workspace, name: field("name") };
  if (kind === "source") return { change: kind, workspace, source: source() };
  if (kind === "add-repo" || kind === "remove-repo") return { change: kind, workspace, repo: field("repo") };
  throw new Error(`no Workspace form makes the change "${kind}"`);
}

type OnWorkspace = ConfigurationProps["onWorkspace"];

/** One change's form. The browser sends nothing itself, and an empty field goes to the factory, whose message says what's wrong. */
function WorkspaceForm({ change, workspace, onWorkspace, children }: { change: WorkspaceChange["change"]; workspace?: string; onWorkspace: OnWorkspace; children: ReactNode }) {
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    onWorkspace?.(workspaceChange(e.currentTarget.dataset.change, (name) => {
      const v = form.get(name);
      return typeof v === "string" ? v : "";
    }));
  };
  return (
    <form data-change={change} className="my-1 flex flex-wrap items-center gap-2" onSubmit={onSubmit}>
      {workspace && <Input type="hidden" name="workspace" value={workspace} />}
      {children}
    </form>
  );
}

function SourceFields({ id, source }: { id: string; source?: WorkspaceSource }) {
  return (
    <>
      <label htmlFor={`source-${id}`}>PBI source</label>
      <select id={`source-${id}`} name="source" defaultValue={source?.kind ?? "board"} className="rounded-md border bg-background px-2 py-1 text-sm">
        <option value="board">Board</option>
        <option value="label">Label</option>
        <option value="all">All labelled</option>
      </select>
      <label htmlFor={`value-${id}`}>Board address or label</label>
      <Input id={`value-${id}`} name="value" defaultValue={source?.value ?? ""} className="w-64" />
    </>
  );
}

/** One Workspace. Its row is drawn again from scratch once its name or source changes, so its forms show what was saved. */
function WorkspaceRow({ w, canChange, onWorkspace }: { w: WorkspaceShown; canChange: boolean; onWorkspace: OnWorkspace }) {
  return (
    <TableRow data-workspace={w.id}>
      <TableHead scope="row">{w.name}</TableHead>
      <TableCell>{sourceLine(w.source)}</TableCell>
      <TableCell>
        {w.repos.length > 0
          ? (
            <ul>
              {w.repos.map((repo) => (
                <li key={repo}>
                  {repo}
                  {canChange && (
                    <WorkspaceForm change="remove-repo" workspace={w.id} onWorkspace={onWorkspace}>
                      <Input type="hidden" name="repo" value={repo} />
                      <Button type="submit" size="sm" variant="outline" aria-label={`Remove ${repo} from ${w.name}`}>Remove</Button>
                    </WorkspaceForm>
                  )}
                </li>
              ))}
            </ul>
          )
          : <span className="text-muted-foreground">No repo yet</span>}
      </TableCell>
      {canChange && (
        <TableCell>
          <WorkspaceForm change="rename" workspace={w.id} onWorkspace={onWorkspace}>
            <label htmlFor={`name-${w.id}`}>Name</label>
            <Input id={`name-${w.id}`} name="name" defaultValue={w.name} className="w-48" />
            <Button type="submit" size="sm">Rename</Button>
          </WorkspaceForm>
          <WorkspaceForm change="source" workspace={w.id} onWorkspace={onWorkspace}>
            <SourceFields id={w.id} source={w.source} />
            <Button type="submit" size="sm">Change source</Button>
          </WorkspaceForm>
          <WorkspaceForm change="add-repo" workspace={w.id} onWorkspace={onWorkspace}>
            <label htmlFor={`repo-${w.id}`}>Repo, as owner/name</label>
            <Input id={`repo-${w.id}`} name="repo" className="w-48" />
            <Button type="submit" size="sm">Add repo</Button>
          </WorkspaceForm>
        </TableCell>
      )}
    </TableRow>
  );
}

function Workspaces({ list, canChange, onWorkspace }: { list: WorkspaceShown[]; canChange: boolean; onWorkspace: OnWorkspace }) {
  return (
    <>
      <H2>Workspaces</H2>
      <p className="text-muted-foreground">
        Each Workspace takes PBIs from its repos by its PBI source: the issues on a board with the label factory, the issues with a label of its own, or every issue with the label factory. The next poll uses a change, with no restart.
      </p>
      {list.length === 0
        ? <p>There is no Workspace yet.</p>
        : (
          <Table>
            <TableHeader>
              <TableRow>{["Workspace", "PBI source", "Repos", ...(canChange ? ["Change"] : [])].map((h) => <TableHead key={h} scope="col">{h}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {list.map((w) => <WorkspaceRow key={`${w.id} ${w.name} ${sourceLine(w.source)} ${w.repos.join(" ")}`} w={w} canChange={canChange} onWorkspace={onWorkspace} />)}
            </TableBody>
          </Table>
        )}
      {canChange && (
        <WorkspaceForm key={list.map((w) => w.id).join(" ")} change="create" onWorkspace={onWorkspace}>
          <label htmlFor="name-new">New Workspace</label>
          <Input id="name-new" name="name" className="w-48" />
          <SourceFields id="new" />
          <Button type="submit" size="sm">Create</Button>
        </WorkspaceForm>
      )}
    </>
  );
}

export function Configuration({ data, message, notice, onChange, onWorkspace }: ConfigurationProps) {
  const at = data.at ? new Date(data.at) : new Date();
  return (
    <div>
      <h1 className="mb-3 text-2xl font-semibold">Configuration</h1>
      {notice && <Alert className="mb-3"><AlertDescription className="text-foreground">{notice}</AlertDescription></Alert>}
      <Message text={message} />
      <H2>Runtime settings</H2>
      <p className="text-muted-foreground">
        The factory's WIP policy, as it is now. A change takes effect on the scheduler's next turn, with no restart, unless its note says it does less.
      </p>
      <Table>
        <Head third={data.canOperate ? "Change" : "Notes"} />
        <TableBody>
          {data.runtime.map((s) => (
            <TableRow key={s.key}>
              <TableHead scope="row">{s.label}</TableHead>
              <TableCell><Value v={s.value} />{s.fromSop && <span className="text-muted-foreground"> · from the SOP</span>}</TableCell>
              <Change s={s} canOperate={data.canOperate} at={at} onChange={onChange} />
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <H2>Env-backed settings</H2>
      <p className="text-muted-foreground">
        What the API read from its environment at start. A change takes effect only when the factory restarts. Secrets never show here.
      </p>
      <Table>
        <Head third="Takes effect" />
        <TableBody>
          {data.env.map((s) => (
            <TableRow key={s.key}>
              <TableHead scope="row"><code>{s.label}</code></TableHead>
              <TableCell><Value v={s.value} /></TableCell>
              <TableCell>Needs a restart</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Workspaces list={data.workspaces ?? []} canChange={data.canChangeWorkspaces === true} onWorkspace={onWorkspace} />
      <H2>Global settings</H2>
      <p className="text-muted-foreground">There are no global settings yet.</p>
    </div>
  );
}
