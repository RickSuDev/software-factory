import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BacklogAdapter, FactoryItem } from "./types.ts";

/** What a contract case gets from `make`: the adapter, a way to add an item, to read an item's comments, and to block one item by another. */
export type ContractTarget = {
  adapter: BacklogAdapter;
  seed(item: Partial<FactoryItem>): Promise<string>;
  comments(externalId: string): Promise<string[]>;
  /** Records on the backlog that the item is blocked by `blocker`, both seeded. */
  block(externalId: string, blocker: string): Promise<void>;
};

export const OPT_IN_LABEL = "factory";
export const CLAIM_MARKER = "factory:in-progress";

/** Registers the shared backlog contract as node:test cases. Each case calls `make` for a fresh adapter. */
export function backlogContract(name: string, make: () => Promise<ContractTarget>): void {
  describe(`backlog contract: ${name}`, () => {
    test("listEligible returns only open items with the opt-in label", async () => {
      const t = await make();
      const open = await t.seed({ labels: [OPT_IN_LABEL] });
      const unlabelled = await t.seed({ labels: [] });
      const closed = await t.seed({ labels: [OPT_IN_LABEL], closed: true });
      const ids = (await t.adapter.listEligible(null)).items.map((i) => i.externalId);
      assert.deepEqual(ids.filter((id) => [open, unlabelled, closed].includes(id)), [open]);
    });

    test("comment twice with one dedupe key leaves one comment", async () => {
      const t = await make();
      const id = await t.seed({ labels: [OPT_IN_LABEL] });
      await t.adapter.comment(id, "hello", "contract:1");
      await t.adapter.comment(id, "hello", "contract:1");
      assert.equal((await t.comments(id)).length, 1);
    });

    test("claim shows the in-progress marker and release clears it", async () => {
      const t = await make();
      const id = await t.seed({ labels: [OPT_IN_LABEL] });
      await t.adapter.claim(id);
      assert.ok((await t.adapter.getItem(id))?.labels.includes(CLAIM_MARKER));
      await t.adapter.release(id);
      const labels = (await t.adapter.getItem(id))?.labels ?? [];
      assert.ok(!labels.includes(CLAIM_MARKER));
      assert.ok(labels.includes(OPT_IN_LABEL));
    });

    test("setStatus round-trips through getItem", async () => {
      const t = await make();
      const id = await t.seed({ labels: [OPT_IN_LABEL] });
      await t.adapter.setStatus(id, "Done");
      assert.equal((await t.adapter.getItem(id))?.status, "Done");
    });

    test("setPriority round-trips through getItem, for an option the board has (#755)", async () => {
      const t = await make();
      const id = await t.seed({ labels: [OPT_IN_LABEL] });
      const to = (await t.adapter.priorityOptions())[0];
      await t.adapter.setPriority(id, to);
      assert.equal((await t.adapter.getItem(id))?.fields.Priority, String(to));
    });

    test("parseWebhook on an unknown payload returns ignored", async () => {
      const t = await make();
      for (const body of [{}, null, "x", { action: "nonsense" }]) {
        assert.deepEqual(t.adapter.parseWebhook({ "x-github-event": "nonsense" }, body), { kind: "ignored" });
      }
      assert.deepEqual(t.adapter.parseWebhook({}, undefined), { kind: "ignored" });
    });

    test("blockers gives an item's open and closed blockers, and openDependencies only the open ones (#1731)", async () => {
      const t = await make();
      const [id, open, done] = [await t.seed({ labels: [OPT_IN_LABEL] }), await t.seed({ labels: [OPT_IN_LABEL] }), await t.seed({ labels: [OPT_IN_LABEL], body: "## Enough data\n\n7 days" })];
      assert.deepEqual(await t.adapter.blockers(id), []);
      await t.block(id, open);
      await t.block(id, done);
      await t.adapter.close(done);
      const found = new Map((await t.adapter.blockers(id)).map((b) => [b.externalId, b]));
      assert.deepEqual([...found.keys()].sort(), [open, done].sort());
      assert.equal(found.get(open)!.open, true);
      const { open: stillOpen, closedAs, body, labels } = found.get(done)!;
      assert.deepEqual({ stillOpen, closedAs, body }, { stillOpen: false, closedAs: "completed", body: "## Enough data\n\n7 days" });
      assert.ok(labels.includes(OPT_IN_LABEL));
      assert.deepEqual(await t.adapter.openDependencies(id), [open]);
    });

    test("close shows closed through getItem", async () => {
      const t = await make();
      const id = await t.seed({ labels: [OPT_IN_LABEL] });
      await t.adapter.close(id);
      assert.equal((await t.adapter.getItem(id))?.closed, true);
      assert.ok(!(await t.adapter.listEligible(null)).items.some((i) => i.externalId === id));
    });
  });
}
