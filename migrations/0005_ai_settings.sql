CREATE TABLE ai_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  provider TEXT NOT NULL DEFAULT 'deepseek' CHECK (provider IN ('openai', 'deepseek')),
  openai_key TEXT,
  deepseek_key TEXT
);
INSERT INTO ai_settings (id) VALUES (1);
