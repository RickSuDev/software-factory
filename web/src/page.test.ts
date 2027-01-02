// Renders the SPA's pages to a string with react-dom/server (redesign step 8a). Node can't strip JSX, so Vite's SSR
// loader loads web/src/page.tsx with the SPA's own config. A 403 must render the no-access page with today's text, and
// a session with a user must render App.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { issueUrl } from "../../src/core/links.ts";
import { NO_ACCESS_TEXT, type Shell, type ShellPage } from "./shell.ts";

let vite: ViteDevServer;
let pageFor: (shown: ShellPage, call: Shell["call"], path?: string) => ReactElement;

before(async () => {
  vite = await createServer({
    configFile: join(import.meta.dirname, "..", "vite.config.ts"),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "silent",
  });
  ({ pageFor } = await vite.ssrLoadModule("/src/page.tsx"));
});

after(async () => {
  await vite?.close();
});

const call: Shell["call"] = async () => new Response("{}", { status: 401 });

test("a no-access page renders NoAccess with today's text", () => {
  const html = renderToString(pageFor({ kind: "no-access", text: NO_ACCESS_TEXT }, call));
  assert.match(html, /No access/);
  assert.match(html, /Ask an owner to add you/);
  assert.doesNotMatch(html, /Software factory/);
});

test("an app page renders App, not the no-access page", () => {
  const html = renderToString(pageFor({ kind: "app" }, call));
  assert.match(html, /Software factory/);
  assert.doesNotMatch(html, /No access/);
});

test("App shows the page its address names, before its one read comes back", () => {
  assert.match(renderToString(pageFor({ kind: "app" }, call, "/")), /Reading the floor/);
  assert.match(renderToString(pageFor({ kind: "app" }, call, "/runs/00000000-0000-4000-8000-000000000046")), /Reading the item/);
  assert.match(renderToString(pageFor({ kind: "app" }, call, "/phase0")), /Reading the Phase 0 report/);
  assert.match(renderToString(pageFor({ kind: "app" }, call, "/activity")), /Reading the activity log/);
  assert.match(renderToString(pageFor({ kind: "app" }, call, "/configuration")), /Reading the configuration/);
  assert.match(renderToString(pageFor({ kind: "app" }, call, "/settings")), /No such page/);
});

test("the header's menu links to Floor, Activity, Phase 0 Report and Configuration, in that order, on every page (#722)", () => {
  for (const path of ["/", "/runs/482", "/runs/482/transcripts/green/1", "/activity", "/phase0", "/configuration", "/settings"]) {
    const nav = /<nav\b[^>]*>([\s\S]*?)<\/nav>/.exec(renderToString(pageFor({ kind: "app" }, call, path)))?.[1] ?? "";
    const links = [...nav.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, name]) => [name, href]);
    assert.deepEqual(links, [["Floor", "/"], ["Activity", "/activity"], ["Phase 0 Report", "/phase0"], ["Configuration", "/configuration"]], path);
  }
});

test("Floor's waiting line ends after its counts, with no link (#722)", async () => {
  const { Floor } = await vite.ssrLoadModule("/src/pages/Floor.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-11-20T12:00:00Z");
  const data = {
    waitingOnYou: [], productionLine: [], productionMore: 0, waitingCount: 3, openPrs: 2, capacity: 5, factory: [], keys: {},
    baseFails: [], mainBreaks: [], restart: null, cellImage: null, canOperate: false,
    claudeToken: null, workerHeartbeat: at.toISOString(), outboxSetAside: 0, at: at.toISOString(),
  };
  const html = renderToString(createElement(Floor, { data, zone: "UTC", now: at })).replace(/<!-- -->/g, "");
  assert.match(html, /<p>3 waiting\. 2 of 5 open factory PRs\.<\/p>/);
});

