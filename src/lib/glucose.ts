import type { BloodGlucoseRecord } from "../../shared/types";
import { DateDisplay, bloodGlucoseMoments } from "./display";

export interface MomentPoint {
  day: number;
  moment: string;
  value: number | null;
  recordedAt: number | null;
}

// 输入按时间倒序。缺测只保留图表位置，每个时段只用最新一次测量。
export function glucoseDays(records: BloodGlucoseRecord[]) {
  const groups = new Map<number, Map<string, BloodGlucoseRecord>>();
  for (const record of records) {
    const day = DateDisplay.startOfDay(record.recordedAt);
    const group = groups.get(day) ?? new Map<string, BloodGlucoseRecord>();
    if (!group.has(record.moment)) group.set(record.moment, record);
    groups.set(day, group);
  }
  return [...groups].map(([day, group]) => {
    const points: MomentPoint[] = bloodGlucoseMoments.map((moment) => {
      const record = group.get(moment);
      return { day, moment, value: record?.valueMMOL ?? null, recordedAt: record?.recordedAt ?? null };
    });
    const measured = points.filter((point): point is MomentPoint & { value: number } => point.value != null);
    const average = measured.length ? measured.reduce((sum, point) => sum + point.value, 0) / measured.length : null;
    return { day, points, measured, average };
  });
}
