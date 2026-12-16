// Pure core of workflow export/import: which strings are media, how paths are
// rewritten, and how an imported (untrusted) manifest is validated and reset.
// Zip building, network and storage live in exportWorkflow.ts / importWorkflow.ts.
import type { Edge, Node } from "@xyflow/react";
import type { NodeData, Space } from "./store";

export const WORKFLOW_FORMAT = "heliosgen-workflow";
export const WORKFLOW_FORMAT_VERSION = 1;
export const ASSET_PREFIX = "assets/";
export const MAX_IMPORT_NODES = 1000;
export const MAX_IMPORT_EDGES = 5000;

type Json = unknown;

/** A string that points at media worth bundling: app files, http(s) URLs, image/video/audio data URLs. */
export function looksLikeAssetUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  return (
    value.startsWith("/generated/") ||
    value.startsWith("http://") ||
    value.startsWith("https://") ||
    value.startsWith("data:image/") ||
    value.startsWith("data:video/") ||
    value.startsWith("data:audio/")
  );
}

/** Every unique media URL referenced anywhere in `value`. */
export function collectAssetUrls(value: Json, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => collectAssetUrls(item, into));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => collectAssetUrls(item, into));
  else if (looksLikeAssetUrl(value)) into.add(value);
  return into;
}

/** Deep copy with every string found in `map` replaced by its mapped value. */
export function rewriteStrings(value: Json, map: ReadonlyMap<string, string>): Json {
  if (Array.isArray(value)) return value.map((item) => rewriteStrings(item, map));
  if (value && typeof value === "object") {
    const out: Record<string, Json> = {};
    for (const [key, item] of Object.entries(value)) out[key] = rewriteStrings(item, map);
    return out;
  }
  return typeof value === "string" && map.has(value) ? map.get(value)! : value;
}

const EXTENSIONS: Array<[string, string]> = [
  ["mp4", "mp4"], ["webm", "webm"], ["png", "png"], ["gif", "gif"], ["webp", "webp"],
  ["jpeg", "jpg"], ["jpg", "jpg"], ["mpeg", "mp3"], ["mp3", "mp3"], ["wav", "wav"], ["ogg", "ogg"],
];

