import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { AIProvider, AISettings, UpdateAISettings } from "../../shared/ai";
import { api } from "../api";
import { Icon } from "./Icon";
import "./AISettingsCard.css";

const providers = [{ id: "openai", name: "OpenAI" }, { id: "deepseek", name: "DeepSeek" }] as const;

export function AISettingsCard() {
  const [settings, setSettings] = useState<AISettings | null>(null);
  const [provider, setProvider] = useState<AIProvider>("deepseek");
  const [keys, setKeys] = useState({ openai: "", deepseek: "" });
  const [removed, setRemoved] = useState({ openai: false, deepseek: false });
  const [visible, setVisible] = useState({ openai: false, deepseek: false });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revealed, setRevealed] = useState<{ provider: AIProvider; key?: string; error?: string } | null>(null);
  const revealRequest = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api.fetchAISettings();
      setSettings(result);
      setProvider(result.provider);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI 配置加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const hideSavedKey = useCallback(() => {
    revealRequest.current?.abort();
    revealRequest.current = null;
    setRevealed(null);
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", hideSavedKey);
    return () => {
      window.removeEventListener("pagehide", hideSavedKey);
      revealRequest.current?.abort();
    };
  }, [hideSavedKey]);

  const toggleSavedKey = async (id: AIProvider) => {
    hideSavedKey();
    if (revealed?.provider === id && !revealed.error) return;

    const controller = new AbortController();
    revealRequest.current = controller;
    setRevealed({ provider: id });
    try {
      const { key } = await api.revealSavedAIKey(id, controller.signal);
      if (!controller.signal.aborted) setRevealed({ provider: id, key });
    } catch (caught) {
      if (!controller.signal.aborted) {
        setRevealed({ provider: id, error: caught instanceof Error ? caught.message : "读取 API Key 失败" });
      }
    } finally {
      if (revealRequest.current === controller) revealRequest.current = null;
    }
  };

  const dirty = settings && (provider !== settings.provider || providers.some(({ id }) => keys[id].trim() || removed[id]));

  const clearFeedback = () => {
    setFeedback("");
    setError("");
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !dirty) return;
    setSaving(true);
    hideSavedKey();
    clearFeedback();
    const update: UpdateAISettings = { provider };
    for (const { id } of providers) {
      if (removed[id]) update[`${id}Key`] = null;
      else if (keys[id].trim()) update[`${id}Key`] = keys[id].trim();
    }
    try {
      const result = await api.updateAISettings(update);
      setSettings(result);
      setProvider(result.provider);
      setKeys({ openai: "", deepseek: "" });
      setRemoved({ openai: false, deepseek: false });
      setVisible({ openai: false, deepseek: false });
      setFeedback("AI 配置已保存");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI 配置保存失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  const needsKey = settings && !settings[provider].configured && !keys[provider].trim();
  const selectedName = providers.find(({ id }) => id === provider)?.name;

  return (
    <section className="card settings-ai-card">
      <h2 className="card-title">AI 服务</h2>
      {loading ? <p className="muted small" role="status">正在加载 AI 配置…</p> : settings ? (
        <form className="ai-settings-form" onSubmit={(event) => void save(event)} onChange={clearFeedback}>
          <fieldset className="ai-settings-fieldset" disabled={saving}>
            <legend className="muted small">选择用于喂奶趋势解读的服务</legend>
            <div className="ai-settings-providers">
              {providers.map(({ id, name }) => {
                const { configured, source } = settings[id];
                const removing = removed[id];
                const status = removing ? "待移除" : source === "environment" ? "服务器已配置" : configured ? "已配置" : "未配置";
                const savedKey = revealed?.provider === id ? revealed : null;
                const showKey = Boolean(savedKey?.key);
                const loadingKey = savedKey && !savedKey.key && !savedKey.error;
                const revealLabel = showKey ? "隐藏 Key" : loadingKey ? "取消查看" : "查看 Key";

                return (
                  <div className={`ai-settings-provider${provider === id ? " is-selected" : ""}`} key={id}>
                    <div className="ai-settings-heading">
                      <label className="ai-settings-choice">
                        <input type="radio" name="ai-provider" value={id} checked={provider === id} onChange={() => setProvider(id)} />
                        <strong>{name}</strong>
                      </label>
                      <span className={`ai-settings-badge${removing ? " is-pending" : configured ? " is-configured" : ""}`}>{status}</span>
                    </div>
                    <div className="ai-settings-key-label">
                      {removing ? <span className="field-label">API Key</span> : (
                        <label className="field-label" htmlFor={`ai-key-${id}`}>
                          <span className="sr-only">{name} </span>API Key
                        </label>
                      )}
                      {source === "settings" && (
                        <div className="ai-settings-key-actions">
                          {!removing && (
                            <button
                              type="button"
                              className="ai-settings-action ai-settings-reveal"
                              aria-expanded={showKey}
                              aria-label={`${revealLabel}（${name}）`}
                              onClick={() => void toggleSavedKey(id)}
                            >
                              {revealLabel}
                            </button>
                          )}
                          <button type="button" className="ai-settings-action ai-settings-remove" onClick={() => {
                            if (savedKey) hideSavedKey();
                            setRemoved((current) => ({ ...current, [id]: !current[id] }));
                            setVisible((current) => ({ ...current, [id]: false }));
                            clearFeedback();
                          }}>{removing ? "撤销移除" : "移除 Key"}</button>
                        </div>
                      )}
                    </div>
                    {loadingKey && <p className="ai-settings-key-message muted small" role="status">正在读取已保存的 Key…</p>}
                    {savedKey?.error && <p className="ai-settings-key-message ai-settings-error small" role="alert">{savedKey.error}</p>}
                    {savedKey?.key && (
                      <div className="ai-settings-revealed-key">
                        <span className="muted small">已保存的 Key</span>
                        <code>{savedKey.key}</code>
                      </div>
                    )}
                    {removing ? (
                      <p className="ai-settings-removal-note muted small">保存后移除此 Key。有服务器预设时会恢复使用。</p>
                    ) : (
                      <div className="ai-settings-input">
                        <input
                          id={`ai-key-${id}`}
                          type={visible[id] && keys[id] ? "text" : "password"}
                          value={keys[id]}
                          autoComplete="new-password"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          maxLength={4096}
                          placeholder={configured ? "输入新 Key 替换" : "粘贴 API Key"}
                          onChange={(event) => {
                            const value = event.target.value;
                            setKeys((current) => ({ ...current, [id]: value }));
                            if (!value) setVisible((current) => ({ ...current, [id]: false }));
                          }}
                        />
                        {keys[id] && (
                          <button type="button" className="ai-settings-action ai-settings-visibility" aria-label={`${visible[id] ? "隐藏" : "显示"} ${name} API Key`} onClick={() => setVisible((current) => ({ ...current, [id]: !current[id] }))}>
                            {visible[id] ? "隐藏" : "显示"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
          <div className="ai-settings-footer">
            <div className="ai-settings-message">
              {needsKey && <p className="muted small">{selectedName} 需要配置 API Key 才能使用。</p>}
              <p className="muted small">API Key 加密保存。</p>
              {feedback && <p className="ai-settings-feedback small" role="status"><Icon name="check" size={16} aria-hidden="true" />{feedback}</p>}
              {error && <p className="ai-settings-error small" role="alert">{error}</p>}
            </div>
            <button type="submit" className="primary-button ai-settings-save" disabled={saving || !dirty}>{saving ? "保存中…" : "保存配置"}</button>
          </div>
        </form>
      ) : (
        <div className="ai-settings-load-error">
          {error && <p className="ai-settings-error small" role="alert">{error}</p>}
          <button type="button" className="ai-settings-action" onClick={() => void load()}>重新加载 AI 配置</button>
        </div>
      )}
    </section>
  );
}
