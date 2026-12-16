"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { IMAGE_MODELS, VIDEO_MODELS } from "@/lib/modelConfig";
import { MODEL_GROUPS } from "@/lib/models";
import { loadDisabledModels, saveDisabledModels, useDisabledModels, withModelEnabled } from "@/lib/enabledModels";
import { createClient } from "@/lib/supabase/client";
import { useWorkflowStore } from "@/lib/store";
import { PROVIDERS, ProviderId, loadModelProviders, saveModelProviders, getModelProvider } from "@/lib/providers";
import {
  CustomProviderConfig,
  CustomProviderModel,
  loadCustomProviderConfig,
  saveCustomProviderConfig,
  loadCustomProviderModels,
  saveCustomProviderModels,
  setCustomProviderModelEnabled,
  setCustomProviderModelVision,
  syncCustomProviderModels,
} from "@/lib/customProvider";
import { DEFAULT_AGENT_PROMPT, loadSystemPromptSettings, saveSystemPromptSettings, type SystemPromptPreset, type SystemPromptSettings } from "@/lib/systemPrompt";
import { loadTheme, saveTheme, THEME_CHANGED_EVENT, type AppTheme } from "@/lib/theme";
import { fontOptions, loadTextFonts, saveTextFonts, type TextFont } from "@/lib/textFonts";
import { DEFAULT_TEXT_RENDERING_SETTINGS, loadTextRenderingSettings, normalizeTextRenderingSettings, saveTextRenderingSettings, type TextRenderingSettings } from "@/lib/textRenderingSettings";

export type CodexStatus =
  | { kind: "unknown" }
  | { kind: "ready" }
  | { kind: "not_ready"; installed: boolean; authFound: boolean };

/* ─── Persistence ───────────────────────────────────────────────────────────── */

const AZURE_DEPLOYS_KEY      = "aiui-azure-endpoints";       // per-model deployment names
const AZURE_BASE_KEY         = "aiui-azure-base-url";        // global Foundry base URL
const AZURE_TEXT_DEPLOY_KEY  = "aiui-azure-text-deployment"; // text model deployment (URL path)
const AZURE_TEXT_MODEL_KEY   = "aiui-azure-text-model";      // text model name (request body)

/** Per-model deployment name map (e.g. { "gpt-image-2": "gpt-image-2" }). */
export function loadAzureEndpoints(): Record<string, string> {
  try {
    const raw = localStorage.getItem(AZURE_DEPLOYS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveAzureEndpoints(map: Record<string, string>) {
  try {
    localStorage.setItem(AZURE_DEPLOYS_KEY, JSON.stringify(map));
  } catch { /* noop */ }
}

/** Returns the deployment name for a given model, or "" if unset. */
export function getAzureDeployment(modelId: string): string {
  return loadAzureEndpoints()[modelId] ?? "";
}

/** Global Azure Cognitive Services base URL (shared across all models). */
export function loadAzureBaseUrl(): string {
  try {
    return localStorage.getItem(AZURE_BASE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveAzureBaseUrl(url: string) {
  try {
    localStorage.setItem(AZURE_BASE_KEY, url);
  } catch { /* noop */ }
}

/** Deployment name — used in the URL path (defaults to "auto-model"). */
export function loadAzureTextDeployment(): string {
  try {
    return localStorage.getItem(AZURE_TEXT_DEPLOY_KEY) ?? "auto-model";
  } catch {
    return "auto-model";
  }
}

export function saveAzureTextDeployment(name: string) {
  try {
    localStorage.setItem(AZURE_TEXT_DEPLOY_KEY, name);
  } catch { /* noop */ }
}

/** Model name — passed in the request body (defaults to "model-router"). */
export function loadAzureTextModelName(): string {
  try {
    return localStorage.getItem(AZURE_TEXT_MODEL_KEY) ?? "model-router";
  } catch {
    return "model-router";
  }
}

export function saveAzureTextModelName(name: string) {
  try {
    localStorage.setItem(AZURE_TEXT_MODEL_KEY, name);
  } catch { /* noop */ }
}

/* ─── Nav items ─────────────────────────────────────────────────────────────── */

const IS_DEBUG = process.env.NEXT_PUBLIC_DEBUG === "true";

type NavId = "appearance" | "api-keys" | "image-models" | "video-models" | "text-models" | "custom-provider" | "text-prompts" | "text-rendering" | "debug";

const NAV_BASE: { id: NavId; label: string; icon: React.ReactNode }[] = [
  {
    id: "appearance",
    label: "Appearance",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
      </svg>
    ),
  },
  {
    id: "api-keys",
    label: "API Keys",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="8" cy="15" r="4" />
        <path d="m11.31 11.31 5.19-5.19" />
        <path d="m17 5 1.5 1.5" />
        <path d="m14 8 1.5 1.5" />
      </svg>
    ),
  },
  {
    id: "image-models",
    label: "Image Models",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="m21 15-5-5L5 21" />
      </svg>
    ),
  },
  {
    id: "video-models",
    label: "Video Models",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="m22 8-6 4 6 4V8z" />
        <rect x="2" y="6" width="14" height="12" rx="2" />
      </svg>
    ),
  },
  {
    id: "text-models",
    label: "Text Models",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
  },
  {
    id: "custom-provider",
    label: "Custom Provider",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2a10 10 0 1 0 10 10" />
        <path d="M12 6a6 6 0 1 0 6 6" />
        <path d="M12 10a2 2 0 1 0 2 2" />
      </svg>
    ),
  },
  {
    id: "text-prompts",
    label: "Text Prompts",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 6h16" />
        <path d="M4 12h10" />
        <path d="M4 18h13" />
      </svg>
    ),
  },
  {
    id: "text-rendering",
    label: "Text Rendering",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 5h16M8 5v14M16 5v14M5 19h14" />
        <path d="m10 15 2-6 2 6M10.7 13h2.6" />
      </svg>
    ),
  },
];

const DEBUG_NAV_ITEM: { id: NavId; label: string; icon: React.ReactNode } = {
  id: "debug",
  label: "Debug",
  icon: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </svg>
  ),
};

const NAV = IS_DEBUG ? [...NAV_BASE, DEBUG_NAV_ITEM] : NAV_BASE;

/** Sidebar grouping and per-page descriptions. Panels themselves are unchanged. */
const NAV_GROUPS: Array<{ label: string; ids: NavId[] }> = [
  { label: "General", ids: ["appearance", "text-rendering"] },
  { label: "Providers", ids: ["api-keys", "custom-provider"] },
  { label: "Models", ids: ["image-models", "video-models", "text-models"] },
  { label: "Prompts", ids: ["text-prompts"] },
  { label: "Advanced", ids: ["debug"] },
];

const NAV_DESCRIPTIONS: Record<NavId, string> = {
  appearance: "Theme and display preferences.",
  "text-rendering": "Fonts and defaults for deterministic text overlays.",
  "api-keys": "Connect Kie.ai, Azure and Codex. Keys stay on the server.",
  "custom-provider": "OpenAI-compatible endpoint, its models and Vision capability.",
  "image-models": "Switch image models on or off.",
  "video-models": "Switch video models on or off.",
  "text-models": "Switch text models on or off.",
  "text-prompts": "Default system prompt and named presets for AI Agent and Vision nodes.",
  debug: "Developer diagnostics.",
};

const NAV_KEYWORDS: Record<NavId, string> = {
  appearance: "theme dark light colour color",
  "text-rendering": "font typography overlay",
  "api-keys": "kie azure codex key token secret login",
  "custom-provider": "proxy openai compatible vision endpoint base url",
  "image-models": "image generation nano banana gpt provider",
  "video-models": "video veo kling seedance provider",
  "text-models": "llm claude gpt agent chat vision",
  "text-prompts": "system prompt preset library tags",
  debug: "developer logs",
};

/* ─── Props ─────────────────────────────────────────────────────────────────── */

interface SettingsModalProps {
  onClose: () => void;
}

/* ─── Provider brand icons (kie/azure/codex backend pills) ───────────────────── */

function ProviderBrandIcon({ id, size = 12 }: { id: ProviderId; size?: number }) {
  if (id === "kie") {
    return (
      <span className="text-[#2DD4BF] shrink-0" style={{ display: "flex", alignItems: "center", justifyContent: "center", width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.83)}px`, fontWeight: 700 }}>
        K
      </span>
    );
  }
  if (id === "codex") {
    return (
      <svg className="text-[#2DD4BF] shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
        <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
      </svg>
    );
  }
  if (id === "azure") {
    return (
      <svg className="shrink-0" width={size} height={size} viewBox="0 0 256 199">
        <path d="M118.432 187.698c32.89-5.81 60.055-10.618 60.367-10.684l.568-.12l-31.052-36.935c-17.078-20.314-31.051-37.014-31.051-37.11c0-.182 32.063-88.477 32.243-88.792c.06-.105 21.88 37.567 52.893 91.32c29.035 50.323 52.973 91.815 53.195 92.203l.405.707l-98.684-.012l-98.684-.013l59.8-10.564zM0 176.435c0-.052 14.631-25.451 32.514-56.442l32.514-56.347l37.891-31.799C123.76 14.358 140.867.027 140.935.001c.069-.026-.205.664-.609 1.534s-18.919 40.582-41.145 88.25l-40.41 86.67l-29.386.037c-16.162.02-29.385-.005-29.385-.057z" fill="#0089D6" fillRule="nonzero" />
      </svg>
    );
  }
  return null;
}

/* ─── Toggle ─────────────────────────────────────────────────────────────────── */

function ProviderToggle({
  modelId,
  value,
  onChange,
}: {
  modelId: string;
  value: ProviderId;
  onChange: (v: ProviderId) => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        background: "rgba(255,255,255,0.04)",
        borderRadius: "8px",
        padding: "3px",
        gap: "2px",
        border: "1px solid rgba(255,255,255,0.07)",
        flexShrink: 0,
      }}
    >
      {PROVIDERS.map((p) => {
        const active = value === p.id;
        return (
          <button
            key={p.id}
            id={`provider-${modelId}-${p.id}`}
            onClick={() => onChange(p.id)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "5px",
              padding: "4px 10px",
              borderRadius: "6px",
              border: "none",
              cursor: "pointer",
              fontSize: "11px",
              fontWeight: 500,
              letterSpacing: "0.01em",
              transition: "background 140ms ease, color 140ms ease",
              background: active ? "rgba(255,255,255,0.1)" : "transparent",
              color: active ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.32)",
              whiteSpace: "nowrap",
            }}
          >
            <ProviderBrandIcon id={p.id} />
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

/* ─── Model row ─────────────────────────────────────────────────────────────── */

/* ─── On/off switch shared by every model list ──────────────────────────────── */

function ModelSwitch({ id, name }: { id: string; name: string }) {
  const disabled = useDisabledModels();
  const on = !disabled.has(id);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${on ? "Disable" : "Enable"} ${name}`}
      onClick={() => saveDisabledModels(withModelEnabled(loadDisabledModels(), id, !on))}
      style={{
        flexShrink: 0, width: 34, height: 20, borderRadius: 999, padding: 2,
        border: "1px solid rgba(255,255,255,0.1)", cursor: "pointer",
        background: on ? "rgba(45,212,191,0.55)" : "rgba(255,255,255,0.08)",
        display: "flex", alignItems: "center", justifyContent: on ? "flex-end" : "flex-start",
        transition: "background 0.15s",
      }}
    >
      <span style={{ width: 14, height: 14, borderRadius: "50%", background: on ? "#fff" : "rgba(255,255,255,0.45)" }} />
    </button>
  );
}

