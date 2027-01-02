import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRODUCTION_LINE_ROWS, twoLists, type ProductionLineRow, type WaitingOnYouRow } from "./floor-lists.ts";

const waiting = (id: string, since: string | null, why: WaitingOnYouRow["why"] = "question"): WaitingOnYouRow => ({
  id, external_id: id, repo: null, title: `Item ${id}`, state: "NeedsInput", since: since ? new Date(since) : null, why, partOf: null,
});
const line = (id: string, state = "Queued", waitsOn: string[] = []): ProductionLineRow => ({
  id, external_id: id, repo: null, title: `Item ${id}`, state, stage: null, since: null, cost: null, message: null, ci_failure: null, badges: [], waitsOn, partOf: null,
});
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("twoLists", () => {
  test("orders Waiting on you oldest first, with an item of no known time last", () => {
    const { waitingOnYou } = twoLists({
      waiting: [waiting("41", "2026-11-27T09:00:00Z"), waiting("99", null), waiting("45", "2026-11-25T08:00:00Z"), waiting("42", "2026-11-26T15:00:00Z")],
      inProgress: [], claimable: [], queue: [],
    });
    assert.deepEqual(ids(waitingOnYou), ["45", "42", "41", "99"]);
  });

  test("lists the InProgress items, then the claimable ones in claim order, then the rest of the queue, then those waiting on another PBI", () => {
    const { productionLine, productionMore } = twoLists({
      waiting: [],
      inProgress: [line("60", "InProgress")],
      claimable: [line("62"), line("61")],
      queue: [line("46", "Queued", ["12"]), line("61"), line("70"), line("62")],
    });
    assert.deepEqual(ids(productionLine), ["60", "62", "61", "70", "46"]);
    assert.equal(productionMore, 0);
  });

  test("lists an item that waits for data after the unblocked ones, in queue order with those waiting on another PBI (#1731)", () => {
    const short = { ...line("47"), waitsForData: [{ externalId: "12", repo: null, have: 1, need: 2, what: "days" }] };
    const { productionLine } = twoLists({
      waiting: [], inProgress: [], claimable: [line("62")], queue: [short, line("46", "Queued", ["12"]), { ...line("70"), waitsForData: [] }, line("62")],
    });
    assert.deepEqual(ids(productionLine), ["62", "70", "47", "46"]);
  });

  test("holds 10 rows in all, every InProgress item included, and counts the queued items that didn't fit", () => {
    const inProgress = ["60", "61", "62"].map((id) => line(id, "InProgress"));
    const queue = Array.from({ length: 9 }, (_, i) => line(String(71 + i)));
    const { productionLine, productionMore } = twoLists({ waiting: [], inProgress, claimable: queue, queue });
    assert.equal(productionLine.length, PRODUCTION_LINE_ROWS);
    assert.deepEqual(ids(productionLine), ["60", "61", "62", "71", "72", "73", "74", "75", "76", "77"]);
    assert.equal(productionMore, 2);
  });

  test("a row overdue for its CI re-check takes the place of the last row that isn't, when it wouldn't fit (#893)", () => {
    const queue = [...Array.from({ length: 11 }, (_, i) => line(String(71 + i))), { ...line("90"), ci_overdue: { since: new Date(0), reasons: [] } }];
    const { productionLine, productionMore } = twoLists({ waiting: [], inProgress: [line("60", "InProgress")], claimable: [], queue });
    assert.deepEqual(ids(productionLine), ["60", "71", "72", "73", "74", "75", "76", "77", "78", "90"]);
    assert.equal(productionMore, 3);
  });

  test("shows every InProgress item even past 10, and then no queued one", () => {
    const inProgress = Array.from({ length: 12 }, (_, i) => line(String(i), "InProgress"));
    const { productionLine, productionMore } = twoLists({ waiting: [], inProgress, claimable: [line("q")], queue: [line("q")] });
    assert.equal(productionLine.length, 12);
    assert.equal(productionMore, 1);
  });

  test("PBI 491: marks only the rows from the claim's own list as claimable", () => {
    // With the brake on, the claim takes only answered items, so the queued bug item B comes after them and isn't claimable.
    const { productionLine } = twoLists({
      waiting: [],
      inProgress: [line("60", "InProgress")],
      claimable: [line("N", "NeedsInput")],
      queue: [line("B"), line("N", "NeedsInput"), line("46", "Queued", ["12"])],
    });
    assert.deepEqual(productionLine.map((r) => [r.id, r.claimable === true]), [["60", false], ["N", true], ["B", false], ["46", false]]);
  });

  test("never lists an item twice, or in both lists", () => {
    const { waitingOnYou, productionLine } = twoLists({
      waiting: [waiting("41", "2026-11-27T09:00:00Z"), waiting("41", "2026-11-27T08:00:00Z")],
      inProgress: [line("60", "InProgress"), line("41", "InProgress")],
      claimable: [line("60"), line("61")],
      queue: [line("61"), line("41")],
    });
    assert.deepEqual(ids(waitingOnYou), ["41"]);
    assert.deepEqual(ids(productionLine), ["60", "61"]);
  });
});
