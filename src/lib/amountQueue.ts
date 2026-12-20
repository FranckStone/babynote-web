// 同一条记录最多只有一个写请求。保存期间继续点击时，只提交最后一次调整后的值。
export function createAmountQueue(
  save: (id: number, amount: number) => Promise<void>,
  finish: (id: number, failed: boolean) => void,
) {
  interface Entry {
    amount: number;
    timer?: number;
    saving: boolean;
  }
  const pending = new Map<number, Entry>();

  async function commit(id: number, entry: Entry) {
    window.clearTimeout(entry.timer);
    entry.timer = undefined;
    if (entry.saving) return;
    entry.saving = true;
    const amount = entry.amount;
    let failed = false;
    try {
      await save(id, amount);
    } catch {
      failed = true;
    }
    entry.saving = false;
    if (entry.timer !== undefined) return;
    if (entry.amount !== amount) {
      void commit(id, entry);
      return;
    }
    pending.delete(id);
    finish(id, failed);
  }

  return {
    adjust(id: number, amount: number, delta: number) {
      const entry = pending.get(id) ?? { amount, saving: false };
      entry.amount = Math.max(0, entry.amount + delta);
      window.clearTimeout(entry.timer);
      entry.timer = window.setTimeout(() => void commit(id, entry), 450);
      pending.set(id, entry);
      return entry.amount;
    },
    flush() {
      pending.forEach((entry, id) => void commit(id, entry));
    },
  };
}
