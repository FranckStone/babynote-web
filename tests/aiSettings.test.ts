import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteDatabase } from "../server/database";
import { createApp, type Bindings } from "../worker/app";
import { resolveAIConfiguration } from "../worker/aiSettings";
import { streamFeedingAnalysis } from "../worker/ai";

test("AI settings enforce owner access, encrypt persisted keys, validate updates and restore environment fallback", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "babynote-ai-"));
  const path = join(directory, "db.sqlite");
  let db = new SQLiteDatabase(path);
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  db.migrate("migrations");
  const env: Bindings = { DB: db, AUTH_PASSWORD: "test-password", AUTH_SECRET: "test-secret", COOKIE_SECURE: false, DEEPSEEK_API_KEY: "env-deepseek", OPENAI_MODEL: "custom-model" };
  const app = createApp(() => new Response(null, { status: 204 }), async () => {});
  let cookie = "";
  const request = (path: string, method = "GET", data?: unknown, auth = cookie) => app.request(path, {
    method, headers: { "Content-Type": "application/json", Cookie: auth },
    body: data === undefined ? undefined : JSON.stringify(data),
  }, env);
  assert.equal((await request("/api/ai/settings")).status, 401);
  assert.equal((await request("/api/ai/settings", "PATCH", { provider: "openai" })).status, 401);
  const login = await request("/api/login", "POST", { password: env.AUTH_PASSWORD });
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  const defaults = await request("/api/ai/settings");
  assert.equal(defaults.headers.get("cache-control"), "no-store");
  assert.deepEqual(await defaults.json(), {
    provider: "deepseek", openai: { configured: false, source: null }, deepseek: { configured: true, source: "environment" },
  });
  const shareCookies = [];
  for (const permission of ["read", "write"]) {
    const key = await (await request("/api/share-links", "POST", { name: permission, permission, durationDays: null })).json();
    const login = await request("/api/share-login", "POST", { token: key.token });
    const sharedCookie = login.headers.get("set-cookie")!.split(";")[0];
    shareCookies.push(sharedCookie);
    assert.equal((await request("/api/ai/settings", "GET", undefined, sharedCookie)).status, 403);
    assert.equal((await request("/api/ai/settings", "PATCH", { provider: "openai" }, sharedCookie)).status, 403);
  }
  for (const invalid of [null, [], {}, { provider: "invalid" }, { openaiKey: 123 }, { openaiKey: " " }, { deepseekKey: "a\nb" }, { openaiKey: "x".repeat(4097) }, { unknown: "value" }]) {
    assert.equal((await request("/api/ai/settings", "PATCH", invalid)).status, 400);
  }
  const saved = await request("/api/ai/settings", "PATCH", { provider: "openai", openaiKey: " sk-openai-test ", deepseekKey: "sk-deepseek-test" });
  assert.equal(saved.status, 200);
  const publicSettings = await saved.json();
  assert.deepEqual(publicSettings, { provider: "openai", openai: { configured: true, source: "settings" }, deepseek: { configured: true, source: "settings" } });
  assert.equal(JSON.stringify(publicSettings).includes("sk-"), false);
  const revealPath = (provider: string) => `/api/ai/settings/${provider}/reveal`;
  for (const [provider, key] of [["openai", "sk-openai-test"], ["deepseek", "sk-deepseek-test"]]) {
    assert.equal((await request(revealPath(provider), "POST", undefined, "")).status, 401);
    for (const shareCookie of shareCookies) {
      const forbidden = await request(revealPath(provider), "POST", undefined, shareCookie);
      assert.equal(forbidden.status, 403);
      assert.doesNotMatch(await forbidden.text(), /sk-/);
    }
    const revealed = await request(revealPath(provider), "POST");
    assert.equal(revealed.status, 200);
    assert.equal(revealed.headers.get("cache-control"), "no-store");
    assert.deepEqual(await revealed.json(), { key });
  }
  assert.equal((await request(revealPath("invalid"), "POST")).status, 404);
  const encrypted = db.connection.prepare("SELECT * FROM ai_settings").get()!;
  assert.equal(JSON.stringify(encrypted).includes("sk-"), false);
  assert.notEqual(encrypted.openai_key, encrypted.deepseek_key);
  assert.deepEqual(await resolveAIConfiguration(env), { provider: "openai", apiKey: "sk-openai-test", model: "custom-model" });
  db.close();
  db = new SQLiteDatabase(path);
  db.migrate("migrations");
  env.DB = db;
  assert.equal((await resolveAIConfiguration(env)).apiKey, "sk-openai-test");
  await request("/api/ai/settings", "PATCH", { provider: "deepseek" });
  assert.equal((await resolveAIConfiguration(env)).apiKey, "sk-deepseek-test");
  await request("/api/ai/settings", "PATCH", { deepseekKey: "sk-replacement" });
  assert.equal((await resolveAIConfiguration(env)).apiKey, "sk-replacement");
  await request("/api/ai/settings", "PATCH", { deepseekKey: null });
  assert.equal((await resolveAIConfiguration(env)).apiKey, "env-deepseek");
  const envReveal = await request(revealPath("deepseek"), "POST");
  assert.equal(envReveal.status, 404);
  assert.doesNotMatch(await envReveal.text(), /env-deepseek/);
  await request("/api/ai/settings", "PATCH", { provider: "openai" });
  assert.equal((await resolveAIConfiguration(env)).apiKey, "sk-openai-test");
  const originalSecret = env.AUTH_SECRET;
  env.AUTH_SECRET = "changed-secret";
  await assert.rejects(resolveAIConfiguration(env));
  env.AUTH_SECRET = originalSecret;
  await request("/api/ai/settings", "PATCH", { openaiKey: null });
  assert.equal((await resolveAIConfiguration(env)).apiKey, undefined);
  const missing = await request("/api/ai/feeding-analysis", "POST", { summary: {} });
  assert.equal(missing.status, 503);
  assert.match(await missing.text(), /OpenAI/);
});