test("Floor ages the worker's heartbeat against the API's time, not the viewer's clock", async () => {
  const { Floor } = await vite.ssrLoadModule("/src/pages/Floor.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-11-20T12:00:00Z");
  const data = {
    waitingOnYou: [], productionLine: [], productionMore: 0, waitingCount: 0, capacity: 1, factory: [], keys: {},
    baseFails: [], mainBreaks: [], restart: null, cellImage: null, canOperate: false,
    claudeToken: null, workerHeartbeat: new Date(at.getTime() - 5_000).toISOString(), outboxSetAside: 0, at: at.toISOString(),
  };
  const render = (now: Date, d: object = data) => renderToString(createElement(Floor, { data: d, zone: "UTC", now }));
  const fast = render(new Date(at.getTime() + 90_000));
  assert.doesNotMatch(fast, /Scheduler not ticking/, "a viewer whose clock runs 90 s fast sees no banner");
  assert.match(fast, /last ticked under a minute ago/);
  const slow = { ...data, workerHeartbeat: new Date(at.getTime() - 61_000).toISOString() };
  assert.match(render(new Date(at.getTime() - 90_000), slow), /Scheduler not ticking/, "nor does one running 90 s slow hide it");
});

test("Floor says until when no item starts while a run waits, in the viewer's zone, and nothing when none does (#1620)", async () => {
  const { Floor } = await vite.ssrLoadModule("/src/pages/Floor.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-12-05T13:20:00Z");
  const data = {
    waitingOnYou: [], productionLine: [], productionMore: 0, waitingCount: 0, capacity: 1, factory: [], keys: {},
    baseFails: [], mainBreaks: [], restart: null, cellImage: null, canOperate: false, claudeToken: null, at: at.toISOString(),
  };
  const render = (d: object) => renderToString(createElement(Floor, { data: d, zone: "Australia/Sydney", now: at })).replace(/<!-- -->/g, "");
  assert.match(render({ ...data, runWaitsUntil: "2026-12-05T14:00:00Z" }), /No item starts until 2026-12-06 01:00, when the run&#x27;s wait ends/);
  assert.doesNotMatch(render({ ...data, runWaitsUntil: null }), /No item starts/);
  assert.doesNotMatch(render(data), /No item starts/, "an API older than #1620 gives no time");
});

test("Floor links an item in FeatureChangeRequest to its request on Run detail, and no other item (PBI 366)", async () => {
  const { Floor } = await vite.ssrLoadModule("/src/pages/Floor.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-11-20T12:00:00Z");
  const row = { external_id: "364", repo: "octo/repo", title: "t", since: new Date(at.getTime() - 3 * 3_600_000).toISOString() };
  const data = {
    productionLine: [], productionMore: 0, waitingCount: 2, capacity: 3, factory: [], keys: {},
    baseFails: [], mainBreaks: [], restart: null, cellImage: null, canOperate: false,
    claudeToken: null, workerHeartbeat: at.toISOString(), outboxSetAside: 0, at: at.toISOString(),
    waitingOnYou: [
      { ...row, id: "a", state: "FeatureChangeRequest", why: "feature-change", feature_change: true, partOf: null },
      { ...row, id: "b", state: "SignOff", why: "sign-off", partOf: null },
    ],
  };
  const html = renderToString(createElement(Floor, { data, zone: "UTC", now: at })).replace(/<!-- -->/g, "");
  assert.match(html, /Waiting on the Product Owner&#x27;s decision on the <a [^>]*href="\/runs\/a#feature-change-request">Feature change request<\/a>/);
  assert.equal(html.match(/#feature-change-request/g)?.length, 1);
});

test("Run detail offers a product owner the feature change decision, and the owner the rule change approval (PBI 365, PBI 395)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-11-20T12:00:00Z");
  const base = {
    item: { id: "i", external_id: "1", repo: null, title: "t", state: "FeatureChangeRequest" }, run: null, policies: [], stages: [], readiness: [],
    question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null,
  };
  const rule = {
    place: { kind: "spec", section: "§6" }, key: "§6", name: "spec section §6", before: "A lease lasts one minute", after: "A lease lasts five minutes",
    words: { before: [{ text: "A", changed: false }, { text: "one", changed: true }], after: [{ text: "A", changed: false }, { text: "five", changed: true }] },
  };
  const render = (d: object) => renderToString(createElement(RunDetail, { data: { ...base, ...d }, zone: "UTC", now: at })).replace(/<!-- -->/g, "");
  const files = [{ path: "features/a.feature", reason: "why", before: "Then a\n", after: "Then b\n" }];
  const deciding = render({ featureChange: files, canDecideFeatureChange: true, ruleChanges: { changes: [rule], waiting: true, canApprove: true, approval: null, hash: "h" } });
  assert.match(deciding, /<form aria-label="Feature change"[^>]*>[\s\S]*<textarea[^>]*name="note"[\s\S]*>Approve the change<\/button>[\s\S]*>Ask for changes<\/button>/);
  assert.match(deciding, /<h2[^>]*>Rule changes<\/h2><p>This item waits for the owner to approve its rule changes: spec section §6.<\/p>/);
  assert.match(deciding, /data-rule="§6"[\s\S]*<blockquote data-side="before"[^>]*><span>A<\/span><span> <mark>one<\/mark><\/span>/);
  assert.match(deciding, /<form aria-label="Rule approval"[\s\S]*>Approve rule change<\/button>/);
  const viewing = render({ featureChange: files, canDecideFeatureChange: false, ruleChanges: { changes: [rule], waiting: false, canApprove: false, approval: { by: "olive", at: at.toISOString() }, hash: "h" } });
  assert.doesNotMatch(viewing, /Approve the change|Approve rule change/);
  assert.match(viewing, /olive approved the rule change at <time[^>]*>2026-11-20 12:00<\/time>/);
  const decided = render({ item: { ...base.item, state: "Queued" }, featureChangeDecision: { kind: "changes", by: "pia", at: at.toISOString() } });
  assert.match(decided, /pia turned down the feature change request at <time[^>]*>2026-11-20 12:00<\/time>/);
});

test("the Configuration page offers an operator a form for each setting they can change, and a viewer none (PBI 175)", async () => {
  const { Configuration } = await vite.ssrLoadModule("/src/pages/Configuration.tsx");
  const { createElement } = await import("react");
  const data = (canOperate: boolean, pause: string | null) => ({
    runtime: [
      { key: "mode", label: "WIP mode", value: "fixed", editable: false, clearable: false, note: null },
      { key: "review_capacity", label: "review capacity", value: "3", editable: true, clearable: false, note: null },
      { key: "usage_pause", label: "usage pause", value: pause, editable: false, clearable: true, note: null },
    ],
    env: [{ key: "FACTORY_POLICY_DIR", label: "FACTORY_POLICY_DIR", value: "./policy\"><b>x</b>" }, { key: "FACTORY_KILL", label: "FACTORY_KILL", value: null }],
    canOperate, at: "2026-11-20T12:00:00Z",
  });
  const render = (d: object, o: object = {}) => renderToString(createElement(Configuration, { data: d, ...o })).replace(/<!-- -->/g, "");
  const viewer = render(data(false, "2026-11-21T00:00:00Z"));
  assert.match(viewer, /<h1[^>]*>Configuration<\/h1>/);
  assert.match(viewer, /<h2[^>]*>Runtime settings<\/h2>[\s\S]*<h2[^>]*>Env-backed settings<\/h2>/);
  assert.doesNotMatch(viewer, /<(form|input|button)\b/, "a viewer gets no form");
  assert.match(viewer, /<code>FACTORY_KILL<\/code><\/th><td[^>]*><span[^>]*>not set<\/span><\/td><td[^>]*>Needs a restart<\/td>/);
  assert.doesNotMatch(viewer, /<b>x<\/b>/, "a value shows as text");
  const operator = render(data(true, "2026-11-21T00:00:00Z"), { notice: "Setting saved: review capacity changed." });
  assert.match(operator, /data-slot="alert-description"[^>]*>Setting saved: review capacity changed.</);
  assert.match(operator, /name="setting" value="review_capacity"[\s\S]*<input[^>]*name="value"[^>]*value="3"[\s\S]*<input[^>]*id="reason-review_capacity"[^>]*required[^>]*name="reason"[\s\S]*>Change<\/button>/);
  assert.match(operator, /name="setting" value="usage_pause"[\s\S]*>Clear<\/button>/, "an active pause can be cleared");
  assert.doesNotMatch(operator, /value="mode"/, "the WIP mode has no form");
  assert.doesNotMatch(render(data(true, "2026-11-19T00:00:00Z")), /value="usage_pause"/, "a pause that has passed has no button");
  assert.match(render(data(false, null), { message: "Review capacity must be a whole number of at least 1." }), /role="alert"[\s\S]*Review capacity must be a whole number of at least 1./);
});

test("Floor names an item's PR between its number and its title in each list, once in the row, and leaves out a PR it can't link (#717)", async () => {
  const { Floor } = await vite.ssrLoadModule("/src/pages/Floor.tsx");
  const { createElement } = await import("react");
  const url = (n: number) => issueUrl("acme/widgets", String(n))!.replace("issues", "pull");
  const row = (n: number, pr: object) => ({ id: `i${n}`, external_id: String(n), repo: "acme/widgets", title: `Item ${n}`, since: null, partOf: null, ...pr });
  const line = { state: "InProgress", stage: "green", cost: "0", message: null, ci_failure: null, badges: [], waitsOn: [] };
  const data = {
    waitingOnYou: [
      { ...row(1, { pr_number: 11, pr_url: url(11) }), state: "InReview", why: "review" },
      { ...row(2, { pr_number: 12, pr_url: null }), state: "InReview", why: "review" },
    ],
    productionLine: [{ ...row(3, { pr_number: 13, pr_url: url(13) }), ...line }, { ...row(4, { pr_number: null, pr_url: null }), ...line }],
    failed: [{ ...row(5, { pr_number: 15, pr_url: url(15) }), failed_at: null, event: null }, { ...row(6, {}), failed_at: null, event: null }],
    productionMore: 0, waitingCount: 2, capacity: 3, factory: [], keys: {},
    baseFails: [], mainBreaks: [], restart: null, cellImage: null, canOperate: false, claudeToken: null,
  };
  const html = renderToString(createElement(Floor, { data, zone: "UTC", now: new Date() })).replace(/<!-- -->/g, "");
  const shown = html.replace(/<[^>]+>/g, "");
  for (const n of [1, 3, 5]) {
    assert.ok(shown.includes(`#${n} / PR #1${n} Item ${n}`), `item ${n}'s row doesn't name its PR: ${shown}`);
    assert.equal(html.match(new RegExp(`<a [^>]*href="${url(10 + n)}"[^>]*>PR #1${n}</a>`, "g"))?.length, 1);
  }
  for (const n of [2, 4, 6]) assert.ok(shown.includes(`#${n} Item ${n}`), `item ${n}'s row names a PR: ${shown}`);
  assert.doesNotMatch(shown, /PR #12/);
  assert.equal(shown.match(/Waits on your review of its PR\./g)?.length, 2);
});

test("Run detail shows a proposed rewrite beside the current body, the changed words marked, and only an owner who may accept it gets its Accept rewrite button (PBI 439)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-11-20T12:00:00Z");
  const data = {
    item: { id: "a", external_id: "512", repo: "acme/widgets", title: "Faster checkout", state: "NotReady", held: false },
    run: null, policies: [], stages: [], readiness: [], question: null, criteria: null, scope: null, pending: [], features: [],
    verdicts: [], linkBlobs: true, controls: null,
    rewrite: {
      current: [[{ text: "Make", changed: false }, { text: "checkout", changed: true }]],
      proposed: [[{ text: "Make", changed: false }, { text: "the", changed: true }, { text: "checkout", changed: true }]],
    },
  };
  const html = renderToString(createElement(RunDetail, { data, zone: "UTC", now: at })).replace(/<!-- -->/g, "");
  assert.match(html, /Proposed rewrite/);
  assert.match(html, /data-side="current">.*Make.*<mark>checkout<\/mark>/);
  assert.match(html, /data-side="proposed">.*<mark>the<\/mark>.*<mark>checkout<\/mark>/);
  assert.doesNotMatch(html, /Accept rewrite/, "a caller who can't accept it gets no button");
  const owner = renderToString(createElement(RunDetail, { data: { ...data, rewrite: { ...data.rewrite, id: "rw-1", canAccept: true } }, zone: "UTC", now: at }));
  assert.match(owner, /<form aria-label="Rewrite acceptance"[^>]*>.*<input[^>]*name="rewrite"[^>]*value="rw-1".*<button[^>]*>Accept rewrite<\/button>/);
  assert.doesNotMatch(renderToString(createElement(RunDetail, { data: { ...data, rewrite: null }, zone: "UTC", now: at })), /Proposed rewrite/);
});

test("Run detail shows an unlock as an override badge, with who set it, when and why, and an operator's Unlock scenarios button (PBI 358)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-11-30T10:15:00Z");
  const base = {
    item: { id: "i", external_id: "358", repo: null, title: "t", state: "Queued" }, run: null, policies: [], stages: [], readiness: [],
    question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null,
  };
  const render = (d: object) => renderToString(createElement(RunDetail, { data: { ...base, ...d }, zone: "UTC", now: at })).replace(/<!-- -->/g, "");
  const unlocked = render({ unlocked: { reason: "the refund rule changed", by: "octo", at: at.toISOString() } });
  assert.match(unlocked, /<p[^>]*><span[^>]*>override<\/span> Unlock scenarios, by octo, at <time[^>]*>2026-11-30 10:15<\/time>: the refund rule changed\./);
  assert.doesNotMatch(render({}), />override</);
  const controls = { held: false, stoppable: false, requeueable: false };
  assert.match(render({ controls: { ...controls, unlockable: true } }), /<form aria-label="Controls"[\s\S]*>Unlock scenarios<\/button>/);
  assert.doesNotMatch(render({ controls: { ...controls, unlockable: false } }), /Unlock scenarios/);
});

