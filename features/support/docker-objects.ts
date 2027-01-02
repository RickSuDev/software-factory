// A stand-in for the `docker` command that keeps containers and networks as Docker does (#1597), so a scenario can run
// the worker's own Docker commands in a cell or on CI without touching the machine's containers. Nothing runs in its
// containers. Like Docker, it:
//   - refuses a second container or network of the same name, and a container on a network that doesn't exist;
//   - refuses to remove a network while a running container is on it, and a running container without --force;
//   - removes a container started with --rm once it stops;
//   - takes a container by its name, its id or the start of its id.
// `rm --force` of a container that isn't there fails, as it does in older versions of Docker.
// A command, flag or template it doesn't know throws an error that says so, so nothing passes on a wrong guess.
import { randomBytes } from "node:crypto";
import type { Run } from "../../src/scheduler/launcher.ts";

export type DockerContainer = {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly env: Readonly<Record<string, string>>;
  readonly labels: Readonly<Record<string, string>>;
  readonly autoRemove: boolean;
  readonly restart: string;
  readonly networks: Set<string>;
  running: boolean;
};
export type DockerNetwork = { readonly id: string; readonly name: string; readonly internal: boolean; readonly labels: Readonly<Record<string, string>> };

export type DockerObjects = {
  /** Runs one `docker` command, resolving and rejecting as execFile does, with `stderr` on the error. */
  run: Run;
  /** Every container there is now, by id. */
  containers: Map<string, DockerContainer>;
  /** Every network there is now, by name. */
  networks: Map<string, DockerNetwork>;
};

/** What Docker says as it refuses a command. */
class Refused extends Error {}

const newId = () => randomBytes(32).toString("hex");
const pair = (s: string): [string, string] => {
  const at = s.indexOf("=");
  return at < 0 ? [s, ""] : [s.slice(0, at), s.slice(at + 1)];
};

/** The long name of each short flag, by command where commands differ. */
const SHORT: Record<string, string> = { "-d": "--detach", "-e": "--env", "-f": "--force", "-q": "--quiet", "-a": "--all", "-l": "--label", "-v": "--volumes", "-t": "--time" };
type Parsed = { flags: Map<string, string[]>; rest: string[] };

/** Reads `args`. `bare` names the flags that take no value and `valued` those that do. With `first`, flags end at the first word. */
function parse(args: string[], bare: string[], valued: string[], o: { first?: boolean; f?: string } = {}): Parsed {
  const flags = new Map<string, string[]>();
  const rest: string[] = [];
  const add = (k: string, v: string) => void flags.set(k, [...(flags.get(k) ?? []), v]);
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("-")) {
      if (o.first) return { flags, rest: args.slice(i) };
      rest.push(a);
      continue;
    }
    if (/^-[aqf]{2,}$/.test(a)) {
      args.splice(i, 1, ...a.slice(1).split("").map((c) => `-${c}`));
      i--;
      continue;
    }
    const [raw, inline] = a.startsWith("--") && a.includes("=") ? pair(a) : [a, undefined];
    const flag = raw === "-f" && o.f ? o.f : SHORT[raw] ?? raw;
    if (bare.includes(flag)) add(flag, inline ?? "true");
    else if (valued.includes(flag)) add(flag, inline ?? args[++i] ?? "");
    else throw new Error(`the stand-in for Docker (features/support/docker-objects.ts) doesn't know the flag ${raw} here: docker ${args.join(" ")}`);
  }
  return { flags, rest };
}

type Json = Record<string, unknown>;

