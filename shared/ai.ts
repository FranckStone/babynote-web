export type AIProvider = "openai" | "deepseek";

export interface AIKeyStatus {
  configured: boolean;
  source: "settings" | "environment" | null;
}

export interface AISettings {
  provider: AIProvider;
  openai: AIKeyStatus;
  deepseek: AIKeyStatus;
}

export interface UpdateAISettings {
  provider?: AIProvider;
  // Omitted preserves the saved key; null removes it and restores the environment fallback.
  openaiKey?: string | null;
  deepseekKey?: string | null;
}