test("Run detail's Retro section: pending until the Retro runs, then both parts with the PBI each improvement went to (PBI 453)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const at = new Date("2026-12-06T12:00:00Z");
  const base = {
    item: { id: "i", external_id: "1", repo: "acme/shop", title: "t", state: "Done" }, run: null, policies: [], stages: [], readiness: [],
    question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null,
  };
  const render = (d: object) => renderToString(createElement(RunDetail, { data: { ...base, ...d }, zone: "UTC", now: at })).replace(/<!-- -->/g, "");
  assert.doesNotMatch(render({}), />Retro</);
  const pending = render({ retro: { state: "pending" } });
  assert.match(pending, /<h2[^>]*>Retro<\/h2><p[^>]*>The Retro is pending/);
  assert.doesNotMatch(pending, /What went well|What can be improved/);
  assert.match(render({ retro: { state: "given up", tries: 8 } }), /given up after 8 calls/);
  // The addresses are built, not written out, since the SPA's sources name no address with a host (PBI 278).
  const shop7 = issueUrl("acme/shop", "7")!;
  const factory300 = issueUrl("acme/factory", "300")!;
  const esc = (u: string) => u.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const imp = { text: "Green broke a lint rule", kind: "mistake", stage: "Green", record: "Green attempt 1 transcript", about: "code" };
  const recorded = render({ retro: { state: "recorded", filing: "due", wentWell: [{ text: "Specify was quick" }], canBeImproved: [
    { ...imp, pbi: { repo: "acme/shop", number: 7, action: "filed", url: shop7 } },
    { ...imp, text: "Review re-read", kind: "inefficiency", pbi: { repo: "acme/factory", number: 300, action: "commented", url: factory300 } },
    { ...imp, text: "Not yet", pbi: null },
  ] } });
  assert.doesNotMatch(recorded, /pending/);
  assert.match(recorded, /<h3[^>]*>What went well<\/h3><ul[^>]*><li>Specify was quick<\/li><\/ul>/);
  assert.match(recorded, new RegExp(`<li>Green broke a lint rule <span[^>]*>mistake, at Green, in Green attempt 1 transcript</span>. Filed as <a[^>]*href="${esc(shop7)}">acme/shop#7</a></li>`));
  assert.match(recorded, new RegExp(`<li>Review re-read [^]*?Commented on <a[^>]*href="${esc(factory300)}">acme/factory#300</a></li>`));
  assert.match(recorded, /<li>Not yet [^<]*<span[^>]*>[^<]*<\/span>. Not filed yet.<\/li>/);
  // Once the filing is done or given up, no later try files it.
  for (const filing of ["done", "given up"]) {
    assert.match(render({ retro: { state: "recorded", filing, wentWell: [], canBeImproved: [{ ...imp, text: "Not yet", pbi: null }] } }),
      /<li>Not yet [^<]*<span[^>]*>[^<]*<\/span>. Not filed.<\/li>/);
  }
  // #1346: a claim its check dropped says why, whether or not the Retro's other claims are still to be filed.
  for (const [verdict, said] of [["wrong", "wrong"], ["already done", "already done"], ["can't tell", "not shown to hold"]]) {
    assert.match(render({ retro: { state: "recorded", filing: "due", wentWell: [], canBeImproved: [{ ...imp, pbi: null, dropped: { verdict, evidence: "Lint passed" } }] } }),
      new RegExp(`</span>. Not filed: a check found it ${said}. Lint passed</li>`));
  }
  assert.match(render({ retro: { state: "recorded", filing: "done", wentWell: [], canBeImproved: [] } }), /What can be improved<\/h3><p[^>]*>Nothing to improve.<\/p>/);
});

