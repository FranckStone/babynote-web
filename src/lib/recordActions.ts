import type { AllRecords, RecordKind } from "../../shared/types";
import { api } from "../api";

const groups = {
  feeding: "feedings",
  weight: "weights",
  medication: "medications",
  checkup: "checkups",
  fetalMovement: "fetalMovements",
  bloodGlucose: "bloodGlucoses",
  excretion: "excretions",
} as const satisfies Record<RecordKind, keyof AllRecords>;

type Row = AllRecords[keyof AllRecords][number];
const time = (row: Row) => "startedAt" in row ? row.startedAt : row.recordedAt;

// 与服务端时间、ID 倒序一致。只替换受影响的数组，保留其他统计的缓存。
function applyChange(records: AllRecords, kind: RecordKind, id: number, row?: Row): AllRecords {
  const group = groups[kind];
  const rows: Row[] = records[group].filter((item) => item.id !== id);
  if (row) {
    const index = rows.findIndex((item) =>
      time(item) < time(row) || (time(item) === time(row) && item.id < id));
    rows.splice(index < 0 ? rows.length : index, 0, row);
  }
  return { ...records, [group]: rows };
}

export function createRecordActions(
  setRecords: (apply: (previous: AllRecords) => AllRecords) => void,
  finishLoading: () => void,
) {
  let version: string | null = null;
  let generation = 0;
  let writing = 0;

  const reload = async () => {
    // 服务器会在写请求返回前通知所有设备。当前设备合并这些通知，写完再校对。
    if (writing) return;
    const request = ++generation;
    try {
      const snapshot = await api.fetchRecords(version);
      if (request !== generation || !snapshot) return;
      version = snapshot.version;
      setRecords(() => snapshot.records);
    } finally {
      if (request === generation) finishLoading();
    }
  };

  const write = async (kind: RecordKind, action: () => Promise<{ id: number; row?: Row }>) => {
    ++generation;
    ++writing;
    try {
      const { id, row } = await action();
      setRecords((previous) => applyChange(previous, kind, id, row));
    } finally {
      // 写入的结果仅取决于写请求。校对失败由下次前台轮询恢复。
      if (--writing === 0) void reload().catch(() => {});
    }
  };

  return {
    reload,
    create: (kind: RecordKind, payload: Record<string, unknown>) => write(kind, async () => {
      const row = await api.create<Row>(kind, payload);
      return { id: row.id, row };
    }),
    update: (kind: RecordKind, id: number, payload: Record<string, unknown>) => write(kind, async () => {
      const row = await api.update<Row>(kind, id, payload);
      return { id, row };
    }),
    remove: (kind: RecordKind, id: number) => write(kind, async () => {
      await api.remove(kind, id);
      return { id };
    }),
  };
}
