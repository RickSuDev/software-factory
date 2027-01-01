// PBI 1566: the stand-in `gh` that features/steps/pbi-1566.steps.ts puts first on the watch-floor command's PATH, for
// the scenarios of #1566 and #1648. It never reaches GitHub. PBI1566_DIR names a directory that holds:
// - board.json, a Board: the entries in listing order, the priority issue 7 goes on showing whatever the edits, and the
//   entry whose page of a board query fails;
// - calls.ndjson, where each call is written as one JSON line, a Call, before it's answered.
// It answers the calls a priority change can need, in gh's own shapes, and refuses any other with an error:
//   gh project item-list 4 --owner ricksu978 --format json [-L n]    30 entries unless -L asks for more
//   gh project field-list 4 --owner ricksu978 --format json [-L n]
//   gh project view 4 --owner ricksu978 --format json
//   gh project item-edit, naming the entry with --id, and the field and option by name (--field, --value) or by id
//     (--project-id, --field-id, --single-select-option-id)
//   gh api graphql [--paginate [--slurp]] with -f and -F fields, reading one entry through node(id:), or the board, its
//     fields and its entries through user(login:), repositoryOwner(login:) or node(id:). As on GitHub, a page of
//     entries needs `first`, 1 to 100, and the entries after it need `after`, the page's endCursor. A call's `pages`
//     records each page asked for, one that fails included.
// An item-edit that names the entry by --url fails, as gh does: it can't find the entry that way.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { answerGraphql } from "./pbi-1549-graphql.ts";

export type Entry = { issue: number; entry: string; priority: string | null };
/** `failing` names an entry by its place in the listing, from 0. A page that holds it fails with the error. */
export type Board = { entries: Entry[]; stuck?: { priority: string | null }; failing?: { at: number; error: string } };
/** A page of the board's entries, from the place `from` up to but not including `to`. */
export type Page = { from: number; to: number };
export type Call = { args: string[]; edit?: { entry: string; field: string; option: string }; pages?: Page[] };

const PROJECT = "PVT_board4";
const PRIORITY = "PVTSSF_priority";
const OPTIONS = ["1", "2", "3", "4", "5"].map((name) => ({ id: `option-${name}`, name }));

function refuse(message: string): never {
  console.error(message);
  process.exit(1);
}

/** The fields of a `gh api graphql` call. -F reads a number, true, false or null as one; -f keeps the text. */
function graphqlCall(rest: string[]): { query: string; vars: Record<string, unknown>; paginate: boolean; slurp: boolean } {
  const { tokens, values } = parseArgs({
    args: rest, tokens: true,
    options: {
      "raw-field": { type: "string", short: "f", multiple: true }, field: { type: "string", short: "F", multiple: true },
      paginate: { type: "boolean" }, slurp: { type: "boolean" },
    },
  });
  const vars: Record<string, unknown> = {};
  for (const t of tokens) {
    if (t.kind !== "option" || t.value === undefined) continue;
    const at = t.value.indexOf("=");
    if (at < 0) throw new Error(`field ${JSON.stringify(t.value)} requires a value separated by an '=' sign`);
    const text = t.value.slice(at + 1);
    if (t.name === "field" && text.startsWith("@")) throw new Error("the stand-in gh reads no field from a file");
    vars[t.value.slice(0, at)] = t.name === "field" && /^(-?\d+|true|false|null)$/.test(text) ? JSON.parse(text) : text;
  }
  const { query, ...variables } = vars;
  if (values.slurp && !values.paginate) throw new Error("`--slurp` requires `--paginate`");
  return { query: String(query ?? ""), vars: variables, paginate: values.paginate ?? false, slurp: values.slurp ?? false };
}