function ModelRow({
  id,
  name,
  providerLabel,
  category,
  value,
  onChange,
  azureSupported,
}: {
  id: string;
  name: string;
  providerLabel: string;
  category: string;
  value: ProviderId;
  onChange: (v: ProviderId) => void;
  azureSupported: boolean;
}) {
  const off = useDisabledModels().has(id);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "14px",
        padding: "11px 16px",
        borderRadius: "10px",
        background: "rgba(255,255,255,0.02)",
        border: "1px solid rgba(255,255,255,0.05)",
        opacity: off ? 0.55 : 1,
      }}
    >
      {/* Labels */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: "13px",
            fontWeight: 500,
            color: "rgba(255,255,255,0.85)",
            lineHeight: 1.3,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {name}
        </div>
        <div
          style={{
            fontSize: "11px",
            color: "rgba(255,255,255,0.28)",
            marginTop: "2px",
          }}
        >
          {providerLabel} · {category}
        </div>
      </div>

      {/* Provider toggle — only shown for models with more than one backend to choose from */}
      {azureSupported && <ProviderToggle modelId={id} value={value} onChange={onChange} />}
      <ModelSwitch id={id} name={name} />
    </div>
  );
}

/* ─── Section group ─────────────────────────────────────────────────────────── */

function ModelGroup({
  title,
  accent,
  models,
  providers,
  onProviderChange,
  azureDeployments,
  onDeploymentChange,
}: {
  title: string;
  accent: string;
  models: { id: string; name: string; provider: string; category: string; hasAzureDeployment?: boolean }[];
  providers: Record<string, ProviderId>;
  onProviderChange: (modelId: string, v: ProviderId) => void;
  azureDeployments: Record<string, string>;
  onDeploymentChange: (modelId: string, v: string) => void;
}) {
  return (
    <div>
      {/* Group header */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
        <span style={{ display: "inline-block", width: "6px", height: "6px", borderRadius: "50%", background: accent, flexShrink: 0 }} />
        <span style={{ fontSize: "11px", fontWeight: 600, letterSpacing: "0.08em", color: "rgba(255,255,255,0.35)", textTransform: "uppercase" }}>
          {title}
        </span>
      </div>

      {/* Rows */}
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {models.map((m) => (
          <div key={m.id} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <ModelRow
              id={m.id}
              name={m.name}
              providerLabel={m.provider}
              category={m.category}
              value={providers[m.id] ?? "kie"}
              onChange={(v) => onProviderChange(m.id, v)}
              azureSupported={false}
            />
            {/* Deployment name — shown only for Azure-capable models when Azure is selected */}
            {m.hasAzureDeployment && (providers[m.id] ?? "kie") === "azure" && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  padding: "10px 14px",
                  background: "rgba(96,165,250,0.04)",
                  border: "1px solid rgba(96,165,250,0.12)",
                  borderRadius: "10px",
                }}
              >
                <label
                  htmlFor={`azure-deploy-${m.id}`}
                  style={{ fontSize: "11px", fontWeight: 600, color: "rgba(96,165,250,0.7)", letterSpacing: "0.05em", textTransform: "uppercase" }}
                >
                  Deployment Name
                </label>
                <input
                  id={`azure-deploy-${m.id}`}
                  type="text"
                  placeholder={`e.g. ${m.id}`}
                  value={azureDeployments[m.id] ?? ""}
                  onChange={(e) => onDeploymentChange(m.id, e.target.value)}
                  style={{
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    borderRadius: "7px",
                    padding: "7px 11px",
                    fontSize: "12px",
                    color: "rgba(255,255,255,0.8)",
                    outline: "none",
                    fontFamily: "inherit",
                    fontFeatureSettings: "\"tnum\"",
                  }}
                  onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(96,165,250,0.4)"; }}
                  onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
                />
                <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
                  The deployment name within your Azure resource. Combined with the global base URL above.
                </p>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─── API Keys panel ─────────────────────────────────────────────────────────── */

const INPUT_STYLE: React.CSSProperties = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "7px",
  padding: "7px 11px",
  fontSize: "12px",
  color: "rgba(255,255,255,0.8)",
  outline: "none",
  fontFamily: "inherit",
  width: "100%",
};

function ApiKeysPanel({
  azureBaseUrl,
  onBaseUrlChange,
  kieKeyStatus,
  onKieKeySave,
  onKieKeyDelete,
  azureKeyStatus,
  onAzureKeySave,
  onAzureKeyDelete,
  codexStatus,
  onCodexLoginSuccess,
}: {
  azureBaseUrl: string;
  onBaseUrlChange: (v: string) => void;
  kieKeyStatus: "unknown" | "set" | "unset";
  onKieKeySave: (token: string) => Promise<void>;
  onKieKeyDelete: () => Promise<void>;
  azureKeyStatus: "unknown" | "set" | "unset";
  onAzureKeySave: (key: string) => Promise<void>;
  onAzureKeyDelete: () => Promise<void>;
  codexStatus: CodexStatus;
  onCodexLoginSuccess: () => void;
}) {
  const [kieInput, setKieInput]       = useState("");
  const [kieSaving, setKieSaving]     = useState(false);
  const [kieError, setKieError]       = useState<string | null>(null);
  const [azureInput, setAzureInput]   = useState("");
  const [azureSaving, setAzureSaving] = useState(false);
  const [azureError, setAzureError]   = useState<string | null>(null);

  type CodexLoginFlow =
    | { status: "idle" }
    | { status: "starting" }
    | { status: "pending"; url: string; code: string }
    | { status: "error"; error: string };
  const [loginFlow, setLoginFlow] = useState<CodexLoginFlow>({ status: "idle" });
  const [codeCopied, setCodeCopied] = useState(false);

  const handleConnectCodex = async () => {
    setLoginFlow({ status: "starting" });
    try {
      const res = await fetch("/api/settings/codex-login", { method: "POST" });
      const d = await res.json();
      if (d.status === "pending") setLoginFlow({ status: "pending", url: d.url, code: d.code });
      else setLoginFlow({ status: "error", error: d.error ?? "Failed to start login" });
    } catch (e: unknown) {
      setLoginFlow({ status: "error", error: e instanceof Error ? e.message : "Failed to start login" });
    }
  };

  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code).then(() => {
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 1500);
    }).catch(() => {});
  };

  /* Poll while a device-code login is pending, until it resolves */
  useEffect(() => {
    if (loginFlow.status !== "pending") return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch("/api/settings/codex-login");
        const d = await res.json();
        if (d.status === "success") {
          setLoginFlow({ status: "idle" });
          onCodexLoginSuccess();
        } else if (d.status === "error") {
          setLoginFlow({ status: "error", error: d.error ?? "Login failed" });
        }
        // "pending" → keep polling
      } catch { /* network hiccup — keep polling */ }
    }, 2500);
    return () => clearInterval(interval);
  }, [loginFlow.status, onCodexLoginSuccess]);

  const handleKieSave = async () => {
    if (!kieInput.trim()) return;
    setKieSaving(true);
    setKieError(null);
    try {
      await onKieKeySave(kieInput.trim());
      setKieInput("");
    } catch (e: unknown) {
      setKieError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setKieSaving(false);
    }
  };

  const handleAzureSave = async () => {
    if (!azureInput.trim()) return;
    setAzureSaving(true);
    setAzureError(null);
    try {
      await onAzureKeySave(azureInput.trim());
      setAzureInput("");
    } catch (e: unknown) {
      setAzureError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setAzureSaving(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: "17px", fontWeight: 600, color: "rgba(255,255,255,0.9)", margin: 0, lineHeight: 1.2 }}>
          API Keys
        </h2>
        <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.28)", marginTop: "6px", lineHeight: 1.5 }}>
          Your Kie.ai key is stored securely on the server — it is never exposed to the browser.
        </p>
      </div>

      {/* ──── Kie.ai API key ──────────────────────────────────────────── */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          padding: "16px",
          background: "rgba(255,255,255,0.02)",
          border: "1px solid rgba(255,255,255,0.08)",
          borderRadius: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              width: "28px", height: "28px", borderRadius: "7px",
              background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            <ProviderBrandIcon id="kie" size={16} />
          </span>
          <div>
            <div style={{ fontSize: "13px", fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>Kie.ai</div>
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.28)", marginTop: "1px" }}>
              Used for all image &amp; video generation
            </div>
          </div>
          {kieKeyStatus === "set" && (
            <span
              style={{
                marginLeft: "auto", fontSize: "10px", fontWeight: 600,
                color: "rgba(74,222,128,0.8)", background: "rgba(74,222,128,0.08)",
                border: "1px solid rgba(74,222,128,0.2)", borderRadius: "5px",
                padding: "2px 7px", letterSpacing: "0.04em",
              }}
            >
              SAVED
            </span>
          )}
        </div>

        {kieKeyStatus === "unknown" ? (
          <div style={{ display: "flex", gap: "8px" }}>
            <div style={{
              flex: 1, height: "31px", borderRadius: "7px",
              background: "rgba(255,255,255,0.05)",
              animation: "skeleton-pulse 1.4s ease-in-out infinite",
            }} />
            <div style={{
              width: "72px", height: "31px", borderRadius: "7px",
              background: "rgba(255,255,255,0.05)",
              animation: "skeleton-pulse 1.4s ease-in-out infinite 0.2s",
            }} />
          </div>
        ) : kieKeyStatus === "set" ? (
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <input
              type="password"
              value="placeholdertoken"
              readOnly
              style={{ ...INPUT_STYLE, flex: 1, cursor: "default", color: "rgba(255,255,255,0.3)" }}
            />
            <button
              onClick={onKieKeyDelete}
              style={{
                padding: "7px 12px", borderRadius: "7px", border: "1px solid rgba(239,68,68,0.3)",
                background: "rgba(239,68,68,0.06)", color: "rgba(239,68,68,0.7)",
                cursor: "pointer", fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap",
              }}
            >
              Remove
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                type="password"
                placeholder="Paste your Kie.ai API token"
                value={kieInput}
                onChange={(e) => setKieInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") handleKieSave(); }}
                style={{ ...INPUT_STYLE, flex: 1 }}
                onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.2)"; }}
                onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
              />
              <button
                onClick={handleKieSave}
                disabled={!kieInput.trim() || kieSaving}
                style={{
                  padding: "7px 14px", borderRadius: "7px", border: "none",
                  background: kieInput.trim() ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.04)",
                  color: kieInput.trim() ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.25)",
                  cursor: kieInput.trim() ? "pointer" : "default",
                  fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap",
                  transition: "background 140ms ease, color 140ms ease",
                }}
              >
                {kieSaving ? "Saving…" : "Save"}
              </button>
            </div>
            {kieError && (
              <p style={{ fontSize: "11px", color: "rgba(239,68,68,0.7)", margin: 0 }}>{kieError}</p>
            )}
            <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
              Get your token at{" "}
              <a href="https://kie.ai/api-key" target="_blank" rel="noreferrer" style={{ color: "rgba(255,255,255,0.4)" }}>
                kie.ai/api-key
              </a>
            </p>
          </div>
        )}
      </div>

      {/* Azure configuration is retained for backwards compatibility but hidden in this fork. */}
      <div
        style={{ display: "none",
          flexDirection: "column",
          gap: "10px",
          padding: "16px",
          background: "rgba(96,165,250,0.04)",
          border: "1px solid rgba(96,165,250,0.14)",
          borderRadius: "12px",
        }}
      >
        {/* Azure logo/title row */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              width: "28px", height: "28px", borderRadius: "7px",
              background: "rgba(96,165,250,0.1)", border: "1px solid rgba(96,165,250,0.2)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            <ProviderBrandIcon id="azure" size={16} />
          </span>
          <div>
            <div style={{ fontSize: "13px", fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>Azure Foundry</div>
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.28)", marginTop: "1px" }}>
              API key &amp; base URL — used by all Azure-routed models
            </div>
          </div>
          {azureKeyStatus === "set" && (
            <span
              style={{
                marginLeft: "auto", fontSize: "10px", fontWeight: 600,
                color: "rgba(74,222,128,0.8)", background: "rgba(74,222,128,0.08)",
                border: "1px solid rgba(74,222,128,0.2)", borderRadius: "5px",
                padding: "2px 7px", letterSpacing: "0.04em",
              }}
            >
              SAVED
            </span>
          )}
        </div>

        {/* API Key */}
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <label
            htmlFor="azure-api-key"
            style={{ fontSize: "11px", fontWeight: 600, color: "rgba(96,165,250,0.7)", letterSpacing: "0.05em", textTransform: "uppercase" }}
          >
            API Key
          </label>
          {azureKeyStatus === "unknown" ? (
            <div style={{
              height: "31px", borderRadius: "7px",
              background: "rgba(255,255,255,0.05)",
              animation: "skeleton-pulse 1.4s ease-in-out infinite",
            }} />
          ) : azureKeyStatus === "set" ? (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <input
                type="password"
                value="placeholdertoken"
                readOnly
                style={{ ...INPUT_STYLE, flex: 1, cursor: "default", color: "rgba(255,255,255,0.3)" }}
              />
              <button
                onClick={onAzureKeyDelete}
                style={{
                  padding: "7px 12px", borderRadius: "7px", border: "1px solid rgba(239,68,68,0.3)",
                  background: "rgba(239,68,68,0.06)", color: "rgba(239,68,68,0.7)",
                  cursor: "pointer", fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap",
                }}
              >
                Remove
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <div style={{ display: "flex", gap: "8px" }}>
                <input
                  id="azure-api-key"
                  type="password"
                  placeholder="Paste your Azure Foundry API key"
                  value={azureInput}
                  onChange={(e) => setAzureInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleAzureSave(); }}
                  style={{ ...INPUT_STYLE, flex: 1 }}
                  onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(96,165,250,0.4)"; }}
                  onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
                />
                <button
                  onClick={handleAzureSave}
                  disabled={!azureInput.trim() || azureSaving}
                  style={{
                    padding: "7px 14px", borderRadius: "7px", border: "none",
                    background: azureInput.trim() ? "rgba(96,165,250,0.15)" : "rgba(255,255,255,0.04)",
                    color: azureInput.trim() ? "rgba(96,165,250,0.9)" : "rgba(255,255,255,0.25)",
                    cursor: azureInput.trim() ? "pointer" : "default",
                    fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap",
                    transition: "background 140ms ease, color 140ms ease",
                  }}
                >
                  {azureSaving ? "Saving…" : "Save"}
                </button>
              </div>
              {azureError && (
                <p style={{ fontSize: "11px", color: "rgba(239,68,68,0.7)", margin: 0 }}>{azureError}</p>
              )}
            </div>
          )}
        </div>

        {/* Base URL */}
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <label
            htmlFor="azure-global-base-url"
            style={{ fontSize: "11px", fontWeight: 600, color: "rgba(96,165,250,0.7)", letterSpacing: "0.05em", textTransform: "uppercase" }}
          >
            Base URL
          </label>
          <input
            id="azure-global-base-url"
            type="url"
            placeholder="https://<resource>.cognitiveservices.azure.com"
            value={azureBaseUrl}
            onChange={(e) => onBaseUrlChange(e.target.value)}
            style={INPUT_STYLE}
            onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(96,165,250,0.4)"; }}
            onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
          />
          <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
            Combined with per-model deployment names below.
          </p>
        </div>
      </div>

      {/* ──── Codex CLI status ─────────────────────────────────────────── */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          padding: "16px",
          background: "rgba(74,222,128,0.04)",
          border: "1px solid rgba(74,222,128,0.14)",
          borderRadius: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              width: "28px", height: "28px", borderRadius: "7px",
              background: "rgba(74,222,128,0.1)", border: "1px solid rgba(74,222,128,0.2)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            <ProviderBrandIcon id="codex" size={16} />
          </span>
          <div>
            <div style={{ fontSize: "13px", fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>Codex CLI</div>
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.28)", marginTop: "1px" }}>
              Uses the server&apos;s local <code style={{ fontFamily: "monospace" }}>codex login</code> session — no per-user key
            </div>
          </div>
          <span
            style={{
              marginLeft: "auto", fontSize: "10px", fontWeight: 600,
              color: codexStatus.kind === "ready" ? "rgba(74,222,128,0.8)" : "rgba(251,146,60,0.8)",
              background: codexStatus.kind === "ready" ? "rgba(74,222,128,0.08)" : "rgba(251,146,60,0.08)",
              border: `1px solid ${codexStatus.kind === "ready" ? "rgba(74,222,128,0.2)" : "rgba(251,146,60,0.2)"}`,
              borderRadius: "5px", padding: "2px 7px", letterSpacing: "0.04em", whiteSpace: "nowrap",
            }}
          >
            {codexStatus.kind === "unknown" ? "CHECKING…" : codexStatus.kind === "ready" ? "READY" : "NOT CONFIGURED"}
          </span>
        </div>

        {/* auth.json can exist but hold a stale/invalidated refresh token (e.g. the
            "session has ended" 401) — the status check only sees that the file is
            there, so it still reports READY. Offer a manual reauth escape hatch. */}
        {codexStatus.kind === "ready" && loginFlow.status === "idle" && (
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5, flex: 1 }}>
              Getting a &quot;session has ended&quot; or 401 error? Reauth below.
            </p>
            <button
              onClick={handleConnectCodex}
              style={{
                padding: "7px 14px", borderRadius: "7px", border: "1px solid rgba(74,222,128,0.3)",
                background: "rgba(74,222,128,0.1)", color: "rgba(74,222,128,0.9)",
                cursor: "pointer", fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap",
              }}
            >
              Reauth
            </button>
          </div>
        )}

        {/* Starting a new login immediately invalidates any existing session on this
            host — the CLI clears old credentials the moment a login attempt begins,
            before the user does anything in the browser. Only offer it when auth is
            actually missing; a missing binary alone shouldn't risk a working login. */}
        {codexStatus.kind === "not_ready" && !codexStatus.authFound && loginFlow.status === "idle" && (
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5, flex: 1 }}>
              Requires <a href="https://github.com/jdmnk/codex-imagegen-cli" target="_blank" rel="noreferrer" style={{ color: "rgba(255,255,255,0.4)" }}>codex-imagegen-cli</a> installed on this server. Sign in below.
            </p>
            <button
              onClick={handleConnectCodex}
              style={{
                padding: "7px 14px", borderRadius: "7px", border: "1px solid rgba(74,222,128,0.3)",
                background: "rgba(74,222,128,0.1)", color: "rgba(74,222,128,0.9)",
                cursor: "pointer", fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap",
              }}
            >
              Connect Codex
            </button>
          </div>
        )}

        {codexStatus.kind === "not_ready" && codexStatus.authFound && !codexStatus.installed && loginFlow.status === "idle" && (
          <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
            Signed in, but <a href="https://github.com/jdmnk/codex-imagegen-cli" target="_blank" rel="noreferrer" style={{ color: "rgba(255,255,255,0.4)" }}>codex-imagegen-cli</a> isn&apos;t installed on this server yet — image generation will fail until it is.
          </p>
        )}

        {loginFlow.status === "starting" && (
          <p style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", margin: 0 }}>Starting login…</p>
        )}

        {loginFlow.status === "pending" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "12px", background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "8px" }}>
            <p style={{ fontSize: "11px", color: "rgba(255,255,255,0.55)", margin: 0, lineHeight: 1.6 }}>
              1. Open{" "}
              <a href={loginFlow.url} target="_blank" rel="noreferrer" style={{ color: "rgba(74,222,128,0.85)" }}>
                {loginFlow.url}
              </a>
              <br />
              2. Enter this one-time code:
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span
                style={{
                  fontFamily: "monospace", fontSize: "15px", fontWeight: 700, letterSpacing: "0.06em",
                  color: "rgba(74,222,128,0.9)", background: "rgba(74,222,128,0.08)",
                  border: "1px solid rgba(74,222,128,0.2)", borderRadius: "6px", padding: "6px 12px",
                }}
              >
                {loginFlow.code}
              </span>
              <button
                onClick={() => handleCopyCode(loginFlow.code)}
                style={{
                  padding: "6px 10px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.1)",
                  background: "rgba(255,255,255,0.05)", color: "rgba(255,255,255,0.6)",
                  cursor: "pointer", fontSize: "11px", fontWeight: 500,
                }}
              >
                {codeCopied ? "Copied" : "Copy"}
              </button>
            </div>
            <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.25)", margin: 0 }}>
              Waiting for confirmation… the code expires in 15 minutes.
            </p>
          </div>
        )}

        {loginFlow.status === "error" && (
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <p style={{ fontSize: "11px", color: "rgba(239,68,68,0.7)", margin: 0, flex: 1 }}>{loginFlow.error}</p>
            <button
              onClick={handleConnectCodex}
              style={{
                padding: "6px 12px", borderRadius: "7px", border: "1px solid rgba(255,255,255,0.1)",
                background: "rgba(255,255,255,0.05)", color: "rgba(255,255,255,0.6)",
                cursor: "pointer", fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap",
              }}
            >
              Try again
            </button>
          </div>
        )}
      </div>

    </div>
  );
}

