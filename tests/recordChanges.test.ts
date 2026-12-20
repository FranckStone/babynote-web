import assert from "node:assert/strict";
import test from "node:test";
import type { AllRecords, FeedingRecord } from "../shared/types.ts";
import { api } from "../src/api.ts";
import { createAmountQueue } from "../src/lib/amountQueue.ts";
import { glucoseDays } from "../src/lib/glucose.ts";
import { createRecordActions } from "../src/lib/recordActions.ts";
import { buildRecentTimeline, buildTimeline, dayIntervals } from "../src/lib/timeline.ts";
import { recordsCSV } from "../src/lib/exportData.ts";

const empty = (): AllRecords => ({
  feedings: [], excretions: [], medications: [], fetalMovements: [], weights: [], checkups: [], bloodGlucoses: [],
});
const feed = (id: number, startedAt: number, feedingType: FeedingRecord["feedingType"] = "formula"): FeedingRecord =>
  ({ id, startedAt, feedingType, endedAt: null, formulaStartedAt: null, note: "", amountML: 120 });

test("missing glucose slots do not change the daily average, repeated slots use their latest measurement", () => {
  const reading = { id: 2, recordedAt: new Date(2026, 1, 2, 9).getTime(), moment: "beforeBreakfast" as const, valueMMOL: 4.9, note: "" };
  const [day] = glucoseDays([reading, { ...reading, id: 1, recordedAt: reading.recordedAt - 1000, valueMMOL: 4.6 }]);
  assert.equal(day.average, 4.9);
  assert.equal(day.measured.length, 1);
  assert.equal(day.points.filter((point) => point.value === null).length, 6);
});

test("the daily timeline uses earlier days and skips supplements and other excretion types for intervals", () => {
  const records = empty();
  records.feedings = [feed(4, 200), feed(3, 155), feed(2, 120, "supplement"), feed(1, 95)];
  records.excretions = [
    { id: 3, type: "pee", recordedAt: 130, amount: null, note: "" },
    { id: 2, type: "poop", recordedAt: 110, amount: null, note: "" },
    { id: 1, type: "pee", recordedAt: 90, amount: null, note: "" },
  ];
  const intervals = dayIntervals(records, 100, 200);
  assert.equal(intervals.get(records.feedings[1]), 95);
  assert.equal(intervals.get(records.excretions[0]), 90);
  assert.equal(intervals.size, 2);
  assert.deepEqual(buildTimeline(records, 100, 200).map((item) => item.recordedAt), [155, 130, 120, 110]);
  assert.deepEqual(buildRecentTimeline(records, 3), buildTimeline(records).slice(0, 3));
  records.feedings[0].note = 'a,"b"';
  assert.match(recordsCSV(records, "feeding"), /"a,""b"""/);
});

test("a successful write survives failed refreshes and a late stale response", async (t) => {
  let records = empty();
  const actions = createRecordActions((apply) => { records = apply(records); }, () => {});
  const stale = Promise.withResolvers<{ version: string; records: AllRecords }>();
  const reads = t.mock.method(api, "fetchRecords", async () => { throw new Error("offline"); });
  reads.mock.mockImplementationOnce(() => stale.promise);
  const first = actions.reload();
  const create = t.mock.method(api, "create", async () => feed(1, 120));
  await actions.create("feeding", {});
  stale.resolve({ version: "1", records: empty() });
  await first;
  assert.deepEqual(records.feedings, [feed(1, 120)]);
  assert.equal(create.mock.calls.length, 1);
  t.mock.method(api, "update", async () => feed(1, 160));
  await actions.update("feeding", 1, { startedAt: 160 });
  assert.deepEqual(records.feedings, [feed(1, 160)]);
  t.mock.method(api, "remove", async () => ({ ok: true }));
  await actions.remove("feeding", 1);
  assert.equal(records.feedings.length, 0);
});

test("an unchanged poll does not publish a new records object, notifications during a write are merged", async (t) => {
  let changes = 0;
  const actions = createRecordActions(() => { changes++; }, () => {});
  const fetch = t.mock.method(api, "fetchRecords", async (version: string | null) =>
    version === "1" ? null : { version: "1", records: empty() });
  await actions.reload();
  await actions.reload();
  assert.equal(changes, 1);
  const save = Promise.withResolvers<FeedingRecord>();
  t.mock.method(api, "create", () => save.promise);
  const created = actions.create("feeding", {});
  await actions.reload();
  await actions.reload();
  assert.equal(fetch.mock.calls.length, 2);
  save.resolve(feed(2, 100));
  await created;
  assert.equal(changes, 2);
  assert.equal(fetch.mock.calls.length, 3);
});

test("debounced amounts serialize writes, preserve newer clicks, and clear failed pending edits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout, clearTimeout } });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  const saved: number[] = [];
  const finished: boolean[] = [];
  const first = Promise.withResolvers<void>();
  const queue = createAmountQueue((_id, amount) => {
    saved.push(amount);
    return saved.length === 1 ? first.promise : Promise.reject(new Error("offline"));
  }, (_id, failed) => finished.push(failed));
  queue.adjust(1, 100, 10);
  queue.adjust(1, 100, 10);
  t.mock.timers.tick(450);
  assert.deepEqual(saved, [120]);
  assert.equal(queue.adjust(1, 100, 10), 130);
  t.mock.timers.tick(450);
  assert.deepEqual(saved, [120]);
  first.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(saved, [120, 130]);
  assert.deepEqual(finished, [true]);
  assert.equal(queue.adjust(1, 120, -10), 110);
  queue.flush();
  assert.deepEqual(saved, [120, 130, 110]);
});