test("the priority picker shows an own priority the board has no option for, and says when the board gave none (#755)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const render = (priority: object | null) => renderToString(createElement(RunDetail, { zone: "UTC", now: new Date("2026-11-20T12:00:00Z"), data: {
    item: { id: "i-1", external_id: "46", repo: null, title: "Add search", state: "Queued" }, run: null, policies: [], stages: [], readiness: [],
    question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null, priority,
  } }));
  assert.match(render({ own: 3, options: [1, 2] }), /<option value="3" disabled="" selected="">3<\/option><option value="1">1<\/option><option value="2">2<\/option>/);
  const none = render({ own: 3, options: [] });
  assert.doesNotMatch(none, /<select/);
  assert.match(none, /no Priority options on the board/);
  assert.doesNotMatch(render(null), /<select|Priority options/);
});

test("Floor counts the Not ready items on hold in one line that links to each, and shows no line without one (#1623)", async () => {
  const { Floor } = await vite.ssrLoadModule("/src/pages/Floor.tsx");
  const { createElement } = await import("react");
  const data = {
    waitingOnYou: [], productionLine: [], productionMore: 0, failed: [], waitingCount: 0, capacity: 1, factory: [], keys: {},
    baseFails: [], mainBreaks: [], restart: null, cellImage: null, canOperate: false, claudeToken: null,
  };
  const item = (n: string) => ({ id: `i-${n}`, external_id: n, title: `Item ${n}`, repo: null });
  const render = (d: object) => renderToString(createElement(Floor, { data: { ...data, ...d }, zone: "UTC", now: new Date() })).replace(/<!-- -->/g, "");
  const line = (html: string) => /<p[^>]*>(\d+ Not ready items? (?:is|are) on hold.*?)<\/p>/.exec(html)?.[1];
  const words = (html: string) => line(html)?.replace(/<[^>]+>/g, "");
  const one = render({ notReadyOnHold: [item("45")] });
  assert.equal(words(one), "1 Not ready item is on hold: #45 Item 45.");
  assert.match(one, /Nothing waits on you\./);
  const two = render({ notReadyOnHold: [item("45"), item("46")] });
  assert.equal(words(two), "2 Not ready items are on hold: #45 Item 45, #46 Item 46.");
  assert.deepEqual([...line(two)!.matchAll(/href="(\/runs\/[^"]+)"/g)].map((m) => m[1]), ["/runs/i-45", "/runs/i-46"]);
  assert.doesNotMatch(render({ notReadyOnHold: [] }), /on hold/);
  assert.doesNotMatch(render({}), /on hold/, "an API older than the line sends no such field");
});

test("Run detail says why a check failed besides its dor.md lines, and that a failed judge call judged nothing (#528)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const at = "2026-11-20T12:00:00Z";
  const base = {
    item: { id: "i", external_id: "1", repo: null, title: "t", state: "NotReady" }, run: null, policies: [], stages: [], readiness: [],
    question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null,
  };
  const check = (c: object) => {
    const html = renderToString(createElement(RunDetail, { data: { ...base, judged: [{ at, ...c }] }, zone: "UTC", now: new Date(at) }));
    return /<article[^>]*>([\s\S]*?)<\/article>/.exec(html.replace(/<!-- -->/g, ""))?.[1] ?? "";
  };
  const record = {
    verdict: "failed", criteria: [{ line: "Has a Size", result: "passed", reason: "Size is 3" }], acceptanceCriteria: [], openQuestions: [],
  };
  const flagged = check({ record: { ...record, otherFailures: ["Flag: needs a real credential", "The item is closed"] } });
  assert.match(flagged, /Verdict: Failed/);
  assert.match(flagged, /<p>Failed besides the lines below:<\/p><ul[^>]*><li>Flag: needs a real credential<\/li><li>The item is closed<\/li><\/ul>/);
  assert.doesNotMatch(check({ record }), /Failed besides/, "a record with no other failure has no such list");
  const errored = check({ record: null, verdict: { outcome: "error" } });
  assert.match(errored, /Verdict: The call failed with no verdict/);
  assert.match(errored, /The judge gave no answer, so nothing was judged\./);
  assert.doesNotMatch(errored, /wasn&#x27;t recorded/);
  assert.match(check({ record: null }), /What this check judged wasn&#x27;t recorded\./);
});

test("Run detail says how many older readiness checks it leaves out, and nothing when it shows them all (#528)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const at = "2026-11-20T12:00:00Z";
  const page = (judgedOlder?: number) => renderToString(createElement(RunDetail, {
    data: {
      item: { id: "i", external_id: "1", repo: null, title: "t", state: "NotReady" }, run: null, policies: [], stages: [], readiness: [],
      question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null,
      judged: [{ at, record: null }, { at, record: null }], judgedOlder,
    }, zone: "UTC", now: new Date(at),
  }));
  assert.match(page(238), /What the newest 2 checks judged shows below\. 238 older checks aren&#x27;t shown\./);
  assert.match(page(1), /1 older check isn&#x27;t shown\./);
  for (const none of [0, undefined]) assert.doesNotMatch(page(none), /older check/);
});

test("Run detail sums the waits before each stage, and lists each reason with its time (#603)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const base = {
    item: { id: "i", external_id: "1", repo: null, title: "t", state: "Queued" }, run: null, policies: [], stages: [], readiness: [],
    question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null,
  };
  const render = (d: object) => renderToString(createElement(RunDetail, { data: { ...base, ...d }, zone: "UTC", now: new Date("2026-12-07T12:00:00Z") }));
  const at = (t: string) => `2026-12-07T${t}:00.000Z`;
  const html = render({ waits: [
    { before: "green", reason: "wip_limit", from: at("08:00"), to: at("08:30") },
    { before: "open-pr", reason: "ci", from: at("09:00"), to: at("10:00") },
    { before: "green", reason: "hold", from: at("11:00"), to: null },
  ], waitTotals: [{ before: "green", count: 2, endedMs: 1_800_000 }, { before: "open-pr", count: 1, endedMs: 3_600_000 }] });
  assert.match(html, />Before green<\/h3><p>Waited 1h 30m so far<\/p>[\s\S]*the WIP limit[\s\S]*>0h 30m<[\s\S]*a hold[\s\S]*still held[\s\S]*>1h 0m so far<[\s\S]*>Before open-pr<\/h3><p>Waited 1h 0m<\/p>[\s\S]*CI on its commit/);
  assert.doesNotMatch(html, /are listed/);
  const cut = render({ waits: [{ before: "green", reason: "hold", from: at("11:00"), to: null }], waitTotals: [{ before: "green", count: 60, endedMs: 7_200_000 }] });
  assert.match(cut, /<p>Waited 3h 0m so far<\/p><p>Only the newest 1 of 60 waits are listed\. The time above counts them all\.<\/p>/);
  assert.match(render({ waits: [], waitTotals: [] }), /No wait between stages is recorded/);
  assert.doesNotMatch(render({}), /Waits between stages/, "an answer without waits shows no section");
});

test("Run detail flags a Green attempt's out-of-scope test files under its row, and says when the item's own aren't recorded (#536)", async () => {
  const { RunDetail } = await vite.ssrLoadModule("/src/pages/RunDetail.tsx");
  const { createElement } = await import("react");
  const stage = { stage_id: "green", model: "opus", effort: "medium", tokens_in: 0, tokens_out: 0, cost_usd: "0", status: "passed", transcript_ref: null };
  const file = { path: "steps/pbi-281/a.ts", change: "modified", explained: false, pbi: "281" };
  const render = (s: object, repo: string | null = "acme/shop") => renderToString(createElement(RunDetail, { zone: "UTC", now: new Date("2027-01-02T12:00:00Z"), data: {
    item: { id: "i", external_id: "1", repo, title: "t", state: "Done" }, run: null, policies: [], stages: [{ ...stage, attempt: 1, ...s }], readiness: [],
    question: null, criteria: null, scope: null, pending: [], features: [], verdicts: [], linkBlobs: true, controls: null,
  } })).replace(/<!-- -->/g, "");
  assert.doesNotMatch(render({}), /out-of-scope/i);
  const html = render({ out_of_scope_tests: [file, { path: "src/a.test.ts", change: "deleted", explained: true, pbi: null }] });
  assert.equal(html.match(/data-slot="badge"[^>]*>out-of-scope tests</g)?.length, 1);
  assert.match(html, />Out-of-scope test changes<\/p><ul/);
  assert.ok(html.includes(`href="${issueUrl("acme/shop", "281")}"`));
  assert.match(html, /<code>steps\/pbi-281\/a\.ts<\/code> modified, <a[^>]*>PBI #281<\/a>, not explained<\/li>/);
  assert.match(html, /<code>src\/a\.test\.ts<\/code> deleted, explained<\/li>/);
  // With no repo known there's no address to link to.
  assert.match(render({ out_of_scope_tests: [file] }, null), /modified, PBI #281, not explained<\/li>/);
  const unknown = render({ test_scope_unknown: true });
  assert.match(unknown, /a Red attempt has no record of the test files it changed/);
  assert.doesNotMatch(unknown, /out-of-scope/i);
  const unreported = render({ test_changes_unknown: true });
  assert.match(unreported, /no record of which test files this attempt changed/);
  assert.doesNotMatch(unreported, /out-of-scope/i);
  assert.doesNotMatch(render({}), /no record of which test files/);
});
