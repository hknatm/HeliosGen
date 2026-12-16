/**
 * Export a workflow ("space") to a self-contained `.zip`:
 *
 *   workflow.json       nodes, edges, counters, viewport (media URLs rewritten
 *                       to the bundled files)
 *   assets/<hash>.<ext> every referenced image, video and audio file
 *
 * The zip carries its own media, so it can be restored on another server.
 * Importing is handled by `importWorkflow.ts`.
 */
import { makeZip, type ZipEntry } from "./makeZip";
import type { Space } from "./store";
import { ASSET_PREFIX, assetExtension, buildManifest, collectAssetUrls, safeFileName } from "./workflowPackage";

export { WORKFLOW_FORMAT } from "./workflowPackage";

export interface ExportResult {
  filename: string;
  assetCount: number;
  skipped: number;
}

async function sha16(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest).slice(0, 8)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; contentType: string } {
  const match = dataUrl.match(/^data:([^;,]+);base64,([\s\S]+)$/);
  if (!match) throw new Error("unsupported data URL");
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, contentType: match[1] };
}

async function fetchAsset(url: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (url.startsWith("data:")) return dataUrlToBytes(url);
  const response = await fetch(`/api/download?url=${encodeURIComponent(url)}&filename=asset`);
  if (!response.ok) throw new Error(`${response.status}`);
  return { bytes: new Uint8Array(await response.arrayBuffer()), contentType: response.headers.get("content-type") ?? "" };
}

/**
 * Builds the zip. Media that cannot be fetched (a remote URL the server does
 * not proxy, a deleted file) keeps its original URL and is counted in `skipped`.
 */
export async function buildWorkflowZip(space: Space): Promise<{ blob: Blob; result: ExportResult }> {
  const urls = new Set<string>();
  space.nodes.forEach((node) => collectAssetUrls(node.data, urls));

  const urlToPath = new Map<string, string>();
  const entries: ZipEntry[] = [];
  const seenPaths = new Set<string>();
  let skipped = 0;

  for (const url of urls) {
    try {
      const { bytes, contentType } = await fetchAsset(url);
      const path = `${ASSET_PREFIX}${await sha16(bytes)}.${assetExtension(url, contentType)}`;
      urlToPath.set(url, path);
      if (!seenPaths.has(path)) {
        seenPaths.add(path);
        entries.push({ name: path, data: bytes });
      }
    } catch {
      skipped++;
    }
  }

  const manifest = buildManifest(space, urlToPath);
  entries.unshift({ name: "workflow.json", data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });

  return {
    blob: makeZip(entries),
    result: { filename: `${safeFileName(space.name)}.zip`, assetCount: urlToPath.size, skipped },
  };
}

/** Builds the zip and starts a browser download. */
export async function exportWorkflow(space: Space): Promise<ExportResult> {
  const { blob, result } = await buildWorkflowZip(space);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = result.filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  return result;
}