/* ─── Provider legend (shared) ───────────────────────────────────────────────── */

function ProviderLegend() {
  return (
    <div style={{ display: "flex", gap: "12px", padding: "12px 16px", background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "10px" }}>
      {PROVIDERS.map((p) => (
        <div key={p.id} style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ width: "24px", height: "24px", borderRadius: "6px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "10px", fontWeight: 700, color: "rgba(255,255,255,0.55)", letterSpacing: "0.02em" }}>
            <ProviderBrandIcon id={p.id} />
          </span>
          <span style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)", fontWeight: 500 }}>{p.label}</span>
        </div>
      ))}
    </div>
  );
}

/* ─── Image Models panel ─────────────────────────────────────────────────────── */

function ImageModelsPanel({
  providers,
  onProviderChange,
  azureDeployments,
  onDeploymentChange,
}: {
  providers: Record<string, ProviderId>;
  onProviderChange: (modelId: string, v: ProviderId) => void;
  azureDeployments: Record<string, string>;
  onDeploymentChange: (modelId: string, v: string) => void;
}) {
  const models = IMAGE_MODELS.map((m) => ({
    id: m.id,
    name: m.name,
    provider: m.provider,
    category: "Image",
    hasAzureDeployment: !!m.azureSizeMap,
  }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
      <div>
        <h2 style={{ fontSize: "17px", fontWeight: 600, color: "rgba(255,255,255,0.9)", margin: 0, lineHeight: 1.2 }}>
          Image Models
        </h2>
        <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.28)", marginTop: "6px", lineHeight: 1.5 }}>
          Switch models on or off. Turned-off models are hidden from pickers; existing nodes and workflows that use them keep working. Azure-capable models show a deployment name field when Azure is selected.
        </p>
      </div>
      <ProviderLegend />
      <ModelGroup
        title="Image Models"
        accent="#fb923c"
        models={models}
        providers={providers}
        onProviderChange={onProviderChange}
        azureDeployments={azureDeployments}
        onDeploymentChange={onDeploymentChange}
      />
    </div>
  );
}

