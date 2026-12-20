import type { AllRecords, RecordKind, TrashItem, SessionInfo, ShareKey, CreateShareKey } from "../shared/types";
import type { AIProvider, AISettings, UpdateAISettings } from "../shared/ai";

async function requestResponse(path: string, options?: RequestInit): Promise<Response> {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (response.status === 401) {
    if (!["/api/login", "/api/share-login", "/api/me"].includes(path)) {
      window.dispatchEvent(new Event("babynote-session-expired"));
    }
    throw new UnauthorizedError();
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `请求失败 (${response.status})`);
  }
  return response;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await requestResponse(path, options);
  return response.json() as Promise<T>;
}

// 限制切网时写请求挂起的时间。连接中断时服务端可能已提交，不能自动重发。
async function writeRecord<T>(path: string, method: string, payload?: Record<string, unknown>) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20_000);
  try {
    return await request<T>(path, { method, body: JSON.stringify(payload), signal: controller.signal });
  } catch (cause) {
    if (controller.signal.aborted || cause instanceof TypeError) {
      throw new Error("网络异常，保存结果未确认，请先核对记录。");
    }
    throw cause;
  } finally {
    window.clearTimeout(timer);
  }
}

export class UnauthorizedError extends Error {
  constructor() {
    super("未登录");
  }
}

export const api = {
  fetchAISettings: () => request<AISettings>("/api/ai/settings", { cache: "no-store" }),
  revealSavedAIKey: (provider: AIProvider, signal: AbortSignal) =>
    request<{ key: string }>(`/api/ai/settings/${provider}/reveal`, { method: "POST", cache: "no-store", signal }),
  updateAISettings: (payload: UpdateAISettings) => request<AISettings>("/api/ai/settings", { method: "PATCH", body: JSON.stringify(payload) }),
  login: (password: string) =>
    request<SessionInfo>("/api/login", { method: "POST", body: JSON.stringify({ password }) }),

  logout: () => request<{ ok: true }>("/api/logout", { method: "POST" }),

  fetchShareKeys: () => request<ShareKey[]>("/api/share-links"),

  createShareKey: (payload: CreateShareKey) => request<ShareKey>("/api/share-links", { method: "POST", body: JSON.stringify(payload) }),

  setShareKeyDisabled: (id: string, disabled: boolean) => request<ShareKey>(`/api/share-links/${id}`, { method: "PATCH", body: JSON.stringify({ disabled }) }),

  loginWithShare: (token: string) => request<SessionInfo>("/api/share-login", { method: "POST", body: JSON.stringify({ token }) }),

  me: () => request<SessionInfo>("/api/me"),

  fetchRecords: async (version: string | null = null) => {
    const controller = new AbortController();
    // iPad 切网时 fetch 可能长期不结束，不能让一次挂起阻塞后续同步。
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await requestResponse("/api/records", {
        signal: controller.signal,
        cache: "no-store",
        headers: version ? { "X-Records-Version": version } : {},
      });
      if (response.status === 204) return null;
      return {
        version: response.headers.get("X-Records-Version"),
        records: await response.json() as AllRecords,
      };
    } finally {
      window.clearTimeout(timeout);
    }
  },

  create: <T>(kind: RecordKind, payload: Record<string, unknown>) =>
    writeRecord<T>(`/api/${kind}`, "POST", payload),

  update: <T>(kind: RecordKind, id: number, payload: Record<string, unknown>) =>
    writeRecord<T>(`/api/${kind}/${id}`, "PUT", payload),

  remove: (kind: RecordKind, id: number) =>
    writeRecord<{ ok: true }>(`/api/${kind}/${id}`, "DELETE"),

  fetchTrash: () => request<TrashItem[]>("/api/trash"),

  restoreTrash: (kind: RecordKind, id: number) =>
    request<{ ok: true }>(`/api/trash/${kind}/${id}/restore`, { method: "POST" }),

  permanentlyDeleteTrash: (kind: RecordKind, id: number) =>
    request<{ ok: true }>(`/api/trash/${kind}/${id}`, { method: "DELETE" }),
};

/** 流式读取 AI 解读，每收到一段正文回调一次。 */
export async function streamFeedingAnalysis(
  summary: unknown,
  onText: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch("/api/ai/feeding-analysis", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary }),
    signal,
  });
  if (response.status === 401) {
    window.dispatchEvent(new Event("babynote-session-expired"));
    throw new UnauthorizedError();
  }
  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `请求失败 (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onText(decoder.decode(value, { stream: true }));
  }
}
