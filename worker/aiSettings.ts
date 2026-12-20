import type { AIProvider, AISettings, UpdateAISettings } from "../shared/ai";
import type { Bindings } from "./app";

interface SettingsRow {
  provider: AIProvider;
  openai_key: string | null;
  deepseek_key: string | null;
}

async function encryptionKey(secret: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`babynote:ai-keys:v1:${secret}`));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function encrypt(secret: string, provider: AIProvider, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(provider) },
    await encryptionKey(secret), new TextEncoder().encode(value),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

async function decrypt(secret: string, provider: AIProvider, value: string): Promise<string> {
  const bytes = Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  const result = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: new TextEncoder().encode(provider) },
    await encryptionKey(secret), bytes.slice(12),
  );
  return new TextDecoder().decode(result);
}

async function readRow(env: Bindings): Promise<SettingsRow> {
  const row = await env.DB.prepare("SELECT provider, openai_key, deepseek_key FROM ai_settings WHERE id = 1").first<SettingsRow>();
  if (!row) throw new Error("AI settings have not been initialized");
  return row;
}

function decryptSavedKey(env: Bindings, row: SettingsRow, provider: AIProvider) {
  const saved = row[`${provider}_key`];
  return saved ? decrypt(env.AUTH_SECRET, provider, saved) : null;
}

export async function readSavedAIKey(env: Bindings, provider: AIProvider) {
  return decryptSavedKey(env, await readRow(env), provider);
}

export async function readAISettings(env: Bindings): Promise<AISettings> {
  const row = await readRow(env);
  const status = (saved: string | null, fallback?: string) => ({
    configured: Boolean(saved || fallback),
    source: saved ? "settings" as const : fallback ? "environment" as const : null,
  });
  return { provider: row.provider, openai: status(row.openai_key, env.OPENAI_API_KEY), deepseek: status(row.deepseek_key, env.DEEPSEEK_API_KEY) };
}

export function validAISettingsUpdate(body: unknown): body is UpdateAISettings {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const values = body as Record<string, unknown>;
  if (!Object.keys(values).length || Object.keys(values).some((key) => !["provider", "openaiKey", "deepseekKey"].includes(key))) return false;
  if ("provider" in values && values.provider !== "openai" && values.provider !== "deepseek") return false;
  return ["openaiKey", "deepseekKey"].every((key) => !(key in values) || values[key] === null || (
    typeof values[key] === "string" && values[key].trim().length > 0 && values[key].trim().length <= 4096 && !/\s/.test(values[key].trim())
  ));
}

export async function updateAISettings(env: Bindings, update: UpdateAISettings): Promise<AISettings> {
  const assignments: string[] = [];
  const values: (string | null)[] = [];
  if (update.provider !== undefined) {
    assignments.push("provider = ?");
    values.push(update.provider);
  }
  for (const provider of ["openai", "deepseek"] as const) {
    const value = update[`${provider}Key`];
    if (value === undefined) continue;
    assignments.push(`${provider}_key = ?`);
    values.push(value === null ? null : await encrypt(env.AUTH_SECRET, provider, value.trim()));
  }
  await env.DB.prepare(`UPDATE ai_settings SET ${assignments.join(", ")} WHERE id = 1`).bind(...values).run();
  return readAISettings(env);
}

export async function resolveAIConfiguration(env: Bindings) {
  const row = await readRow(env);
  const provider = row.provider;
  const saved = await decryptSavedKey(env, row, provider);
  const apiKey = saved ?? (provider === "openai" ? env.OPENAI_API_KEY : env.DEEPSEEK_API_KEY);
  const model = provider === "openai" ? env.OPENAI_MODEL : env.DEEPSEEK_MODEL;
  return { provider, apiKey, model };
}