/* ─── Video Models panel ─────────────────────────────────────────────────────── */

function VideoModelsPanel({
  providers,
  onProviderChange,
  azureDeployments,
  onDeploymentChange,
}: {
  providers: Record<string, ProviderId>;
  onProviderChange: (modelId: string, v: ProviderId) => void;
  azureDeployments: Record<string, string>;
  onDeploymentChange: (modelId: string, v: string) => void;
}) {
  const models = VIDEO_MODELS.map((m) => ({
    id: m.id,
    name: m.name,
    provider: m.provider,
    category: "Video",
    hasAzureDeployment: false,
  }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
      <div>
        <h2 style={{ fontSize: "17px", fontWeight: 600, color: "rgba(255,255,255,0.9)", margin: 0, lineHeight: 1.2 }}>
          Video Models
        </h2>
        <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.28)", marginTop: "6px", lineHeight: 1.5 }}>
          Switch models on or off. Turned-off models are hidden from pickers; existing nodes and workflows that use them keep working.
        </p>
      </div>
      <ProviderLegend />
      <ModelGroup
        title="Video Models"
        accent="#5EEAD4"
        models={models}
        providers={providers}
        onProviderChange={onProviderChange}
        azureDeployments={azureDeployments}
        onDeploymentChange={onDeploymentChange}
      />
    </div>
  );
}

/* ─── Text Models panel ──────────────────────────────────────────────────────── */