/** What a board query can read: the board by its owner or ID, and one entry by its ID. Each page asked for goes to `pages`. */
function schema(board: Board, pages: Page[]): object {
  const priorityField = { __typename: "ProjectV2SingleSelectField", id: PRIORITY, name: "Priority", dataType: "SINGLE_SELECT", options: OPTIONS };
  const item = (e: Entry) => {
    const option = OPTIONS.find((o) => o.name === e.priority);
    return {
      __typename: "ProjectV2Item", id: e.entry, type: "ISSUE", isArchived: false,
      content: {
        __typename: "Issue", number: e.issue, title: `issue number ${e.issue}`, body: "", state: "OPEN", closed: false,
        url: `https://github.com/RickSuDev/software-factory/issues/${e.issue}`,
        repository: { __typename: "Repository", name: "software-factory", nameWithOwner: "RickSuDev/software-factory", owner: { __typename: "Organization", login: "RickSuDev" } },
      },
      fieldValueByName: ({ name }: { name?: unknown }) =>
        name === "Priority" && option ? { __typename: "ProjectV2ItemFieldSingleSelectValue", name: option.name, optionId: option.id, field: priorityField } : null,
    };
  };
  const items = ({ first, after, ...others }: Record<string, unknown>) => {
    const other = Object.keys(others)[0];
    if (other) throw new Error(`the stand-in gh's \`items\` connection takes no argument '${other}'`);
    if (first === undefined || first === null) throw new Error("You must provide a `first` or `last` value to properly paginate the `items` connection.");
    if (!Number.isInteger(first) || Number(first) < 1) throw new Error(`\`first\` on the \`items\` connection must be a whole number above zero, not ${JSON.stringify(first)}`);
    if (Number(first) > 100) throw new Error(`Requesting ${first} records on the \`items\` connection exceeds the \`first\` limit of 100 records.`);
    const cursor = after === undefined || after === null ? "cursor-0" : after;
    const from = Number(/^cursor-(\d+)$/.exec(String(cursor))?.[1] ?? NaN);
    if (Number.isNaN(from)) throw new Error(`\`${String(after)}\` does not appear to be a valid cursor.`);
    const to = Math.min(from + Number(first), board.entries.length);
    pages.push({ from, to });
    if (board.failing && board.failing.at >= from && board.failing.at < to) throw new Error(board.failing.error);
    const nodes = board.entries.slice(from, to).map(item);
    return {
      __typename: "ProjectV2ItemConnection", nodes, totalCount: board.entries.length,
      edges: nodes.map((node, i) => ({ node, cursor: `cursor-${from + i + 1}` })),
      pageInfo: {
        hasNextPage: to < board.entries.length, hasPreviousPage: from > 0,
        startCursor: nodes.length ? `cursor-${from + 1}` : null, endCursor: nodes.length ? `cursor-${to}` : null,
      },
    };
  };
  const project = {
    __typename: "ProjectV2", id: PROJECT, number: 4, title: "Software Factory Project", items,
    field: ({ name }: { name?: unknown }) => (name === "Priority" ? priorityField : null),
    fields: () => ({ nodes: [{ __typename: "ProjectV2Field", id: "PVTF_title", name: "Title", dataType: "TITLE" }, priorityField], totalCount: 2 }),
  };
  const owner = ({ login }: { login?: unknown }) => {
    if (login !== "ricksu978") throw new Error(`Could not resolve to a User with the login of '${String(login)}'.`);
    return {
      __typename: "User", login,
      projectV2: ({ number }: { number?: unknown }) => {
        if (typeof number !== "number") throw new Error(`projectV2's number is an Int!, not ${JSON.stringify(number)}`);
        if (number !== 4) throw new Error(`Could not resolve to a ProjectV2 with the number ${number}.`);
        return project;
      },
    };
  };
  const node = ({ id }: { id?: unknown }) => {
    if (id === PROJECT) return project;
    const e = board.entries.find((x) => x.entry === id);
    if (!e) throw new Error(`Could not resolve to a node with the global id of '${String(id)}'.`);
    return item(e);
  };
  return { user: owner, repositoryOwner: owner, node };
}

type PageInfo = { hasNextPage?: boolean; endCursor?: string | null };

/** The first pageInfo in an answer, which `gh api graphql --paginate` takes the next page from. */
function pageInfo(of: unknown): PageInfo | undefined {
  if (typeof of !== "object" || of === null) return undefined;
  if ("pageInfo" in of) return of.pageInfo as PageInfo;
  for (const x of Object.values(of)) {
    const found = pageInfo(x);
    if (found) return found;
  }
  return undefined;
}

/** Answers `gh api graphql`: what it prints, and GitHub's error when a page has one, after the pages before it. */
function graphql(rest: string[], board: Board, pages: Page[]): { out: string; error?: string } {
  const { query, vars, paginate, slurp } = graphqlCall(rest);
  if (!query || /\bmutation\b/.test(query)) throw new Error("the stand-in gh answers no such GraphQL query");
  const roots = { query: schema(board, pages), mutation: {} };
  const bodies: string[] = [];
  const out = () => (slurp ? `[${bodies.join(",")}]` : bodies.join(""));
  for (;;) {
    const body = answerGraphql(query, vars, roots);
    bodies.push(JSON.stringify(body));
    if (body.errors) return { out: out(), error: `gh: ${body.errors.map((e) => e.message).join("\n")}` };
    const next = paginate ? pageInfo(body.data) : undefined;
    if (!next?.hasNextPage || !next.endCursor) return { out: out() };
    if (vars["endCursor"] === next.endCursor) throw new Error("the stand-in gh got the same page twice: --paginate needs a query that passes $endCursor to `after`");
    vars["endCursor"] = next.endCursor;
  }
}

