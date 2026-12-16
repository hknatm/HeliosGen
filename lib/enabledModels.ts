// Which models the owner has switched off. Every model in modelConfig.ts and
// models.ts is on by default; only the switched-off ids are stored. Lookups by
// id (saved workflows, history) ignore this list, so turning a model off hides
// it from pickers without breaking anything that already uses it.
import { useMemo, useSyncExternalStore } from "react";

export const DISABLED_MODELS_KEY = "aiui-disabled-models";
export const DISABLED_MODELS_EVENT = "aiui-disabled-models-changed";

/** Parses the stored value; anything malformed means "nothing disabled". */
export function parseDisabledModels(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? [...new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0))]
      : [];
  } catch {
    return [];
  }
}

/** Returns a new list with `id` switched on or off. */
export function withModelEnabled(disabled: readonly string[], id: string, enabled: boolean): string[] {
  const rest = disabled.filter((item) => item !== id);
  return enabled ? rest : [...rest, id];
}

/**
 * Pickers should show enabled models, plus the one currently selected so an
 * existing node or workflow never ends up pointing at a missing option.
 */
export function pickableModels<T extends { id: string }>(
  models: readonly T[],
  disabled: ReadonlySet<string>,
  selectedId?: string,
): T[] {
  return models.filter((model) => !disabled.has(model.id) || model.id === selectedId);
}

export function loadDisabledModels(): string[] {
  try {
    return parseDisabledModels(localStorage.getItem(DISABLED_MODELS_KEY));
  } catch {
    return [];
  }
}

export function saveDisabledModels(ids: readonly string[]): void {
  try {
    localStorage.setItem(DISABLED_MODELS_KEY, JSON.stringify(ids));
    window.dispatchEvent(new CustomEvent(DISABLED_MODELS_EVENT));
  } catch { /* storage unavailable */ }
}

function subscribe(onChange: () => void) {
  window.addEventListener(DISABLED_MODELS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(DISABLED_MODELS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readRaw(): string {
  try {
    return localStorage.getItem(DISABLED_MODELS_KEY) ?? "";
  } catch {
    return "";
  }
}

/** The set of switched-off model ids; re-renders when it changes. */
export function useDisabledModels(): ReadonlySet<string> {
  const raw = useSyncExternalStore(subscribe, readRaw, () => "");
  return useMemo(() => new Set(parseDisabledModels(raw)), [raw]);
}