test("AI analysis routes each provider with its key and compatible payload, streams text and hides upstream errors", async (t) => {
  let upstreamStatus = 200;
  const calls: { url: string; options: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    calls.push({ url: input, options });
    return new Response(upstreamStatus === 200 ? 'data: {"choices":[{"delta":{"content":"测试解读"}}]}\n\ndata: [DONE]\n\n' : "secret upstream details", { status: upstreamStatus });
  });
  for (const provider of ["openai", "deepseek"] as const) {
    const response = await streamFeedingAnalysis({ provider, apiKey: `test-${provider}` }, JSON.stringify({ summary: { days: 7 } }));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "测试解读");
    const call = calls.at(-1)!;
    assert.equal(call.url, provider === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://api.deepseek.com/chat/completions");
    assert.equal((call.options.headers as Record<string, string>).Authorization, `Bearer test-${provider}`);
    const body = JSON.parse(call.options.body as string);
    assert.equal(body.model, provider === "openai" ? "gpt-4o-mini" : "deepseek-flash");
    assert.equal(body.stream, true);
    assert.equal("thinking" in body, provider === "deepseek");
    upstreamStatus = 401;
    const failed = await streamFeedingAnalysis({ provider, apiKey: "invalid" }, '{"summary":{}}');
    assert.equal(failed.status, 502);
    assert.match(await failed.text(), new RegExp(provider === "openai" ? "OpenAI API Key 无效" : "DeepSeek API Key 无效"));
    upstreamStatus = 200;
  }
  const count = calls.length;
  assert.equal((await streamFeedingAnalysis({ provider: "openai", apiKey: "test" }, "invalid")).status, 400);
  assert.equal((await streamFeedingAnalysis({ provider: "openai", apiKey: "test" }, "{}")).status, 400);
  assert.equal((await streamFeedingAnalysis({ provider: "openai", apiKey: "test" }, "x".repeat(24001))).status, 413);
  assert.equal(calls.length, count);
});
