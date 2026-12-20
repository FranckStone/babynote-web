import { useEffect, useState } from "react";

// 数据未发生变化时也要更新跨日汇总、到期记录和计时器。后台暂停，恢复时按墙钟校准。
export function useRefreshAt(next: number | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (next == null) return;
    let timer: number | undefined;
    const refresh = () => setTick((value) => value + 1);
    const visibility = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") {
        refresh();
        schedule();
      }
    };
    const schedule = () => {
      timer = window.setTimeout(refresh, Math.max(0, next - Date.now() + 5));
    };
    if (document.visibilityState === "visible") schedule();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [next]);
}
