import assert from "node:assert/strict";
import test from "node:test";
import { analyzeFeedings, scopeFeedingIntervals, summarizeFeedingRange } from "../src/lib/feedingAnalysis.ts";
import type { FeedingRecord } from "../shared/types.ts";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute).getTime();
const feed = (
  id: number,
  day: number,
  hour: number,
  amountML: number | null,
  feedingType: FeedingRecord["feedingType"] = "formula",
  minute = 0,
): FeedingRecord => ({
  id, startedAt: at(day, hour, minute), endedAt: null, formulaStartedAt: null,
  feedingType, amountML, note: "",
});

test("selected summaries include empty days and only known amounts in the per-feed average", () => {
  const analysis = analyzeFeedings([
    feed(1, 1, 10, 900), feed(2, 2, 12, 40), feed(3, 2, 14, null), feed(4, 4, 9, 160),
  ], [], at(4, 20));
  const selected = summarizeFeedingRange(analysis.days.slice(1))!;
  assert.equal(selected.days, 3);
  assert.equal(selected.dailyML, 200 / 3);
  assert.equal(selected.feedsPerDay, 1);
  assert.equal(selected.perFeedML, 100);
  assert.equal(selected.longestGapHours, 43);
});

test("a single day includes today's records but excludes intervals starting outside the selection", () => {
  const analysis = analyzeFeedings([feed(1, 1, 8, 50), feed(2, 4, 9, 160)], [], at(4, 20));
  const today = summarizeFeedingRange(analysis.days.slice(-1))!;
  assert.equal(today.dailyML, 160);
  assert.equal(today.feedsPerDay, 1);
  assert.equal(today.perFeedML, 160);
  assert.equal(today.longestGapHours, null);
  assert.equal(scopeFeedingIntervals(analysis.days.slice(-1))[0].longestGapHours, null);
  assert.equal(summarizeFeedingRange([]), null);
});

test("empty selections show zero totals and unavailable averages, with no outside interval", () => {
  const analysis = analyzeFeedings([feed(1, 1, 8, 50), feed(2, 4, 9, 160)], [], at(4, 20));
  const emptyDays = summarizeFeedingRange(analysis.days.slice(1, 3))!;
  assert.equal(emptyDays.dailyML, 0);
  assert.equal(emptyDays.feedsPerDay, 0);
  assert.equal(emptyDays.perFeedML, null);
  assert.equal(emptyDays.longestGapHours, null);
});

test("supplement feedings count toward milk totals without changing intervals, meal counts, or last-feed timer", () => {
  const analysis = analyzeFeedings(
    [
      feed(1, 1, 10, 120),
      feed(2, 1, 10, 30, "supplement", 2), // within 3 min of main feed: must not be deduped
      feed(3, 1, 14, 120),
      feed(4, 1, 15, 30, "supplement"),
    ],
    [],
    at(1, 16),
  );
  assert.equal(analysis.duplicates.length, 0);
  assert.equal(analysis.today.totalML, 300);
  assert.equal(analysis.today.count, 2);
  assert.equal(analysis.today.hoursSinceLast, 2); // since 14:00 main feed, ignoring 15:00 supplement
  const summary = summarizeFeedingRange(analysis.days)!;
  assert.equal(summary.dailyML, 300);
  assert.equal(summary.feedsPerDay, 2);
  assert.equal(summary.perFeedML, 150);
  assert.equal(summary.smallFeeds, 0);
  assert.equal(summary.longestGapHours, 4); // 10:00 -> 14:00, ignoring 10:02 and 15:00 supplements
});
