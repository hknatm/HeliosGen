/**
 * Wire format Kie.ai uses for a text model:
 *  - "claude":    POST /claude/v1/messages (the default)
 *  - "chat":      OpenAI chat/completions at `endpoint`
 *  - "responses": OpenAI Responses API at `endpoint`
 */
export type TextApi = "claude" | "chat" | "responses";

export interface Model {
  id: string;
  label: string;
  desc: string;
  api?: TextApi;
  /** Full Kie.ai URL for "chat" and "responses" models. */
  endpoint?: string;
}

const KIE = "https://api.kie.ai";

export interface ModelGroup {
  label: string;
  models: Model[];
}

export const MODEL_GROUPS: ModelGroup[] = [
  {
    label: "Anthropic",
    models: [
      { id: "claude-opus-4-8",   label: "Opus 4.8",       desc: "Newest"   },
      { id: "claude-opus-4-7",   label: "Opus 4.7",       desc: "Best"     },
      { id: "claude-sonnet-5",   label: "Sonnet 5",       desc: "New"      },
      { id: "claude-sonnet-4-6", label: "Sonnet 4.6",     desc: "Powerful" },
      { id: "claude-haiku-4-5",  label: "Haiku 4.5",      desc: "Fast"     },
    ],
  },
  {
    label: "Google",
    models: [
      { id: "gemini-3.1-pro", label: "Gemini 3.1 Pro", desc: "Pro",  api: "chat", endpoint: `${KIE}/gemini-3.1-pro/v1/chat/completions` },
      { id: "gemini-3-flash", label: "Gemini Flash",   desc: "Fast", api: "chat", endpoint: `${KIE}/gemini-3-flash/v1/chat/completions` },
      { id: "gemini-3-6-flash-openai", label: "Gemini 3.6 Flash", desc: "New", api: "chat", endpoint: `${KIE}/gemini-3-6-flash-openai/v1/chat/completions` },
    ],
  },
  {
    label: "OpenAI",
    models: [
      { id: "gpt-5-2", label: "GPT 5.2", desc: "Vision", api: "chat", endpoint: `${KIE}/gpt-5-2/v1/chat/completions` },
      { id: "gpt-6-sol", label: "GPT 6 Sol", desc: "Newest", api: "responses", endpoint: `${KIE}/codex/v1/responses` },
    ],
  },
  {
    label: "xAI",
    models: [
      { id: "grok-4-7", label: "Grok 4.7", desc: "New", api: "responses", endpoint: `${KIE}/grok/v1/responses` },
    ],
  },
  {
    label: "Other",
    models: [
      { id: "deepseek-v4-1-flash", label: "DeepSeek V4.1 Flash", desc: "Fast", api: "responses", endpoint: `${KIE}/openai/v1/responses` },
      { id: "kimi-k3", label: "Kimi K3", desc: "New", api: "responses", endpoint: `${KIE}/openai/v1/responses` },
    ],
  },
];

/** Groups with switched-off models removed; `keep` (the current choice) stays visible. */
export function pickableGroups(groups: ModelGroup[], disabled: ReadonlySet<string>, keep?: string): ModelGroup[] {
  return groups
    .map((group) => ({ ...group, models: group.models.filter((m) => !disabled.has(m.id) || m.id === keep) }))
    .filter((group) => group.models.length > 0);
}

/**
 * Flat option list for node dropdowns: enabled Kie text models, keeping the
 * current choice visible even if it was switched off.
 */
export function textModelOptions(disabled: ReadonlySet<string>, keep?: string): { id: string; label: string }[] {
  return pickableGroups(MODEL_GROUPS, disabled, keep)
    .flatMap((group) => group.models)
    .map((m) => ({ id: m.id, label: `${m.label}` }));
}

/** The model entry for an id, or undefined for custom-provider and unknown ids. */
export function findTextModel(id: string): Model | undefined {
  return MODEL_GROUPS.flatMap((group) => group.models).find((model) => model.id === id);
}

export const MODELS: Model[] = MODEL_GROUPS.flatMap(g => g.models);
export type ModelId = string;