function TextModelsPanel({
  azureKeyStatus,
  azureBaseUrl,
  azureTextDeployment,
  azureTextModelName,
  onDeploymentChange,
  onModelNameChange,
}: {
  azureKeyStatus: "unknown" | "set" | "unset";
  azureBaseUrl: string;
  azureTextDeployment: string;
  azureTextModelName: string;
  onDeploymentChange: (v: string) => void;
  onModelNameChange: (v: string) => void;
}) {
  const azureReady = azureKeyStatus === "set" && !!azureBaseUrl.trim();
  const kieGroups = MODEL_GROUPS.filter(g => g.label !== "Azure");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: "17px", fontWeight: 600, color: "rgba(255,255,255,0.9)", margin: 0, lineHeight: 1.2 }}>
          Text Models
        </h2>
        <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.28)", marginTop: "6px", lineHeight: 1.5 }}>
          Switch text models on or off. Turned-off models are hidden from the chat and AI node pickers; existing nodes that use them keep working.
        </p>
      </div>

      {/* Kie.ai models */}
      <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
        {kieGroups.map((group) => (
          <div key={group.label}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
              <span style={{ display: "inline-block", width: "6px", height: "6px", borderRadius: "50%", background: "#e5e5e5", flexShrink: 0 }} />
              <span style={{ fontSize: "11px", fontWeight: 600, letterSpacing: "0.08em", color: "rgba(255,255,255,0.35)", textTransform: "uppercase" }}>
                {group.label}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {group.models.map((m) => (
                <div
                  key={m.id}
                  style={{
                    display: "flex", alignItems: "center", gap: "14px",
                    padding: "11px 16px", borderRadius: "10px",
                    background: "rgba(255,255,255,0.02)",
                    border: "1px solid rgba(255,255,255,0.05)",
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: "13px", fontWeight: 500, color: "rgba(255,255,255,0.85)", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {m.label}
                    </div>
                    <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.28)", marginTop: "2px" }}>
                      Kie.ai · {m.desc}
                    </div>
                  </div>
                  <ModelSwitch id={m.id} name={m.label} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Azure Auto card */}
      <div
        style={{
          display: "none",
          flexDirection: "column",
          gap: "14px",
          padding: "16px",
          background: "rgba(96,165,250,0.04)",
          border: "1px solid rgba(96,165,250,0.14)",
          borderRadius: "12px",
        }}
      >
        {/* Header row */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              width: "28px", height: "28px", borderRadius: "7px",
              background: "rgba(96,165,250,0.1)", border: "1px solid rgba(96,165,250,0.2)",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: "11px", fontWeight: 700, color: "rgba(96,165,250,0.85)",
            }}
          >
            Az
          </span>
          <div>
            <div style={{ fontSize: "13px", fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>Azure Auto</div>
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.28)", marginTop: "1px" }}>
              Model-router — automatically selects the best model for each request
            </div>
          </div>
          <span
            style={{
              marginLeft: "auto", fontSize: "10px", fontWeight: 600,
              color: azureReady ? "rgba(74,222,128,0.8)" : "rgba(251,146,60,0.8)",
              background: azureReady ? "rgba(74,222,128,0.08)" : "rgba(251,146,60,0.08)",
              border: `1px solid ${azureReady ? "rgba(74,222,128,0.2)" : "rgba(251,146,60,0.2)"}`,
              borderRadius: "5px", padding: "2px 7px", letterSpacing: "0.04em", whiteSpace: "nowrap",
            }}
          >
            {azureReady ? "READY" : "NOT CONFIGURED"}
          </span>
        </div>

        {/* Status notice if not ready */}
        {!azureReady && (
          <div
            style={{
              padding: "10px 12px",
              background: "rgba(251,146,60,0.05)",
              border: "1px solid rgba(251,146,60,0.15)",
              borderRadius: "8px",
              fontSize: "11px",
              color: "rgba(251,146,60,0.7)",
              lineHeight: 1.5,
            }}
          >
            {azureKeyStatus !== "set"
              ? "Add your Azure Foundry API key in the API Keys tab to enable this model."
              : "Add your Azure Foundry Base URL in the API Keys tab to enable this model."}
          </div>
        )}

        {/* Two-column grid: Model Name + Deployment */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
          {/* Model Name */}
          <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
            <label
              htmlFor="azure-text-model-name"
              style={{ fontSize: "11px", fontWeight: 600, color: "rgba(96,165,250,0.7)", letterSpacing: "0.05em", textTransform: "uppercase" }}
            >
              Model Name
            </label>
            <input
              id="azure-text-model-name"
              type="text"
              placeholder="model-router"
              value={azureTextModelName}
              onChange={(e) => onModelNameChange(e.target.value)}
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.08)",
                borderRadius: "7px",
                padding: "7px 11px",
                fontSize: "12px",
                color: "rgba(255,255,255,0.8)",
                outline: "none",
                fontFamily: "inherit",
              }}
              onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(96,165,250,0.4)"; }}
              onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
            />
            <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
              Passed as <code style={{ fontFamily: "monospace" }}>model</code> in the request body.
            </p>
          </div>

          {/* Deployment */}
          <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
            <label
              htmlFor="azure-text-deployment"
              style={{ fontSize: "11px", fontWeight: 600, color: "rgba(96,165,250,0.7)", letterSpacing: "0.05em", textTransform: "uppercase" }}
            >
              Deployment
            </label>
            <input
              id="azure-text-deployment"
              type="text"
              placeholder="auto-model"
              value={azureTextDeployment}
              onChange={(e) => onDeploymentChange(e.target.value)}
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.08)",
                borderRadius: "7px",
                padding: "7px 11px",
                fontSize: "12px",
                color: "rgba(255,255,255,0.8)",
                outline: "none",
                fontFamily: "inherit",
              }}
              onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(96,165,250,0.4)"; }}
              onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
            />
            <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
              Used in the URL path <code style={{ fontFamily: "monospace" }}>/deployments/{"{deployment}"}</code>.
            </p>
          </div>
        </div>

        {/* API version (read-only) */}
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <span style={{ fontSize: "11px", fontWeight: 600, color: "rgba(96,165,250,0.7)", letterSpacing: "0.05em", textTransform: "uppercase" }}>
            API Version
          </span>
          <div style={{ padding: "7px 11px", background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "7px", fontSize: "12px", color: "rgba(255,255,255,0.4)", fontFamily: "monospace" }}>
            2024-04-01-preview
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Custom Provider panel ─────────────────────────────────────────────────── */

function CustomProviderPanel() {
  const [config, setConfig] = useState<CustomProviderConfig>(() => loadCustomProviderConfig());
  const [models, setModels] = useState<CustomProviderModel[]>(() => loadCustomProviderModels());
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);

  const updateConfig = (patch: Partial<CustomProviderConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    saveCustomProviderConfig(next);
  };

  const handleSync = async () => {
    if (!config.baseUrl.trim()) {
      setError("Enter a base URL before syncing models.");
      return;
    }
    setSyncing(true);
    setError(null);
    try {
      const synced = await syncCustomProviderModels(config);
      // syncCustomProviderModels preserves enabled and vision capabilities for
      // unchanged ids; new models default to enabled and text-only.
      const merged = synced.map((m) => ({ ...m, name: m.name || m.id }));
      saveCustomProviderModels(merged);
      setModels(merged);
      setSyncedAt(new Date().toLocaleTimeString());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to sync models");
    } finally {
      setSyncing(false);
    }
  };

  const hasModels = models.length > 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: "17px", fontWeight: 600, color: "rgba(255,255,255,0.9)", margin: 0, lineHeight: 1.2 }}>
          Custom Provider
        </h2>
        <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.28)", marginTop: "6px", lineHeight: 1.5 }}>
          Connect a custom OpenAI-compatible proxy endpoint. Configuration is stored locally in your browser.
        </p>
      </div>

      {/* Endpoint config card */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "12px",
          padding: "16px",
          background: "rgba(255,255,255,0.02)",
          border: "1px solid rgba(255,255,255,0.08)",
          borderRadius: "12px",
        }}
      >
        {/* Endpoint name */}
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <label
            htmlFor="custom-provider-name"
            style={{ fontSize: "11px", fontWeight: 600, color: "rgba(255,255,255,0.5)", letterSpacing: "0.05em", textTransform: "uppercase" }}
          >
            Endpoint Name
          </label>
          <input
            id="custom-provider-name"
            type="text"
            placeholder="e.g. My Local Proxy"
            value={config.name}
            onChange={(e) => updateConfig({ name: e.target.value })}
            style={INPUT_STYLE}
            onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.2)"; }}
            onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
          />
          <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
            A human-readable label for this endpoint.
          </p>
        </div>

        {/* Base URL */}
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <label
            htmlFor="custom-provider-base-url"
            style={{ fontSize: "11px", fontWeight: 600, color: "rgba(255,255,255,0.5)", letterSpacing: "0.05em", textTransform: "uppercase" }}
          >
            Base URL
          </label>
          <input
            id="custom-provider-base-url"
            type="url"
            placeholder="https://your-proxy.example.com/v1"
            value={config.baseUrl}
            onChange={(e) => updateConfig({ baseUrl: e.target.value })}
            style={INPUT_STYLE}
            onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.2)"; }}
            onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
          />
        </div>

        {/* API key (optional) */}
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <label
            htmlFor="custom-provider-api-key"
            style={{ fontSize: "11px", fontWeight: 600, color: "rgba(255,255,255,0.5)", letterSpacing: "0.05em", textTransform: "uppercase" }}
          >
            API Key <span style={{ color: "rgba(255,255,255,0.25)" }}>(optional)</span>
          </label>
          <input
            id="custom-provider-api-key"
            type="password"
            placeholder="sk-…"
            value={config.apiKey}
            onChange={(e) => updateConfig({ apiKey: e.target.value })}
            style={INPUT_STYLE}
            onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.2)"; }}
            onBlur={(e)  => { (e.target as HTMLInputElement).style.borderColor = "rgba(255,255,255,0.08)"; }}
          />
          <p style={{ fontSize: "10px", color: "rgba(255,255,255,0.2)", margin: 0, lineHeight: 1.5 }}>
            Leave empty for endpoints that don&apos;t require a key.
          </p>
        </div>

        {/* Sync button */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "2px" }}>
          <button
            id="custom-provider-sync"
            onClick={handleSync}
            disabled={syncing}
            style={{
              padding: "8px 16px",
              borderRadius: "8px",
              border: "none",
              cursor: syncing ? "default" : "pointer",
              background: syncing ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.1)",
              color: syncing ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.85)",
              fontSize: "12px",
              fontWeight: 500,
              whiteSpace: "nowrap",
              transition: "background 140ms ease, color 140ms ease",
            }}
          >
            {syncing ? "Syncing…" : "Sync Models"}
          </button>
          {syncedAt && !error && (
            <span style={{ fontSize: "10px", color: "rgba(74,222,128,0.7)", whiteSpace: "nowrap" }}>
              Synced {syncedAt}
            </span>
          )}
        </div>

        {error && (
          <p style={{ fontSize: "11px", color: "rgba(239,68,68,0.7)", margin: 0 }}>{error}</p>
        )}
      </div>

      {/* Synced models */}
      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ display: "inline-block", width: "6px", height: "6px", borderRadius: "50%", background: "#a78bfa", flexShrink: 0 }} />
          <span style={{ fontSize: "11px", fontWeight: 600, letterSpacing: "0.08em", color: "rgba(255,255,255,0.35)", textTransform: "uppercase" }}>
            Synced Models
          </span>
          {hasModels && (
            <span style={{ fontSize: "10px", color: "rgba(255,255,255,0.25)", marginLeft: "auto" }}>
              {models.length} model{models.length === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {!hasModels ? (
          <div
            style={{
              padding: "18px 16px",
              borderRadius: "10px",
              background: "rgba(255,255,255,0.02)",
              border: "1px dashed rgba(255,255,255,0.1)",
              fontSize: "12px",
              color: "rgba(255,255,255,0.3)",
              textAlign: "center",
              lineHeight: 1.5,
            }}
          >
            No models synced yet. Enter a base URL and click Sync Models.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {models.map((m) => (
              <div
                key={m.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "14px",
                  padding: "11px 16px",
                  borderRadius: "10px",
                  background: "rgba(255,255,255,0.02)",
                  border: "1px solid rgba(255,255,255,0.05)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: "13px", fontWeight: 500, color: "rgba(255,255,255,0.85)", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {m.name}
                  </div>
                  <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.28)", marginTop: "2px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {m.id}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <button
                    role="switch"
                    aria-checked={m.vision === true}
                    aria-label={`${m.vision ? "Disable" : "Enable"} image input for ${m.name}`}
                    title="Enable only when this model accepts OpenAI-compatible image_url message parts"
                    onClick={() => {
                      const next = !m.vision;
                      setCustomProviderModelVision(m.id, next);
                      setModels((prev) => prev.map((x) => (x.id === m.id ? { ...x, vision: next } : x)));
                    }}
                    style={{
                      display: "flex", alignItems: "center", gap: "6px", padding: "4px 10px", borderRadius: "6px", border: "1px solid",
                      background: m.vision ? "rgba(96,165,250,0.12)" : "rgba(255,255,255,0.04)",
                      borderColor: m.vision ? "rgba(96,165,250,0.32)" : "rgba(255,255,255,0.1)",
                      color: m.vision ? "rgba(147,197,253,0.95)" : "rgba(255,255,255,0.35)",
                      fontSize: "10px", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", whiteSpace: "nowrap", cursor: "pointer", fontFamily: "inherit",
                    }}
                  >Vision {m.vision ? "On" : "Off"}</button>
                  <button
                    role="switch"
                    aria-checked={m.enabled !== false}
                    aria-label={`${m.enabled !== false ? "Disable" : "Enable"} ${m.name}`}
                    onClick={() => {
                      const next = !(m.enabled !== false);
                      setCustomProviderModelEnabled(m.id, next);
                      setModels((prev) => prev.map((x) => (x.id === m.id ? { ...x, enabled: next } : x)));
                    }}
                    style={{
                      display: "flex", alignItems: "center", gap: "6px", padding: "4px 10px", borderRadius: "6px", border: "1px solid",
                      background: m.enabled !== false ? "rgba(74,222,128,0.1)" : "rgba(255,255,255,0.04)",
                      borderColor: m.enabled !== false ? "rgba(74,222,128,0.25)" : "rgba(255,255,255,0.1)",
                      fontSize: "10px", fontWeight: 600, letterSpacing: "0.06em",
                      color: m.enabled !== false ? "rgba(134,239,172,0.9)" : "rgba(255,255,255,0.35)",
                      textTransform: "uppercase", whiteSpace: "nowrap", cursor: "pointer",
                      fontFamily: "inherit", transition: "background 120ms, color 120ms",
                    }}
                  >{m.enabled !== false ? "Enabled" : "Disabled"}</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Appearance panel ─────────────────────────────────────────────────────── */

function AppearancePanel() {
  const [theme, setTheme] = useState<AppTheme>(() => loadTheme());

  useEffect(() => {
    const refresh = () => setTheme(loadTheme());
    window.addEventListener(THEME_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(THEME_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const chooseTheme = (next: AppTheme) => {
    setTheme(next);
    saveTheme(next);
  };

  return (
    <div className="settings-panel-stack">
      <div>
        <h2 className="settings-heading">Appearance</h2>
        <p className="settings-description">Choose the interface contrast that works best for your workspace. Your choice is remembered on this browser and synchronized in local mode.</p>
      </div>
      <fieldset className="settings-section-card">
        <legend className="settings-section-title">Color theme</legend>
        <div className="theme-options">
          {(["light", "dark"] as const).map((option) => (
            <button key={option} type="button" aria-pressed={theme === option} onClick={() => chooseTheme(option)} className={`theme-option${theme === option ? " theme-option-active" : ""}`}>
              <span className={`theme-preview theme-preview-${option}`} aria-hidden="true"><span /><span /></span>
              <span><strong>{option === "light" ? "Light" : "Dark"}</strong><small>{option === "light" ? "Bright canvas and neutral surfaces" : "Low-light creative workspace"}</small></span>
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/* ─── Text Prompts panel ────────────────────────────────────────────────────── */

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function TextPromptsPanel() {
  const [drafts, setDrafts] = useState<SystemPromptSettings>(() => loadSystemPromptSettings());
  const [savedFlash, setSavedFlash] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    const refresh = () => setDrafts(loadSystemPromptSettings());
    const refreshFromStorage = (event: StorageEvent) => {
      if (event.key === "aiui-system-prompts") refresh();
    };
    window.addEventListener("aiui-system-prompts-changed", refresh);
    window.addEventListener("storage", refreshFromStorage);
    return () => {
      window.removeEventListener("aiui-system-prompts-changed", refresh);
      window.removeEventListener("storage", refreshFromStorage);
    };
  }, []);

  const updatePreset = (id: string, patch: Partial<SystemPromptPreset>) => {
    setDrafts((current) => ({ ...current, presets: current.presets.map((preset) => preset.id === id ? { ...preset, ...patch } : preset) }));
  };

  const addPreset = () => {
    if (drafts.presets.length >= 100) return;
    const preset: SystemPromptPreset = { id: uid("prompt"), name: "New prompt", tags: [], content: drafts.agent };
    setDrafts((current) => ({ ...current, presets: [...current.presets, preset] }));
    setFeedback("New prompt added. Name it and save changes.");
  };

  const duplicatePreset = (preset: SystemPromptPreset) => {
    if (drafts.presets.length >= 100) return;
    setDrafts((current) => ({ ...current, presets: [...current.presets, { ...preset, id: uid("prompt"), name: `${preset.name} copy`.slice(0, 80) }] }));
  };

  const handleSave = () => {
    saveSystemPromptSettings(drafts);
    setSavedFlash(true);
    setFeedback("System prompts saved");
    setTimeout(() => setSavedFlash(false), 1500);
  };

  return (
    <div className="settings-panel-stack">
      <div>
        <h2 className="settings-heading">System prompts</h2>
        <p className="settings-description">Set the global AI behavior, then create named presets that can be selected on individual AI Agent nodes. Tags help organize presets and are not sent to the model.</p>
      </div>

      <section className="settings-section-card">
        <div className="settings-section-title">Global default</div>
        <p id="global-agent-description" className="settings-description">Used by chat, Quick Assist, and AI Agent nodes that do not choose a preset. Code-owned output contracts remain enforced for structured tasks.</p>
        <label htmlFor="global-agent-prompt" className="sr-only">Global default system prompt</label>
        <textarea id="global-agent-prompt" aria-describedby="global-agent-description" value={drafts.agent} onChange={(event) => setDrafts((current) => ({ ...current, agent: event.target.value }))} rows={6} spellCheck={false} className="settings-textarea" />
        <button type="button" className="settings-button settings-button-secondary" onClick={() => setDrafts((current) => ({ ...current, agent: DEFAULT_AGENT_PROMPT }))}>Restore default text</button>
      </section>

      <section className="settings-panel-stack" aria-labelledby="prompt-presets-heading">
        <div className="settings-row settings-row-between">
          <div>
            <h3 id="prompt-presets-heading" className="settings-section-title">Agent presets</h3>
            <p className="settings-description">Each preset is available from the System prompt selector on AI Agent nodes, as a custom assessment type on Vision nodes, and per slot on Listing Set nodes (it replaces that slot\u2019s built-in instruction). On a Vision node the preset text replaces the built-in task instruction; the output format (text or JSON) stays code-controlled.</p>
          </div>
          <button type="button" className="settings-button settings-button-primary" onClick={addPreset} disabled={drafts.presets.length >= 100}>Add prompt</button>
        </div>

        {drafts.presets.length >= 100 && <p role="alert" className="settings-description">The preset limit is 100. Delete a preset before adding another.</p>}
        {drafts.presets.length === 0 ? (
          <div className="settings-empty">No prompt presets yet. Add one when an agent needs a specialized role or policy.</div>
        ) : drafts.presets.map((preset) => (
          <article key={preset.id} className="settings-section-card settings-prompt-card">
            <div className="settings-grid-two">
              <label className="settings-field">Name<input aria-label="Prompt name" value={preset.name} maxLength={80} onChange={(event) => updatePreset(preset.id, { name: event.target.value })} className="settings-input" /></label>
              <label className="settings-field">Tags<input aria-label={`${preset.name} tags`} value={preset.tags.join(", ")} placeholder="brand, product, concise" onChange={(event) => updatePreset(preset.id, { tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, 12) })} className="settings-input" /><span className="settings-field-hint">Up to 12 comma-separated tags</span></label>
            </div>
            <label className="settings-field">System prompt<textarea aria-label={`${preset.name} system prompt`} value={preset.content} rows={6} spellCheck={false} onChange={(event) => updatePreset(preset.id, { content: event.target.value })} className="settings-textarea" /></label>
            <div className="settings-row">
              <button type="button" className="settings-button settings-button-secondary" disabled={drafts.presets.length >= 100} onClick={() => duplicatePreset(preset)}>Duplicate</button>
              <button type="button" className="settings-button settings-button-danger" onClick={() => setDrafts((current) => ({ ...current, presets: current.presets.filter((item) => item.id !== preset.id) }))}>Delete</button>
            </div>
          </article>
        ))}
      </section>

      <div className="settings-row settings-row-between">
        <span role="status" aria-live="polite" className="settings-feedback">{feedback}</span>
        <button id="text-prompts-save" type="button" className="settings-button settings-button-primary" onClick={handleSave}>{savedFlash ? "Saved" : "Save changes"}</button>
      </div>
    </div>
  );
}

/* ─── Text Rendering panel ─────────────────────────────────────────────────── */

function TextRenderingPanel() {
  const [settings, setSettings] = useState<TextRenderingSettings>(() => loadTextRenderingSettings());
  const [fonts, setFonts] = useState<TextFont[]>(() => loadTextFonts());
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const saveSettings = (patch: Partial<TextRenderingSettings>) => {
    const next = normalizeTextRenderingSettings({ ...settings, ...patch });
    setSettings(next);
    saveTextRenderingSettings(next);
  };

  const uploadFont = async (file: File) => {
    setUploading(true);
    setNotice(null);
    try {
      const payload = new FormData();
      payload.set("font", file);
      const { data: { session } } = await createClient().auth.getSession();
      const response = await fetch("/api/text-fonts", { method: "POST", headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : undefined, body: payload });
      const result = await response.json().catch(() => ({})) as { font?: TextFont; error?: string };
      if (!response.ok || !result.font) throw new Error(result.error ?? "Font upload failed");
      const next = [...fonts.filter((font) => font.id !== result.font!.id && font.family !== result.font!.family), result.font];
      setFonts(next);
      saveTextFonts(next);
      setNotice(`Added ${result.font.family}. It is now available in Text Content nodes.`);
    } catch (error: unknown) {
      setNotice(error instanceof Error ? error.message : "Font upload failed");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      <div>
        <h2 style={{ fontSize: 17, fontWeight: 600, color: "rgba(255,255,255,0.9)", margin: 0 }}>Text Rendering</h2>
        <p style={{ fontSize: 12, color: "rgba(255,255,255,0.35)", margin: "6px 0 0", lineHeight: 1.5 }}>Global defaults for deterministic image overlays. Individual Text Content nodes can override the font, colors, and alignment.</p>
      </div>

      <section style={{ padding: 16, border: "1px solid rgba(249,115,22,0.18)", background: "rgba(249,115,22,0.035)", borderRadius: 12, display: "flex", flexDirection: "column", gap: 14 }}>
        <div><div style={{ color: "rgba(255,255,255,0.86)", fontSize: 13, fontWeight: 600 }}>Rendering defaults</div><div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 3 }}>Used by new Text Content nodes and the deterministic renderer.</div></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: 600, letterSpacing: "0.05em" }}>TITLE SIZE
            <input type="number" min="24" max="240" value={settings.defaultTitleSize} onChange={(event) => saveSettings({ defaultTitleSize: Number(event.target.value) })} style={{ background: "rgba(0,0,0,0.18)", color: "rgba(255,255,255,0.85)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 7, padding: "7px 9px", outline: "none" }} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: 600, letterSpacing: "0.05em" }}>BODY SIZE
            <input type="number" min="12" max="120" value={settings.defaultBodySize} onChange={(event) => saveSettings({ defaultBodySize: Number(event.target.value) })} style={{ background: "rgba(0,0,0,0.18)", color: "rgba(255,255,255,0.85)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 7, padding: "7px 9px", outline: "none" }} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: 600, letterSpacing: "0.05em" }}>DEFAULT TEXT
            <input type="color" value={settings.defaultTextColor} aria-label="Default text color" onChange={(event) => saveSettings({ defaultTextColor: event.target.value.toUpperCase() })} style={{ width: "100%", height: 34, padding: 2, borderRadius: 7, border: "1px solid rgba(255,255,255,0.1)", background: "rgba(0,0,0,0.18)" }} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: 600, letterSpacing: "0.05em" }}>DEFAULT ACCENT
            <input type="color" value={settings.defaultAccentColor} aria-label="Default accent color" onChange={(event) => saveSettings({ defaultAccentColor: event.target.value.toUpperCase() })} style={{ width: "100%", height: 34, padding: 2, borderRadius: 7, border: "1px solid rgba(255,255,255,0.1)", background: "rgba(0,0,0,0.18)" }} />
          </label>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: 600, letterSpacing: "0.05em" }}>DEFAULT FONT
            <select value={fontOptions(fonts).includes(settings.defaultFontFamily) ? settings.defaultFontFamily : "Arial"} onChange={(event) => saveSettings({ defaultFontFamily: event.target.value })} style={{ background: "rgba(0,0,0,0.18)", color: "rgba(255,255,255,0.85)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 7, padding: "7px 9px", outline: "none" }}>{fontOptions(fonts).map((family) => <option key={family} value={family}>{family}</option>)}</select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: 600, letterSpacing: "0.05em" }}>ALIGNMENT
            <select value={settings.defaultAlignment} onChange={(event) => saveSettings({ defaultAlignment: event.target.value as TextRenderingSettings["defaultAlignment"] })} style={{ background: "rgba(0,0,0,0.18)", color: "rgba(255,255,255,0.85)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 7, padding: "7px 9px", outline: "none" }}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: 600, letterSpacing: "0.05em" }}>OUTPUT
            <select value={settings.outputFormat} onChange={(event) => saveSettings({ outputFormat: event.target.value as TextRenderingSettings["outputFormat"] })} style={{ background: "rgba(0,0,0,0.18)", color: "rgba(255,255,255,0.85)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 7, padding: "7px 9px", outline: "none" }}><option value="png">PNG</option><option value="webp">WebP</option></select>
          </label>
        </div>
        <button type="button" onClick={() => { setSettings({ ...DEFAULT_TEXT_RENDERING_SETTINGS }); saveTextRenderingSettings(DEFAULT_TEXT_RENDERING_SETTINGS); }} style={{ alignSelf: "flex-start", padding: "7px 10px", borderRadius: 7, border: "1px solid rgba(255,255,255,0.14)", background: "transparent", color: "rgba(255,255,255,0.6)", cursor: "pointer", fontSize: 11 }}>Reset rendering defaults</button>
      </section>

      <section style={{ padding: 16, border: "1px solid rgba(56,189,248,0.18)", background: "rgba(56,189,248,0.035)", borderRadius: 12, display: "flex", flexDirection: "column", gap: 12 }}>
        <div><div style={{ color: "rgba(255,255,255,0.86)", fontSize: 13, fontWeight: 600 }}>Uploaded fonts</div><div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 3, lineHeight: 1.45 }}>Upload licensed <code>.ttf</code>, <code>.otf</code>, <code>.woff</code>, or <code>.woff2</code> files (10 MB max). Fonts are stored with your app assets and can be selected by Text Content nodes.</div></div>
        <input ref={inputRef} type="file" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadFont(file); }} />
        <button type="button" disabled={uploading} onClick={() => inputRef.current?.click()} style={{ alignSelf: "flex-start", padding: "8px 12px", borderRadius: 7, border: "1px solid rgba(56,189,248,0.35)", background: "rgba(56,189,248,0.1)", color: "#7dd3fc", cursor: uploading ? "default" : "pointer", fontSize: 11, fontWeight: 600 }}>{uploading ? "Uploading…" : "Upload font"}</button>
        {notice && <div role="status" aria-live="polite" style={{ fontSize: 11, lineHeight: 1.45, color: notice.startsWith("Added") ? "#86efac" : "#fca5a5" }}>{notice}</div>}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {fonts.length ? fonts.map((font) => <div key={font.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "8px 9px", borderRadius: 7, background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)" }}><div style={{ minWidth: 0 }}><div style={{ color: "rgba(255,255,255,0.8)", fontSize: 12, fontFamily: font.family }}>{font.family}</div><div style={{ color: "rgba(255,255,255,0.35)", fontSize: 10, marginTop: 2 }}>{font.format.toUpperCase()} · uploaded</div></div><button type="button" onClick={() => { const next = fonts.filter((item) => item.id !== font.id); setFonts(next); saveTextFonts(next); if (settings.defaultFontFamily === font.family) saveSettings({ defaultFontFamily: "Arial" }); }} style={{ border: "1px solid rgba(248,113,113,0.25)", background: "rgba(248,113,113,0.06)", color: "#fca5a5", borderRadius: 6, padding: "4px 7px", cursor: "pointer", fontSize: 10 }}>Remove</button></div>) : <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 11 }}>No custom fonts uploaded. Built-in fallback fonts remain available.</div>}
        </div>
      </section>
    </div>
  );
}

/* ─── Debug panel ───────────────────────────────────────────────────────────── */

function DebugPanel() {
  const debugMode     = useWorkflowStore((s) => s.debugMode);
  const toggleDebug   = useWorkflowStore((s) => s.toggleDebug);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      <div>
        <h2 style={{ fontSize: "15px", fontWeight: 600, color: "rgba(255,255,255,0.9)", margin: 0, marginBottom: "4px" }}>Debug</h2>
        <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.35)", margin: 0 }}>
          Only visible when <code style={{ fontFamily: "monospace", color: "rgba(251,146,60,0.8)" }}>NEXT_PUBLIC_DEBUG=true</code>
        </p>
      </div>

      {/* Simulate generation */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", padding: "14px 16px", borderRadius: "10px", background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
          <span style={{ fontSize: "13px", fontWeight: 500, color: "rgba(255,255,255,0.85)" }}>Simulate generation</span>
          <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.35)", lineHeight: 1.5 }}>
            Skip the real API call — fake a 5-second generation and log the payload to the server console.
          </span>
        </div>
        <button
          onClick={toggleDebug}
          style={{
            flexShrink: 0,
            width: "40px",
            height: "22px",
            borderRadius: "11px",
            border: "none",
            cursor: "pointer",
            padding: "2px",
            background: debugMode ? "rgba(251,146,60,0.8)" : "rgba(255,255,255,0.12)",
            transition: "background 200ms",
            display: "flex",
            alignItems: "center",
          }}
        >
          <div style={{
            width: "18px",
            height: "18px",
            borderRadius: "50%",
            background: "#fff",
            transform: debugMode ? "translateX(18px)" : "translateX(0px)",
            transition: "transform 200ms cubic-bezier(0.34,1.56,0.64,1)",
            boxShadow: "0 1px 3px rgba(0,0,0,0.4)",
          }} />
        </button>
      </div>
    </div>
  );
}

/* ─── Main modal ─────────────────────────────────────────────────────────────── */

export default function SettingsModal({ onClose }: SettingsModalProps) {
  const [activeNav, setActiveNav]             = useState<NavId>("appearance");
  const [navQuery, setNavQuery]               = useState("");
  const [customConfigured, setCustomConfigured] = useState(() => !!loadCustomProviderConfig().baseUrl.trim());
  const [modelProviders, setModelProviders]   = useState<Record<string, ProviderId>>(() => loadModelProviders());
  const [azureDeployments, setAzureDeployments] = useState<Record<string, string>>(() => loadAzureEndpoints());
  const [azureBaseUrl, setAzureBaseUrl]               = useState(() => loadAzureBaseUrl());
  const [azureTextDeployment, setAzureTextDeployment] = useState(() => loadAzureTextDeployment());
  const [azureTextModelName, setAzureTextModelName]   = useState(() => loadAzureTextModelName());
  const [kieKeyStatus, setKieKeyStatus]               = useState<"unknown" | "set" | "unset">("unknown");
  const [azureKeyStatus, setAzureKeyStatus]   = useState<"unknown" | "set" | "unset">("unknown");
  const [codexStatus, setCodexStatus]         = useState<CodexStatus>({ kind: "unknown" });
  const setKieKeySet    = useWorkflowStore((s) => s.setKieKeySet);
  const setAzureKeySet  = useWorkflowStore((s) => s.setAzureKeySet);
  const overlayRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  async function authHeader(): Promise<Record<string, string>> {
    const { data: { session } } = await createClient().auth.getSession();
    const h: Record<string, string> = {};
    if (session?.access_token) h["Authorization"] = `Bearer ${session.access_token}`;
    return h;
  }

  const refreshCodexStatus = useCallback(() => {
    fetch("/api/settings/codex-status")
      .then((r) => r.json())
      .then((d: { ready: boolean; installed: boolean; authFound: boolean }) =>
        setCodexStatus(d.ready ? { kind: "ready" } : { kind: "not_ready", installed: d.installed, authFound: d.authFound })
      )
      .catch(() => setCodexStatus({ kind: "not_ready", installed: false, authFound: false }));
  }, []);

  useEffect(() => {
    const refresh = () => setCustomConfigured(!!loadCustomProviderConfig().baseUrl.trim());
    window.addEventListener("aiui-custom-provider-config-changed", refresh);
    return () => window.removeEventListener("aiui-custom-provider-config-changed", refresh);
  }, []);

  /* Load persisted data on mount */
  useEffect(() => {
    // Check if Kie key is saved on the server
    authHeader().then((h) =>
      fetch("/api/settings/kie-key", { headers: h })
        .then((r) => r.json())
        .then((d) => setKieKeyStatus(d.hasToken ? "set" : "unset"))
        .catch(() => setKieKeyStatus("unset"))
    );
    // Check if Azure key is saved on the server
    authHeader().then((h) =>
      fetch("/api/settings/azure-key", { headers: h })
        .then((r) => r.json())
        .then((d) => setAzureKeyStatus(d.hasToken ? "set" : "unset"))
        .catch(() => setAzureKeyStatus("unset"))
    );
    // Check whether the server has a working codex-imagegen + codex login
    refreshCodexStatus();
  }, [refreshCodexStatus]);

  /* Dialog focus: enter on Close, trap Tab within Settings, restore opener. */
  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => closeRef.current?.focus());
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onClose(); return; }
      if (e.key !== "Tab" || !modalRef.current) return;
      const focusable = Array.from(modalRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", handler);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handler);
      openerRef.current?.focus();
    };
  }, [onClose]);

  /* Close on backdrop click */
  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === overlayRef.current) onClose();
  };

  const handleProviderChange = (modelId: string, v: ProviderId) => {
    const next = { ...modelProviders, [modelId]: v };
    saveModelProviders(next);
    setModelProviders(next);
  };

  const handleDeploymentChange = (modelId: string, v: string) => {
    setAzureDeployments((prev) => {
      const next = { ...prev, [modelId]: v };
      saveAzureEndpoints(next);
      return next;
    });
  };

  const handleBaseUrlChange = (v: string) => {
    setAzureBaseUrl(v);
    saveAzureBaseUrl(v);
  };

  const handleKieKeySave = async (token: string) => {
    const h = await authHeader();
    const res = await fetch("/api/settings/kie-key", {
      method: "POST",
      headers: { ...h, "Content-Type": "application/json" },
      body: JSON.stringify({ kieApiToken: token }),
    });
    if (!res.ok) throw new Error((await res.json()).error ?? "Failed to save");
    setKieKeyStatus("set");
    setKieKeySet(true);
  };

  const handleKieKeyDelete = async () => {
    const h = await authHeader();
    await fetch("/api/settings/kie-key", { method: "DELETE", headers: h });
    setKieKeyStatus("unset");
    setKieKeySet(false);
  };

  const handleAzureKeySave = async (key: string) => {
    const h = await authHeader();
    const res = await fetch("/api/settings/azure-key", {
      method: "POST",
      headers: { ...h, "Content-Type": "application/json" },
      body: JSON.stringify({ azureApiKey: key }),
    });
    if (!res.ok) throw new Error((await res.json()).error ?? "Failed to save");
    setAzureKeyStatus("set");
    setAzureKeySet(true);
  };

  const handleAzureKeyDelete = async () => {
    const h = await authHeader();
    await fetch("/api/settings/azure-key", { method: "DELETE", headers: h });
    setAzureKeyStatus("unset");
    setAzureKeySet(false);
  };

  const handleAzureTextDeploymentChange = (v: string) => {
    setAzureTextDeployment(v);
    saveAzureTextDeployment(v);
  };

  const handleAzureTextModelNameChange = (v: string) => {
    setAzureTextModelName(v);
    saveAzureTextModelName(v);
  };

  return (
    <>
      {/* ── Keyframe animations ── */}
      <style>{`
        @keyframes settingsOverlayIn {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        @keyframes settingsModalIn {
          from { opacity: 0; transform: translate(-50%, -48%) scale(0.96); }
          to   { opacity: 1; transform: translate(-50%, -50%) scale(1); }
        }
        @keyframes skeleton-pulse {
          0%, 100% { opacity: 1; }
          50%       { opacity: 0.4; }
        }
      `}</style>

      {/* ── Backdrop ── */}
      <div
        ref={overlayRef}
        onClick={handleOverlayClick}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 9999,
          background: "rgba(0, 0, 0, 0.65)",
          backdropFilter: "blur(4px)",
          WebkitBackdropFilter: "blur(4px)",
          animation: "settingsOverlayIn 180ms ease both",
        }}
      />

      {/* ── Modal shell ── */}
      <div
        id="settings-modal"
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        style={{
          position: "fixed",
          left: "50%",
          top: "50%",
          transform: "translate(-50%, -50%)",
          zIndex: 10000,
          width: "min(92vw, 1080px)",
          height: "min(84vh, 760px)",
          display: "flex",
          borderRadius: "18px",
          background: "rgba(10, 11, 14, 0.98)",
          border: "1px solid rgba(255,255,255,0.08)",
          boxShadow: "0 32px 80px rgba(0,0,0,0.8), 0 4px 20px rgba(0,0,0,0.5)",
          overflow: "hidden",
          animation: "settingsModalIn 220ms cubic-bezier(0.22,1,0.36,1) both",
        }}
      >
        {/* ── Left sidebar ── */}
        <div
          style={{
            width: "224px",
            flexShrink: 0,
            borderRight: "1px solid rgba(255,255,255,0.06)",
            display: "flex",
            flexDirection: "column",
            padding: "20px 12px",
            gap: "2px",
          }}
        >
          {/* Title */}
          <div
            style={{
              fontSize: "14px",
              fontWeight: 600,
              color: "rgba(255,255,255,0.6)",
              padding: "4px 10px 14px",
              letterSpacing: "0.01em",
            }}
          >
            Settings
          </div>

          {/* Search */}
          <label style={{ display: "block", padding: "0 4px 10px" }}>
            <span className="sr-only">Search settings</span>
            <input
              type="search"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              placeholder="Search settings…"
              aria-label="Search settings"
              className="settings-input"
              style={{ padding: "7px 10px", fontSize: 12 }}
            />
          </label>

          {/* Grouped nav */}
          <nav aria-label="Settings sections" style={{ display: "flex", flexDirection: "column", gap: 2, overflowY: "auto", minHeight: 0 }}>
            {(() => {
              const q = navQuery.trim().toLowerCase();
              const groups = NAV_GROUPS.map((group) => {
                const items = group.ids
                  .map((gid) => NAV.find((item) => item.id === gid))
                  .filter((item): item is (typeof NAV)[number] => !!item)
                  .filter((item) => !q || `${item.label} ${NAV_KEYWORDS[item.id]} ${NAV_DESCRIPTIONS[item.id]}`.toLowerCase().includes(q));
                return { group, items };
              }).filter(({ items }) => items.length > 0);
              const shown = groups.reduce((total, { items }) => total + items.length, 0);
              return (
                <>
                  {groups.map(({ group, items }) => (
                    <div key={group.label} role="group" aria-label={group.label} style={{ display: "flex", flexDirection: "column", gap: 2, marginBottom: 8 }}>
                      <div style={{ padding: "6px 10px 4px", fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ui-text-faint)" }}>{group.label}</div>
                      {items.map((item) => {
                        const isActive = activeNav === item.id;
                        const status =
                          item.id === "api-keys" ? (kieKeyStatus === "set" ? "ok" : kieKeyStatus === "unset" ? "warn" : null)
                          : item.id === "custom-provider" ? (customConfigured ? "ok" : null)
                          : null;
                        return (
                          <button
                            key={item.id}
                            id={`settings-nav-${item.id}`}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => setActiveNav(item.id)}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "9px",
                              padding: "8px 10px",
                              borderRadius: "8px",
                              border: "none",
                              cursor: "pointer",
                              background: isActive ? "rgba(255,255,255,0.07)" : "transparent",
                              color: isActive ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.4)",
                              fontSize: "13px",
                              fontWeight: isActive ? 500 : 400,
                              textAlign: "left",
                              transition: "background 130ms ease, color 130ms ease",
                              width: "100%",
                            }}
                            onMouseEnter={(e) => {
                              if (!isActive) {
                                (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,255,255,0.04)";
                                (e.currentTarget as HTMLButtonElement).style.color = "rgba(255,255,255,0.6)";
                              }
                            }}
                            onMouseLeave={(e) => {
                              if (!isActive) {
                                (e.currentTarget as HTMLButtonElement).style.background = "transparent";
                                (e.currentTarget as HTMLButtonElement).style.color = "rgba(255,255,255,0.4)";
                              }
                            }}
                          >
                            <span style={{ opacity: isActive ? 1 : 0.6, flexShrink: 0 }}>{item.icon}</span>
                            <span style={{ flex: 1, minWidth: 0 }}>{item.label}</span>
                            {status && (
                              <span
                                role="img"
                                aria-label={status === "ok" ? "Configured" : "Not configured"}
                                title={status === "ok" ? "Configured" : "Not configured"}
                                style={{ width: 7, height: 7, borderRadius: "50%", flexShrink: 0, background: status === "ok" ? "#34d399" : "#f59e0b" }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  {shown === 0 && (
                    <p role="status" className="settings-description" style={{ padding: "6px 10px" }}>No settings match “{navQuery}”.</p>
                  )}
                </>
              );
            })()}
          </nav>
        </div>

        {/* ── Right content ── */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          {/* Top bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              padding: "14px 20px",
              borderBottom: "1px solid rgba(255,255,255,0.05)",
              flexShrink: 0,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <h2 className="settings-heading" style={{ fontSize: 15 }}>{NAV.find((item) => item.id === activeNav)?.label}</h2>
              <p className="settings-description" style={{ margin: "2px 0 0" }}>{NAV_DESCRIPTIONS[activeNav]}</p>
            </div>
            <button
              id="settings-close"
              ref={closeRef}
              onClick={onClose}
              aria-label="Close settings"
              title="Close (Esc)"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "28px",
                height: "28px",
                borderRadius: "7px",
                border: "none",
                cursor: "pointer",
                background: "rgba(255,255,255,0.05)",
                color: "rgba(255,255,255,0.4)",
                transition: "background 130ms ease, color 130ms ease",
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,255,255,0.1)";
                (e.currentTarget as HTMLButtonElement).style.color = "rgba(255,255,255,0.8)";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,255,255,0.05)";
                (e.currentTarget as HTMLButtonElement).style.color = "rgba(255,255,255,0.4)";
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Scrollable body */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "28px 28px 40px",
            }}
          >
            {activeNav === "appearance" && <AppearancePanel />}
            {activeNav === "api-keys" && (
              <ApiKeysPanel
                azureBaseUrl={azureBaseUrl}
                onBaseUrlChange={handleBaseUrlChange}
                kieKeyStatus={kieKeyStatus}
                onKieKeySave={handleKieKeySave}
                onKieKeyDelete={handleKieKeyDelete}
                azureKeyStatus={azureKeyStatus}
                onAzureKeySave={handleAzureKeySave}
                onAzureKeyDelete={handleAzureKeyDelete}
                codexStatus={codexStatus}
                onCodexLoginSuccess={refreshCodexStatus}
              />
            )}
            {activeNav === "image-models" && (
              <ImageModelsPanel
                providers={modelProviders}
                onProviderChange={handleProviderChange}
                azureDeployments={azureDeployments}
                onDeploymentChange={handleDeploymentChange}
              />
            )}
            {activeNav === "video-models" && (
              <VideoModelsPanel
                providers={modelProviders}
                onProviderChange={handleProviderChange}
                azureDeployments={azureDeployments}
                onDeploymentChange={handleDeploymentChange}
              />
            )}
            {activeNav === "text-models" && (
              <TextModelsPanel
                azureKeyStatus={azureKeyStatus}
                azureBaseUrl={azureBaseUrl}
                azureTextDeployment={azureTextDeployment}
                azureTextModelName={azureTextModelName}
                onDeploymentChange={handleAzureTextDeploymentChange}
                onModelNameChange={handleAzureTextModelNameChange}
              />
            )}
            {activeNav === "custom-provider" && <CustomProviderPanel />}
            {activeNav === "text-prompts" && <TextPromptsPanel />}
            {activeNav === "text-rendering" && <TextRenderingPanel />}
            {activeNav === "debug" && IS_DEBUG && <DebugPanel />}
          </div>
        </div>
      </div>
    </>
  );
}