/** File extension for an asset: content type first, then the URL's own extension. */
export function assetExtension(url: string, contentType = ""): string {
  const type = contentType.toLowerCase();
  for (const [needle, ext] of EXTENSIONS) if (type.includes(needle)) return ext;
  if (type.startsWith("audio/")) return "m4a";
  const match = url.split(/[?#]/)[0].match(/\.([a-z0-9]{2,4})$/i);
  if (match) return match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
  return "bin";
}

/** Content type for a bundled file name; unknown extensions are rejected on import. */
export function assetContentType(name: string): string | null {
  const types: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
    mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg",
  };
  return types[name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

export function safeFileName(name: string): string {
  return (name || "workflow").replace(/[^\w.-]+/g, "_").replace(/\.{2,}/g, "_").replace(/^[_.]+|[_.]+$/g, "").slice(0, 60) || "workflow";
}

export interface WorkflowManifest {
  format: typeof WORKFLOW_FORMAT;
  version: number;
  exportedAt: string;
  name: string;
  workflow: {
    name: string;
    nodes: Node<NodeData>[];
    edges: Edge[];
    nodeCounters: Record<string, number>;
    viewport?: { x: number; y: number; zoom: number };
    createdAt: number;
  };
}

/** Manifest for a space, with media URLs swapped for their bundled `assets/…` paths. */
export function buildManifest(space: Space, urlToPath: ReadonlyMap<string, string>, now = new Date()): WorkflowManifest {
  return {
    format: WORKFLOW_FORMAT,
    version: WORKFLOW_FORMAT_VERSION,
    exportedAt: now.toISOString(),
    name: space.name,
    workflow: {
      name: space.name,
      nodes: space.nodes.map((node) => ({ ...node, data: rewriteStrings(node.data, urlToPath) as NodeData })),
      edges: space.edges,
      nodeCounters: space.nodeCounters,
      viewport: space.viewport,
      createdAt: space.createdAt,
    },
  };
}

export interface ParsedWorkflow {
  name: string;
  nodes: Node<NodeData>[];
  edges: Edge[];
  nodeCounters: Record<string, number>;
  viewport?: { x: number; y: number; zoom: number };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Runtime state that must not survive an import: a node exported mid-run would
 * otherwise sit on "running" forever with a task that no longer exists.
 */
export function resetRuntimeState(data: NodeData): NodeData {
  const next: NodeData = { ...data };
  if (next.status === "running" || next.status === "pending") next.status = "idle";
  if (typeof next.taskId === "string") delete next.taskId;
  if (Array.isArray(next.listingSlots)) {
    next.listingSlots = next.listingSlots.map((slot) => (slot.status === "running" ? { ...slot, status: "idle" as const } : slot));
  }
  if (Array.isArray(next.generations)) {
    next.generations = (next.generations as Array<Record<string, unknown>>).map((gen) =>
      gen && (gen.status === "running" || gen.status === "pending") ? { ...gen, status: "error", error: "Interrupted before the workflow was exported." } : gen,
    ) as NodeData["generations"];
  }
  return next;
}

/** Validates an untrusted manifest and returns a clean workflow; throws a readable message on failure. */
export function parseManifest(text: string): ParsedWorkflow {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new Error("workflow.json is not valid JSON");
  }
  if (!isRecord(manifest) || manifest.format !== WORKFLOW_FORMAT) throw new Error("this file is not a HeliosGen workflow export");
  if (finiteNumber(manifest.version) && manifest.version > WORKFLOW_FORMAT_VERSION) {
    throw new Error("this workflow was exported by a newer version of HeliosGen");
  }

  const workflow = isRecord(manifest.workflow) ? manifest.workflow : {};
  const rawNodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
  const rawEdges = Array.isArray(workflow.edges) ? workflow.edges : [];
  if (rawNodes.length === 0) throw new Error("the workflow has no nodes");
  if (rawNodes.length > MAX_IMPORT_NODES) throw new Error(`the workflow has too many nodes (limit ${MAX_IMPORT_NODES})`);
  if (rawEdges.length > MAX_IMPORT_EDGES) throw new Error(`the workflow has too many connections (limit ${MAX_IMPORT_EDGES})`);

  const ids = new Set<string>();
  const nodes: Node<NodeData>[] = [];
  for (const raw of rawNodes) {
    if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id || typeof raw.type !== "string" || !isRecord(raw.position)
      || !finiteNumber(raw.position.x) || !finiteNumber(raw.position.y)) {
      throw new Error("the workflow contains a damaged node");
    }
    if (ids.has(raw.id)) throw new Error(`the workflow has two nodes with the id "${raw.id}"`);
    ids.add(raw.id);
    const data = isRecord(raw.data) ? (raw.data as NodeData) : ({ label: raw.type } as NodeData);
    nodes.push({ ...(raw as unknown as Node<NodeData>), selected: false, data: resetRuntimeState(data) });
  }

  // Edges that point at missing nodes would crash the canvas, so drop them.
  const edges = rawEdges.filter((edge): edge is Edge =>
    isRecord(edge) && typeof edge.id === "string" && typeof edge.source === "string" && typeof edge.target === "string"
    && ids.has(edge.source) && ids.has(edge.target));

  const nodeCounters: Record<string, number> = {};
  if (isRecord(workflow.nodeCounters)) {
    for (const [key, value] of Object.entries(workflow.nodeCounters)) if (finiteNumber(value)) nodeCounters[key] = value;
  }

  const view = isRecord(workflow.viewport) ? workflow.viewport : null;
  const viewport = view && finiteNumber(view.x) && finiteNumber(view.y) && finiteNumber(view.zoom) && view.zoom > 0
    ? { x: view.x, y: view.y, zoom: view.zoom }
    : undefined;

  const name = typeof workflow.name === "string" && workflow.name.trim()
    ? workflow.name
    : typeof manifest.name === "string" && manifest.name.trim() ? manifest.name : "Imported workflow";

  return { name: name.slice(0, 120), nodes, edges, nodeCounters, viewport };
}
