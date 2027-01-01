// #1549: a GraphQL query answered from plain objects, the way GitHub answers one: with the fields the query selects and
// no others, and with an error for a field the object doesn't have. A lookup may so ask for whatever GitHub's schema
// offers in the shape it likes. A field that is a function is called with its arguments.
//
// It reads what the factory's queries use: one operation, fields with aliases and arguments, variables, and inline
// fragments. It reads no named fragments and no directives.

type Field = { alias: string; name: string; args: Record<string, unknown>; fields: Field[] | null; on?: string };

function parse(query: string, vars: Record<string, unknown>): { mutation: boolean; fields: Field[] } {
  const tokens = query.match(/\.\.\.|"(?:[^"\\]|\\.)*"|\$?[A-Za-z_]\w*|-?\d+|[{}()[\]:!=]/g) ?? [];
  let i = 0;
  const take = (want?: string): string => {
    const t = tokens[i++];
    if (t === undefined || (want !== undefined && t !== want)) throw new Error(`Parse error on ${JSON.stringify(t ?? "the end")}${want ? `, expected ${want}` : ""}`);
    return t;
  };
  const value = (): unknown => {
    const t = take();
    if (t === "{") return pairs("}");
    if (t === "[") {
      const list: unknown[] = [];
      while (tokens[i] !== "]") list.push(value());
      take("]");
      return list;
    }
    if (t.startsWith("$")) return vars[t.slice(1)];
    if (t.startsWith('"') || /^-?\d/.test(t)) return JSON.parse(t);
    return t === "true" ? true : t === "false" ? false : t === "null" ? null : t;
  };
  const pairs = (end: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    while (tokens[i] !== end) {
      const name = take();
      take(":");
      out[name] = value();
    }
    take(end);
    return out;
  };
  const selection = (): Field[] => {
    const out: Field[] = [];
    take("{");
    while (tokens[i] !== "}") {
      let name = take();
      if (name === "...") {
        take("on");
        const on = take();
        out.push({ alias: "", name: "", args: {}, on, fields: selection() });
        continue;
      }
      const alias = name;
      if (tokens[i] === ":") { take(":"); name = take(); }
      let args: Record<string, unknown> = {};
      if (tokens[i] === "(") { take("("); args = pairs(")"); }
      out.push({ alias, name, args, fields: tokens[i] === "{" ? selection() : null });
    }
    take("}");
    return out;
  };
  const mutation = tokens[0] === "mutation";
  while (i < tokens.length && tokens[i] !== "{") i++;
  return { mutation, fields: selection() };
}

function project(of: unknown, fields: Field[]): unknown {
  if (of === null || of === undefined) return null;
  if (Array.isArray(of)) return of.map((x) => project(x, fields));
  const from = of as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.on !== undefined) {
      if (from.__typename === f.on) Object.assign(out, project(from, f.fields!));
      continue;
    }
    if (!(f.name in from)) throw new Error(`Field '${f.name}' doesn't exist on type '${String(from.__typename ?? "Object")}'`);
    const held = from[f.name];
    const got = typeof held === "function" ? (held as (args: Record<string, unknown>) => unknown)(f.args) : held;
    if (f.fields === null && typeof got === "object" && got !== null) throw new Error(`Field '${f.name}' must have selections`);
    out[f.alias] = f.fields ? project(got, f.fields) : got;
  }
  return out;
}

/** True when the request's document is a mutation. */
export const isMutation = (query: string): boolean => /^\s*mutation\b/.test(query);

/** The answer's body: `data`, or GitHub's `errors` when the query asks for what isn't there. */
export function answerGraphql(query: string, vars: Record<string, unknown>, roots: { query: object; mutation: object }): { data?: unknown; errors?: { message: string }[] } {
  try {
    const { mutation, fields } = parse(query, vars);
    return { data: project(mutation ? roots.mutation : roots.query, fields) };
  } catch (e) {
    return { errors: [{ message: e instanceof Error ? e.message : String(e) }] };
  }
}

/** A connection over `list`, with the page its `first` or `last` asks for. */
export const connection = (list: unknown[]) => ({ first, last }: { first?: number; last?: number }) => {
  const nodes = first !== undefined ? list.slice(0, first) : last !== undefined ? list.slice(-last) : list;
  return {
    nodes, totalCount: list.length,
    pageInfo: { hasNextPage: first !== undefined && list.length > first, hasPreviousPage: first === undefined && last !== undefined && list.length > last, endCursor: null, startCursor: null },
  };
};
