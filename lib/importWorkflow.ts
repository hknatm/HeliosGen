/**
 * Import a workflow from a `.zip` made by `exportWorkflow.ts`. The manifest is
 * validated first (see `parseManifest`), then each bundled file is uploaded to
 * this server and its `assets/…` reference replaced with the new URL. A file
 * that fails to upload leaves its node without that media and is counted in
 * `skipped`; the rest of the workflow still imports.
 */
import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "./store";
import { readZip } from "./readZip";
import { ASSET_PREFIX, assetContentType, parseManifest, rewriteStrings } from "./workflowPackage";

export interface ImportedWorkflow {
  name: string;
  nodes: Node<NodeData>[];
  edges: Edge[];
  nodeCounters: Record<string, number>;
  viewport?: { x: number; y: number; zoom: number };
  assetCount: number;
  skipped: number;
}

export async function importWorkflowZip(file: File): Promise<ImportedWorkflow> {
  const entries = await readZip(await file.arrayBuffer());

  const manifestEntry = entries.find((entry) => entry.name === "workflow.json");
  if (!manifestEntry) throw new Error("workflow.json not found in the zip");
  const workflow = parseManifest(new TextDecoder().decode(manifestEntry.data));

  const pathToUrl = new Map<string, string>();
  let skipped = 0;
  for (const entry of entries) {
    if (!entry.name.startsWith(ASSET_PREFIX)) continue;
    const contentType = assetContentType(entry.name);
    if (!contentType) { skipped++; continue; }
    try {
      const response = await fetch("/api/upload-asset", {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: entry.data as BodyInit,
      });
      if (!response.ok) throw new Error(`${response.status}`);
      const { cdnUrl } = (await response.json()) as { cdnUrl?: string };
      if (!cdnUrl) throw new Error("no URL returned");
      pathToUrl.set(entry.name, cdnUrl);
    } catch {
      skipped++;
    }
  }

  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({ ...node, data: rewriteStrings(node.data, pathToUrl) as NodeData })),
    assetCount: pathToUrl.size,
    skipped,
  };
}
