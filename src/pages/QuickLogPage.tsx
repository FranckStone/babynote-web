import { DeleteRecordButton } from "../components/DeleteRecordButton";
import { AnimatedList } from "../components/AnimatedList";
import { Icon, type IconName } from "../components/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { isSupplementFeeding, type ExcretionRecord, type FeedingRecord, type FeedingType } from "../../shared/types";
import { DateDisplay, formatFeedingAmount } from "../lib/display";
import { createAmountQueue } from "../lib/amountQueue";
import { useRefreshAt } from "../lib/useRefreshAt";
import { dayIntervals, feedingDurationMinutes } from "../lib/timeline";
import { useData } from "../store";
import { AmountPicker, IntervalHighlight, Modal, Segmented, feedingIntervalText } from "../components/widgets";

const FILTERS = [
  { key: "all", label: "全部" },
  { key: "feeding", label: "奶" },
  { key: "poop", label: "屎" },
  { key: "pee", label: "尿" },
] as const;

type FilterKey = (typeof FILTERS)[number]["key"];
type QuickAction = "feeding" | "supplement" | "poop" | "pee";
type QuickActionStatus = "idle" | "saving" | "success" | "error";

type DayRecord =
  | { kind: "feeding"; record: FeedingRecord; previousStartedAt: number | null; recordedAt: number }
  | { kind: "excretion"; record: ExcretionRecord; previousRecordedAt: number | null; recordedAt: number };