function main(): void {
  const dir = process.env["PBI1566_DIR"];
  if (!dir) refuse("the stand-in gh needs PBI1566_DIR");
  const args = process.argv.slice(2);
  const call: Call = { args };
  const record = () => appendFileSync(join(dir, "calls.ndjson"), JSON.stringify(call) + "\n");
  const fail = (message: string): never => { record(); return refuse(message); };
  const boardFile = join(dir, "board.json");
  const board = JSON.parse(readFileSync(boardFile, "utf8")) as Board;

  const [group, command, ...rest] = args;
  if (group === "api" && command === "graphql") {
    const pages: Page[] = [];
    let answer: { out: string; error?: string };
    try {
      answer = graphql(rest, board, pages);
    } catch (e) {
      answer = { out: "", error: (e as Error).message };
    }
    if (pages.length) call.pages = pages;
    record();
    if (answer.out) console.log(answer.out);
    if (answer.error !== undefined) {
      console.error(answer.error);
      process.exitCode = 1; // process.exit could cut a long answer short
    }
    return;
  }
  if (group !== "project") fail(`the stand-in gh has no command "${args.join(" ")}"`);

  let parsed;
  try {
    parsed = parseArgs({
      args: rest, allowPositionals: true,
      options: {
        owner: { type: "string" }, format: { type: "string" }, limit: { type: "string", short: "L" }, id: { type: "string" }, url: { type: "string" },
        field: { type: "string" }, value: { type: "string" }, "project-id": { type: "string" }, "field-id": { type: "string" },
        "single-select-option-id": { type: "string" },
      },
    });
  } catch (e) {
    return fail(`the stand-in gh can't read the call: ${(e as Error).message}`);
  }
  const { values: v, positionals } = parsed;
  const onBoard = () => { if (positionals[0] !== "4" || v.owner !== "ricksu978") fail(`no project ${positionals[0]} for owner ${v.owner}`); };
  const limit = v.limit === undefined ? 30 : Number(v.limit);
  if (!Number.isInteger(limit) || limit < 1) fail(`invalid limit: ${v.limit}`);

  if (command === "item-edit") {
    if (v.url !== undefined) fail(`no item found for ${v.url}`);
    if (v.id === undefined) fail("item-edit needs --id");
    if (v["project-id"] === undefined) onBoard();
    else if (v["project-id"] !== PROJECT) fail(`no project ${v["project-id"]}`);
    if (v.field !== "Priority" && v["field-id"] !== PRIORITY) fail(`no field ${v.field ?? v["field-id"]}`);
    const option = OPTIONS.find((o) => (v.value !== undefined ? o.name === v.value : o.id === v["single-select-option-id"]));
    if (!option) return fail(`no Priority option ${v.value ?? v["single-select-option-id"]}`);
    call.edit = { entry: v.id!, field: "Priority", option: option.name };
    record();
    const e = board.entries.find((x) => x.entry === v.id);
    if (!e) return refuse(`no item ${v.id}`);
    if (!board.stuck || e.issue !== 7) e.priority = option.name;
    writeFileSync(boardFile, JSON.stringify(board));
    console.log(v.format === "json" ? JSON.stringify({ id: e.entry }) : "Edited item");
    return;
  }

  record();
  onBoard();
  if (v.format !== "json") refuse("the stand-in gh answers only with --format json");
  if (command === "item-list") {
    const items = board.entries.slice(0, limit).map((e) => {
      const title = `issue number ${e.issue}`;
      const url = `https://github.com/RickSuDev/software-factory/issues/${e.issue}`;
      return {
        content: { type: "Issue", number: e.issue, repository: "RickSuDev/software-factory", title, url, body: "" },
        id: e.entry, title, repository: "https://github.com/RickSuDev/software-factory",
        ...(e.priority === null ? {} : { priority: e.priority }), // gh leaves out a field with no value
      };
    });
    console.log(JSON.stringify({ items, totalCount: board.entries.length }));
  } else if (command === "field-list") {
    const fields = [
      { id: "PVTF_title", name: "Title", type: "ProjectV2Field" },
      { id: PRIORITY, name: "Priority", options: OPTIONS, type: "ProjectV2SingleSelectField" },
    ];
    console.log(JSON.stringify({ fields: fields.slice(0, limit), totalCount: fields.length }));
  } else if (command === "view") {
    console.log(JSON.stringify({ id: PROJECT, number: 4, owner: { login: "ricksu978", type: "User" }, title: "Software Factory Project" }));
  } else refuse(`the stand-in gh has no command "project ${command}"`);
}

if (import.meta.main) main();