/** Renders a Go template: field paths, `index`, `json`, `.Label "name"`, `len`, and `range` over a list or a map. */
function render(template: string, root: unknown): string {
  const parts = template.replaceAll("\\n", "\n").replaceAll("\\t", "\t").split(/(\{\{.*?\}\})/s);
  let at = 0;
  const value = (expr: string, dot: unknown, vars: Json): unknown => {
    const e = expr.trim();
    if (/^".*"$/.test(e)) return JSON.parse(e);
    const label = /^\.Label (".*")$/.exec(e);
    if (label) return ((dot as Json).labelMap as Json)[JSON.parse(label[1]!) as string];
    const call = /^(json|len) (.+)$/.exec(e);
    if (call) {
      const v = value(call[2]!, dot, vars);
      return call[1] === "json" ? JSON.stringify(v) : Object.keys(v as object).length;
    }
    const index = /^index (\S+) (\S+)$/.exec(e);
    if (index) return (value(index[1]!, dot, vars) as Json | undefined)?.[String(value(index[2]!, dot, vars))];
    const path = /^(\$\w*)?((?:\.\w+)*|\.)$/.exec(e);
    if (!path) throw new Error(`the stand-in for Docker (features/support/docker-objects.ts) can't read the template {{${e}}}`);
    let v = path[1] === undefined ? dot : path[1] === "$" ? root : vars[path[1]];
    for (const key of path[2]!.split(".").filter(Boolean)) {
      if (v === null || typeof v !== "object" || !(key in v)) throw new Refused(`template parsing error: can't evaluate field ${key} in {{${e}}}`);
      v = (v as Json)[key];
    }
    return v;
  };
  const block = (dot: unknown, vars: Json, nested: boolean): string => {
    let out = "";
    while (at < parts.length) {
      const part = parts[at++]!;
      if (!part.startsWith("{{")) {
        out += part;
        continue;
      }
      const expr = part.slice(2, -2).replace(/^-\s|\s-$/g, "").trim();
      if (expr === "end" && nested) return out;
      const range = /^range (?:(\$\w+)(?:\s*,\s*(\$\w+))?\s*:=\s*)?(.+)$/.exec(expr);
      if (!range) {
        const v = value(expr, dot, vars);
        out += v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
        continue;
      }
      const start = at;
      const entries = Object.entries((value(range[3]!, dot, vars) ?? {}) as object);
      for (const [k, v] of entries) {
        at = start;
        const own = range[2] ? { [range[1]!]: k, [range[2]]: v } : range[1] ? { [range[1]]: v } : {};
        out += block(v, { ...vars, ...own }, true);
      }
      // With nothing to go over, the body is read once for where it ends, and dropped.
      if (entries.length === 0) for (let depth = 1; depth > 0 && at < parts.length; at++) depth += /^\{\{-?\s*range /.test(parts[at]!) ? 1 : /^\{\{-?\s*end\s*-?\}\}$/.test(parts[at]!) ? -1 : 0;
    }
    return out;
  };
  return block(root, {}, false);
}

export function dockerObjects(): DockerObjects {
  const containers = new Map<string, DockerContainer>();
  const networks = new Map<string, DockerNetwork>();
  for (const name of ["bridge", "host", "none"]) networks.set(name, { id: newId(), name, internal: false, labels: {} });

  const findContainer = (ref: string) => [...containers.values()].find((c) => c.name === ref.replace(/^\//, "") || c.id.startsWith(ref));
  const container = (ref: string) => {
    const c = findContainer(ref);
    if (!c) throw new Refused(`Error response from daemon: No such container: ${ref}`);
    return c;
  };
  const findNetwork = (ref: string) => networks.get(ref) ?? [...networks.values()].find((n) => n.id.startsWith(ref));
  const network = (ref: string) => {
    const n = findNetwork(ref);
    if (!n) throw new Refused(`Error response from daemon: network ${ref} not found`);
    return n;
  };
  const on = (n: DockerNetwork) => [...containers.values()].filter((c) => c.running && c.networks.has(n.name));

  const containerView = (c: DockerContainer): Json => ({
    Id: c.id, Name: `/${c.name}`, State: { Running: c.running, Status: c.running ? "running" : "exited" },
    Config: { Image: c.image, Labels: c.labels, Env: Object.entries(c.env).map(([k, v]) => `${k}=${v}`) },
    HostConfig: { AutoRemove: c.autoRemove, RestartPolicy: { Name: c.restart } },
    NetworkSettings: { Networks: Object.fromEntries([...c.networks].map((n) => [n, { NetworkID: networks.get(n)?.id ?? "" }])) },
  });
  const networkView = (n: DockerNetwork): Json => ({
    Id: n.id, Name: n.name, Internal: n.internal, Labels: n.labels, Containers: Object.fromEntries(on(n).map((c) => [c.id, { Name: c.name }])),
  });

  const lines = (all: string[]) => all.map((l) => `${l}\n`).join("");
  const inspect = (views: Json[], format: string | undefined) => (format === undefined ? `${JSON.stringify(views)}\n` : lines(views.map((v) => render(format, v))));
  /** Whether every filter of `filters` holds: any one value of a name, id, network or status, and every label. */
  const kept = (filters: string[], checks: Record<string, (value: string) => boolean>) => {
    const byKey = Map.groupBy(filters.map(pair), ([k]) => k);
    return [...byKey].every(([key, values]) => {
      const check = checks[key];
      if (!check) throw new Error(`the stand-in for Docker (features/support/docker-objects.ts) doesn't know the filter ${key}`);
      return key === "label" ? values.every(([, v]) => check(v)) : values.some(([, v]) => check(v));
    });
  };
  const hasLabel = (labels: Readonly<Record<string, string>>) => (v: string) => {
    const [name, want] = pair(v);
    return name in labels && (!v.includes("=") || labels[name] === want);
  };
  /** Runs `one` for each of `refs`, as Docker does: a refusal doesn't keep it from the rest, and fails the command. */
  const each = (refs: string[], one: (ref: string) => void) => {
    const refused: string[] = [];
    for (const ref of refs) {
      try {
        one(ref);
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        refused.push(e.message);
      }
    }
    if (refused.length > 0) throw new Refused(refused.join("\n"));
    return lines(refs);
  };

  const stop = (c: DockerContainer) => {
    c.running = false;
    if (c.autoRemove) containers.delete(c.id);
  };

  const commands: Record<string, (args: string[]) => string> = {
    run(args) {
      const { flags, rest } = parse(args, ["--detach", "--rm", "--init"],
        ["--name", "--network", "--label", "--env", "--restart", "--entrypoint", "--cpus", "--memory", "--memory-swap", "--pids-limit", "--mount", "--add-host"], { first: true });
      const id = newId();
      const name = flags.get("--name")?.at(-1) ?? `stand-in-${id.slice(0, 12)}`;
      const taken = [...containers.values()].find((c) => c.name === name);
      if (taken) throw new Refused(`docker: Error response from daemon: Conflict. The container name "/${name}" is already in use by container "${taken.id}". You have to remove (or rename) that container to be able to reuse that name.`);
      const joined = (flags.get("--network") ?? ["bridge"]).map((n) => network(n).name);
      containers.set(id, {
        id, name, image: rest[0] ?? "", running: true, networks: new Set(joined),
        env: Object.fromEntries((flags.get("--env") ?? []).map(pair)), labels: Object.fromEntries((flags.get("--label") ?? []).map(pair)),
        autoRemove: flags.has("--rm"), restart: flags.get("--restart")?.at(-1) ?? "no",
      });
      return `${id}\n`;
    },
    rm(args) {
      const { flags, rest } = parse(args, ["--force", "--volumes"], []);
      return each(rest, (ref) => {
        const c = container(ref);
        if (c.running && !flags.has("--force")) throw new Refused(`Error response from daemon: cannot remove container "/${c.name}": container is running: stop the container before removing or force remove`);
        containers.delete(c.id);
      });
    },
    stop: (args) => each(parse(args, [], ["--time", "--timeout", "--signal"]).rest, (ref) => stop(container(ref))),
    kill: (args) => each(parse(args, [], ["--signal"]).rest, (ref) => {
      const c = container(ref);
      if (!c.running) throw new Refused(`Error response from daemon: cannot kill container: ${ref}: container ${c.id} is not running`);
      stop(c);
    }),
    ps(args) {
      const { flags } = parse(args, ["--all", "--quiet", "--no-trunc"], ["--filter", "--format"], { f: "--filter" });
      const id = (c: DockerContainer) => (flags.has("--no-trunc") ? c.id : c.id.slice(0, 12));
      const found = [...containers.values()].filter((c) => (c.running || flags.has("--all")) && kept(flags.get("--filter") ?? [], {
        name: (v) => new RegExp(v).test(c.name) || new RegExp(v).test(`/${c.name}`), id: (v) => c.id.startsWith(v), label: hasLabel(c.labels),
        network: (v) => { const n = findNetwork(v); return n !== undefined && c.networks.has(n.name); }, status: (v) => v === (c.running ? "running" : "exited"),
      }));
      const format = flags.get("--format")?.at(-1);
      if (flags.has("--quiet")) return lines(found.map(id));
      if (format === undefined) throw new Error("the stand-in for Docker (features/support/docker-objects.ts) prints no table: give docker ps --quiet or --format");
      return lines(found.map((c) => render(format, {
        ID: id(c), Names: c.name, Image: c.image, State: c.running ? "running" : "exited", Status: c.running ? "Up 1 minute" : "Exited (0)",
        Networks: [...c.networks].join(","), Labels: Object.entries(c.labels).map(([k, v]) => `${k}=${v}`).join(","), labelMap: c.labels,
      })));
    },
    inspect(args) {
      const { flags, rest } = parse(args, [], ["--format", "--type"], { f: "--format" });
      const type = flags.get("--type")?.at(-1);
      return inspect(rest.map((ref) => {
        const c = type === "network" ? undefined : findContainer(ref);
        if (c) return containerView(c);
        const n = type === "container" ? undefined : findNetwork(ref);
        if (n) return networkView(n);
        throw new Refused(`Error: No such ${type ?? "object"}: ${ref}`);
      }), flags.get("--format")?.at(-1));
    },
    "network create"(args) {
      const { flags, rest } = parse(args, ["--internal", "--attachable"], ["--label", "--driver"]);
      const name = rest[0] ?? "";
      if (networks.has(name)) throw new Refused(`Error response from daemon: network with name ${name} already exists`);
      const id = newId();
      networks.set(name, { id, name, internal: flags.has("--internal"), labels: Object.fromEntries((flags.get("--label") ?? []).map(pair)) });
      return `${id}\n`;
    },
    "network rm": (args) => each(parse(args, ["--force"], []).rest, (ref) => {
      const n = network(ref);
      const active = on(n);
      if (active.length > 0) throw new Refused(`Error response from daemon: error while removing network: network ${n.name} id ${n.id} has active endpoints`);
      networks.delete(n.name);
    }),
    "network inspect"(args) {
      const { flags, rest } = parse(args, ["--verbose"], ["--format"], { f: "--format" });
      return inspect(rest.map((ref) => networkView(network(ref))), flags.get("--format")?.at(-1));
    },
    "network connect"(args) {
      const [n, c] = parse(args, [], ["--alias"]).rest;
      container(c ?? "").networks.add(network(n ?? "").name);
      return "";
    },
    "network disconnect"(args) {
      const [ref, who] = parse(args, ["--force"], []).rest;
      const n = network(ref ?? "");
      const c = container(who ?? "");
      if (!c.networks.delete(n.name)) throw new Refused(`Error response from daemon: container ${c.id} is not connected to network ${n.name}`);
      return "";
    },
    "network ls"(args) {
      const { flags } = parse(args, ["--quiet", "--no-trunc"], ["--filter", "--format"], { f: "--filter" });
      const id = (n: DockerNetwork) => (flags.has("--no-trunc") ? n.id : n.id.slice(0, 12));
      const found = [...networks.values()].filter((n) => kept(flags.get("--filter") ?? [], { name: (v) => new RegExp(v).test(n.name), id: (v) => n.id.startsWith(v), label: hasLabel(n.labels) }));
      const format = flags.get("--format")?.at(-1);
      if (flags.has("--quiet")) return lines(found.map(id));
      if (format === undefined) throw new Error("the stand-in for Docker (features/support/docker-objects.ts) prints no table: give docker network ls --quiet or --format");
      return lines(found.map((n) => render(format, { ID: id(n), Name: n.name, Internal: n.internal, Labels: Object.entries(n.labels).map(([k, v]) => `${k}=${v}`).join(","), labelMap: n.labels })));
    },
  };
  commands["network remove"] = commands["network rm"]!;
  for (const name of ["run", "rm", "stop", "kill", "ps"]) commands[`container ${name}`] = commands[name]!;
  commands["container ls"] = commands.ps!;
  commands["container inspect"] = (args) => commands.inspect!(["--type", "container", ...args]);

  return {
    containers,
    networks,
    async run(file, args) {
      if (file !== "docker") throw new Error(`the stand-in for Docker (features/support/docker-objects.ts) was asked to run ${file}`);
      const words = args[0] === "network" || args[0] === "container" ? 2 : 1;
      const command = commands[args.slice(0, words).join(" ")];
      if (!command) throw new Error(`the stand-in for Docker (features/support/docker-objects.ts) doesn't know the command docker ${args.slice(0, words).join(" ")}`);
      try {
        return { stdout: command(args.slice(words)), stderr: "" };
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        throw Object.assign(new Error(`Command failed: docker ${args.join(" ")}\n${e.message}`), { code: 1, stdout: "", stderr: `${e.message}\n` });
      }
    },
  };
}