export function QuickLogPage() {
  const { records, create, update, remove } = useData();

  const now = Date.now();

  const latestAmount =
    records.feedings.find((record) => !isSupplementFeeding(record) && record.amountML != null)?.amountML ??
    records.feedings.find((record) => record.amountML != null)?.amountML ??
    null;
  const [amountText, setAmountText] = useState("120");
  const appliedSuggestion = useRef(false);
  useEffect(() => {
    if (appliedSuggestion.current || latestAmount == null) return;
    const suggested = Math.floor(latestAmount);
    setAmountText(`${[30, 60, 90, 120, 150, 180].includes(suggested) ? suggested : 120}`);
    appliedSuggestion.current = true;
  }, [latestAmount]);

  const [filter, setFilter] = useState<FilterKey>("all");

  // 全屏计时:只用应用内覆盖层。不调用 Safari 原生全屏——iPad 上进出各要跑一次系统动画,老设备明显卡顿。
  const [isFullscreen, setIsFullscreen] = useState(false);
  const openFullscreen = () => setIsFullscreen(true);
  const closeFullscreen = () => setIsFullscreen(false);
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsFullscreen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isFullscreen]);
  const [quickActionStatus, setQuickActionStatus] = useState<Record<QuickAction, QuickActionStatus>>({
    feeding: "idle",
    supplement: "idle",
    poop: "idle",
    pee: "idle",
  });
  const quickActionTimers = useRef<Partial<Record<QuickAction, number>>>({});
  const lockedQuickActions = useRef<Set<QuickAction>>(new Set());

  useEffect(
    () => () => {
      Object.values(quickActionTimers.current).forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  const runQuickAction = async (action: QuickAction, save: () => Promise<void>) => {
    if (lockedQuickActions.current.has(action)) return;

    lockedQuickActions.current.add(action);
    window.clearTimeout(quickActionTimers.current[action]);
    setQuickActionStatus((previous) => ({ ...previous, [action]: "saving" }));

    try {
      await save();
      setQuickActionStatus((previous) => ({ ...previous, [action]: "success" }));
      if (typeof navigator.vibrate === "function") navigator.vibrate(24);
      quickActionTimers.current[action] = window.setTimeout(() => {
        lockedQuickActions.current.delete(action);
        setQuickActionStatus((previous) => ({ ...previous, [action]: "idle" }));
      }, 900);
    } catch {
      lockedQuickActions.current.delete(action);
      setQuickActionStatus((previous) => ({ ...previous, [action]: "error" }));
      quickActionTimers.current[action] = window.setTimeout(() => {
        setQuickActionStatus((previous) => ({ ...previous, [action]: "idle" }));
      }, 1800);
    }
  };

  const quickActionContent = (action: QuickAction, icon: IconName | null, label: string) => {
    const status = quickActionStatus[action];
    if (status === "saving") return <><span className="quick-action-spinner" aria-hidden="true" />记录中…</>;
    if (status === "success") return <><Icon name="check" size="1em" strokeWidth={2.4} />已记录</>;
    if (status === "error") return <><Icon name="alert" size="1em" strokeWidth={2.2} />请核对记录</>;
    return <>{icon && <Icon name={icon} size="1em" strokeWidth={2.2} />}{label}</>;
  };

  // 行内奶量调整先缓存,0.45 秒无操作再落库
  const [pendingAmounts, setPendingAmounts] = useState<Record<number, number>>({});
  const [editError, setEditError] = useState("");
  const queue = useMemo(() => createAmountQueue(
    (id, amountML) => update("feeding", id, { amountML }),
    (id, failed) => {
      setPendingAmounts((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
      if (failed) setEditError("奶量修改未确认，请核对同步后的数值。");
    },
  ), [update]);
  useEffect(() => {
    const flush = () => { if (document.visibilityState === "hidden") queue.flush(); };
    document.addEventListener("visibilitychange", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      queue.flush();
    };
  }, [queue]);

  const displayedAmount = (record: FeedingRecord): number | null =>
    pendingAmounts[record.id] ?? record.amountML;

  const adjustRecordAmount = (record: FeedingRecord, delta: number) => {
    setEditError("");
    const updated = queue.adjust(record.id, Math.round(record.amountML ?? 0), delta);
    setPendingAmounts((previous) => ({ ...previous, [record.id]: updated }));
  };

  const dayStart = DateDisplay.startOfDay(now);
  const dayEnd = DateDisplay.nextDay(dayStart);

  const dayRecords = useMemo(() => {
    const items: DayRecord[] = [];

    const previous = dayIntervals(records, dayStart, dayEnd);
    for (const record of records.feedings) {
      if (record.startedAt < dayStart) break;
      if (record.startedAt >= dayEnd) continue;
      items.push({ kind: "feeding", record, previousStartedAt: previous.get(record) ?? null, recordedAt: record.startedAt });
    }
    for (const record of records.excretions) {
      if (record.recordedAt < dayStart) break;
      if (record.recordedAt >= dayEnd) continue;
      items.push({ kind: "excretion", record, previousRecordedAt: previous.get(record) ?? null, recordedAt: record.recordedAt });
    }
    return items.sort((a, b) => b.recordedAt - a.recordedAt);
  }, [records, dayStart, dayEnd]);

  const visibleRecords = dayRecords.filter((item) =>
    filter === "all" || (item.kind === "feeding" ? filter === "feeding" : filter === item.record.type),
  );

  // 列表只在跨天、未来记录生效或三小时窗口变化时因时间而刷新。
  const threeHourStats = { count: 0, total: 0 };
  let nextRefresh = dayEnd;
  for (const record of records.feedings) {
    const expiresAt = record.startedAt + 3 * 60 * 60_000;
    if (expiresAt <= now) break;
    if (record.startedAt > now) {
      nextRefresh = Math.min(nextRefresh, record.startedAt);
      continue;
    }
    nextRefresh = Math.min(nextRefresh, expiresAt);
    threeHourStats.count++;
    threeHourStats.total += displayedAmount(record) ?? 0;
  }
  useRefreshAt(nextRefresh);

  const previousFeeding =
    records.feedings.find((record) => !isSupplementFeeding(record) && record.startedAt <= now) ?? null;
  const previousFeedingStart = previousFeeding?.startedAt ?? null;
  const hasAmount = amountText.trim() !== "" && Number.isFinite(Number(amountText.trim())) && Number(amountText) >= 0;

  const feedingActionButton = ({
    action,
    feedingType,
    label,
    subtitle,
    amountML = hasAmount ? Number(amountText.trim()) : null,
  }: {
    action: "feeding" | "supplement";
    feedingType: FeedingType;
    label: string;
    subtitle?: string;
    amountML?: number | null;
  }) => {
    const status = quickActionStatus[action];
    return (
      <button
        type="button"
        className={`primary-button quick-action-button ${action} ${status}`}
        disabled={amountML == null || status === "saving" || status === "success"}
        aria-busy={status === "saving"}
        aria-live="polite"
        onClick={() => {
          if (amountML == null) return;
          void runQuickAction(action, async () => {
            await create("feeding", {
              startedAt: Date.now(),
              feedingType,
              amountML,
              note: "",
            });
          });
        }}
      >
        {status === "idle" ? (
          <span className="quick-action-label-group">
            <span>{label}</span>
            {subtitle && <span className="quick-action-subtitle">{subtitle}</span>}
          </span>
        ) : (
          quickActionContent(action, null, label)
        )}
      </button>
    );
  };

  // 日汇总
  const feedingItems = dayRecords.filter((item) => item.kind === "feeding") as Extract<DayRecord, { kind: "feeding" }>[];
  const mainFeedingCount = feedingItems.filter((item) => !isSupplementFeeding(item.record)).length;
  const supplementCount = feedingItems.length - mainFeedingCount;
  const feedingTotal = feedingItems.reduce((total, item) => total + (displayedAmount(item.record) ?? 0), 0);
  const poopCount = dayRecords.filter((item) => item.kind === "excretion" && item.record.type === "poop").length;
  const peeCount = dayRecords.filter((item) => item.kind === "excretion" && item.record.type === "pee").length;

  return (
    <div className="page quick-log-page">
      <h1 className="page-title">快速记录</h1>

      <section className="card quick-feeding-card" aria-label="喂奶">
        <LiveInterval start={previousFeedingStart} onClick={openFullscreen} paused={isFullscreen} />

        <div className="row" style={{ background: "var(--surface-variant)", borderRadius: 16, padding: 12 }}>
          <Icon name="bottle" size={22} style={{ color: "var(--pink)" }} />
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
            <span className="muted small semibold">3小时内喂奶量</span>
            <div className="row">
              <span className="semibold" style={{ fontSize: 18 }}>
                {formatFeedingAmount(threeHourStats.total)}
              </span>
              <span className="spacer" />
              <span className="muted small">
                {threeHourStats.count > 0 ? `共 ${threeHourStats.count} 次` : "暂无记录"}
              </span>
            </div>
          </div>
        </div>

        <AmountPicker
          amountText={amountText}
          suggestionTitle={latestAmount != null ? `上次 ${Math.floor(latestAmount)} ml` : "默认 120 ml"}
          onChange={setAmountText}
        />

        <div className="quick-feeding-actions">
          {feedingActionButton({ action: "feeding", feedingType: "formula", label: "喂奶" })}
          {feedingActionButton({
            action: "supplement",
            feedingType: "supplement",
            label: "加奶",
            subtitle: "不改计时",
          })}
        </div>
      </section>

      {isFullscreen && (
        <div
          className="feeding-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label="喂奶计时"
          onClick={(event) => {
            // 点任意位置退出全屏;只有“喂奶”按钮保留自己的点击行为
            if ((event.target as HTMLElement).closest(".quick-action-button")) return;
            closeFullscreen();
          }}
        >
          <button type="button" className="feeding-fullscreen-close" aria-label="退出全屏" onClick={closeFullscreen}>
            <Icon name="collapse" size={24} strokeWidth={2} />
          </button>
          <span className="feeding-fullscreen-hint">点击任意位置退出</span>
          <div className="feeding-fullscreen-body">
            <span className="feeding-fullscreen-label">距上次喂奶</span>
            <LiveInterval start={previousFeedingStart} />
            <div className="feeding-fullscreen-meta">
              <span>
                上次 {previousFeeding ? DateDisplay.clockTime(previousFeeding.startedAt) : "—"}
                {previousFeeding?.amountML != null ? ` · ${formatFeedingAmount(previousFeeding.amountML)}` : ""}
              </span>
              <span>
                3小时内 {formatFeedingAmount(threeHourStats.total)}
                {threeHourStats.count > 0 ? ` · ${threeHourStats.count} 次` : ""}
              </span>
            </div>
            <div className="feeding-fullscreen-actions">
              {feedingActionButton({ action: "feeding", feedingType: "formula", label: "喂奶 120 ml", amountML: 120 })}
              {feedingActionButton({
                action: "supplement",
                feedingType: "supplement",
                label: "加奶 30 ml",
                subtitle: "不改计时",
                amountML: 30,
              })}
            </div>
          </div>
        </div>
      )}

      <section className="card quick-excretion-card" aria-label="屎尿">
        <div className="row">
          <button
            type="button"
            className={`primary-button quick-action-button poop ${quickActionStatus.poop}`}
            disabled={quickActionStatus.poop === "saving" || quickActionStatus.poop === "success"}
            aria-busy={quickActionStatus.poop === "saving"}
            aria-live="polite"
            onClick={() =>
              runQuickAction("poop", () =>
                create("excretion", { recordedAt: Date.now(), type: "poop", note: "" }),
              )
            }
          >
            {quickActionContent("poop", "poop", "屎")}
          </button>
          <button
            type="button"
            className={`primary-button quick-action-button pee ${quickActionStatus.pee}`}
            disabled={quickActionStatus.pee === "saving" || quickActionStatus.pee === "success"}
            aria-busy={quickActionStatus.pee === "saving"}
            aria-live="polite"
            onClick={() =>
              runQuickAction("pee", () =>
                create("excretion", { recordedAt: Date.now(), type: "pee", note: "" }),
              )
            }
          >
            {quickActionContent("pee", "droplets", "尿")}
          </button>
        </div>
      </section>

      <section className="card quick-records-card">
        <h2 className="card-title">今天记录</h2>
        <Segmented
          options={FILTERS.map((item) => item.label)}
          selectedIndex={FILTERS.findIndex((item) => item.key === filter)}
          onSelect={(index) => setFilter(FILTERS[index].key)}
        />

        <div className="quick-records-scroll">
          {editError && <div className="error-text" role="alert">{editError}</div>}
          {dayRecords.length > 0 && (
              <span className="muted small semibold">
                今天 · 奶 {mainFeedingCount} 次{supplementCount > 0 ? ` · 加奶 ${supplementCount} 次` : ""} · 共{" "}
                {formatFeedingAmount(feedingTotal)} · 屎 {poopCount} 次 · 尿 {peeCount} 次
              </span>
          )}
          <AnimatedList key={`${dayStart}-${filter}`} emptyState={(
            <span className="muted small">
              {filter === "all"
                ? "今天的喂奶、屎或尿记录会出现在这里。"
                : filter === "feeding"
                  ? "今天还没有喂奶记录。"
                  : filter === "poop"
                    ? "今天还没有屎记录。"
                    : "今天还没有尿记录。"}
            </span>
          )}>
            {visibleRecords.map((item) =>
              item.kind === "feeding" ? (
                <FeedingRow
                  key={`feeding-${item.record.id}`}
                  record={item.record}
                  previousStartedAt={item.previousStartedAt}
                  displayedAmount={displayedAmount(item.record)}
                  onAdjust={(delta) => adjustRecordAmount(item.record, delta)}
                  onTimeChange={(startedAt) => update("feeding", item.record.id, { startedAt })}
                  onDelete={() => remove("feeding", item.record.id)}
                />
              ) : (
                <ExcretionRow
                  key={`excretion-${item.record.id}`}
                  record={item.record}
                  previousRecordedAt={item.previousRecordedAt}
                  onTimeChange={(recordedAt) => update("excretion", item.record.id, { recordedAt })}
                  onAmountChange={(amount) => {
                    setEditError("");
                    void update("excretion", item.record.id, { amount }).catch(() => setEditError("屎尿量修改未确认，请核对同步后的记录。"));
                  }}
                  onDelete={() => remove("excretion", item.record.id)}
                />
              ),
            )}
          </AnimatedList>
        </div>
      </section>
    </div>
  );
}

function LiveInterval({ start, onClick, paused }: { start: number | null; onClick?: () => void; paused?: boolean }) {
  const now = Date.now();
  useRefreshAt(start == null || paused ? null : now + 1000 - (now - start) % 1000);
  return (
    <IntervalHighlight
      text={feedingIntervalText(start, now)}
      runningSince={start}
      fitText
      onClick={onClick}
      actionLabel="点击放大喂奶计时"
    />
  );
}

function FeedingRow({
  record,
  previousStartedAt,
  displayedAmount,
  onAdjust,
  onTimeChange,
  onDelete,
}: {
  record: FeedingRecord;
  previousStartedAt: number | null;
  displayedAmount: number | null;
  onAdjust: (delta: number) => void;
  onTimeChange: (timeMillis: number) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const duration = feedingDurationMinutes(record);
  const isSupplement = isSupplementFeeding(record);

  return (
    <div className="list-row">
      <span
        className="icon-badge"
        style={
          isSupplement
            ? { background: "rgb(245 124 0 / 14%)", color: "var(--orange)" }
            : { background: "rgb(30 136 229 / 14%)", color: "var(--blue)" }
        }
      >
        <Icon name="bottle" />
      </span>
      <div className="content">
        <div className="record-time-row">
          <RecordTimeInput timeMillis={record.startedAt} label={isSupplement ? "修改加奶时间" : "修改喂奶时间"} onChange={onTimeChange} />
          {isSupplement && <span className="feeding-type-tag">加奶</span>}
          {duration != null && <span className="muted">· {duration} 分</span>}
        </div>
      </div>

      <span className={`record-row-interval ${previousStartedAt == null ? "empty" : ""}`}>
        {previousStartedAt == null
          ? "—"
          : DateDisplay.compactDurationText((record.startedAt - previousStartedAt) / 1000)}
      </span>

      <div className="inline-stepper">
        <button type="button" onClick={() => onAdjust(-10)} aria-label="减少奶量">
          −
        </button>
        <span className="amount">
          {displayedAmount != null ? formatFeedingAmount(displayedAmount) : "未填奶量"}
        </span>
        <button type="button" onClick={() => onAdjust(10)} aria-label="增加奶量">
          +
        </button>
      </div>

      <DeleteRecordButton onDelete={onDelete} />
    </div>
  );
}

function ExcretionRow({
  record,
  previousRecordedAt,
  onTimeChange,
  onAmountChange,
  onDelete,
}: {
  record: ExcretionRecord;
  previousRecordedAt: number | null;
  onTimeChange: (timeMillis: number) => Promise<void>;
  onAmountChange: (amount: "less" | "more") => void;
  onDelete: () => Promise<void>;
}) {
  const isPoop = record.type === "poop";
  return (
    <div className="list-row">
      <span
        className="icon-badge"
        style={{
          background: isPoop ? "rgb(141 110 99 / 14%)" : "rgb(249 168 37 / 14%)",
          color: isPoop ? "var(--brown)" : "var(--yellow)",
        }}
      >
        <Icon name={isPoop ? "poop" : "droplets"} />
      </span>
      <div className="content">
        <div className="record-time-row">
          <RecordTimeInput timeMillis={record.recordedAt} label="修改屎尿时间" onChange={onTimeChange} />
        </div>
      </div>
      <span className={`record-row-interval ${previousRecordedAt == null ? "empty" : ""}`}>
        {previousRecordedAt == null
          ? "—"
          : DateDisplay.compactDurationText((record.recordedAt - previousRecordedAt) / 1000)}
      </span>
      <div className="excretion-amount-toggle" aria-label="屎尿量">
        <button
          type="button"
          className={record.amount === "less" ? "active" : ""}
          onClick={() => onAmountChange("less")}
        >
          少
        </button>
        <button
          type="button"
          className={record.amount === "more" ? "active" : ""}
          onClick={() => onAmountChange("more")}
        >
          多
        </button>
      </div>
      <DeleteRecordButton onDelete={onDelete} />
    </div>
  );
}

function RecordTimeInput({
  timeMillis,
  label,
  onChange,
}: {
  timeMillis: number;
  label: string;
  onChange: (timeMillis: number) => Promise<void>;
}) {
  const sourceDate = new Date(timeMillis);
  const [isOpen, setIsOpen] = useState(false);
  const [hours, setHours] = useState(sourceDate.getHours());
  const [minutes, setMinutes] = useState(sourceDate.getMinutes());

  const openPicker = () => {
    const current = new Date(timeMillis);
    setHours(current.getHours());
    setMinutes(current.getMinutes());
    setIsOpen(true);
  };

  return (
    <>
      <button type="button" className="record-time-button" aria-label={label} onClick={openPicker}>
        <Icon name="clock" size={13} strokeWidth={2} />
        {DateDisplay.clockTime(timeMillis)}
      </button>

      {isOpen && (
        <Modal
          title="修改记录时间"
          onDismiss={() => setIsOpen(false)}
          onSave={async () => {
            const next = new Date(timeMillis);
            next.setHours(hours, minutes, 0, 0);
            await onChange(next.getTime());
            setIsOpen(false);
          }}
        >
          <div className="time-picker-value">
            {`${hours}`.padStart(2, "0")}:{`${minutes}`.padStart(2, "0")}
          </div>

          <div className="time-picker-sliders">
            <div className="time-slider-group">
              <span className="field-label">时</span>
              <div className="time-stepper-row">
                <button type="button" onClick={() => setHours((hours + 23) % 24)} aria-label="小时减一">−</button>
                <strong>{`${hours}`.padStart(2, "0")} 时</strong>
                <button type="button" onClick={() => setHours((hours + 1) % 24)} aria-label="小时加一">＋</button>
              </div>
              <input
                type="range"
                min={0}
                max={23}
                step={1}
                value={hours}
                aria-label="小时滑块"
                onChange={(event) => setHours(Number(event.target.value))}
              />
              <span className="time-slider-scale"><span>0 时</span><span>12 时</span><span>23 时</span></span>
            </div>

            <div className="time-slider-group">
              <span className="field-label">分钟</span>
              <div className="time-stepper-row">
                <button type="button" onClick={() => setMinutes((minutes + 59) % 60)} aria-label="分钟减一">−</button>
                <strong>{`${minutes}`.padStart(2, "0")} 分</strong>
                <button type="button" onClick={() => setMinutes((minutes + 1) % 60)} aria-label="分钟加一">＋</button>
              </div>
              <input
                type="range"
                min={0}
                max={59}
                step={1}
                value={minutes}
                aria-label="分钟滑块"
                onChange={(event) => setMinutes(Number(event.target.value))}
              />
              <span className="time-slider-scale"><span>0 分</span><span>30 分</span><span>59 分</span></span>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
