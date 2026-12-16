// Starter workflows offered on the dashboard. Each one is built from the app's
// own node types, ships with no media (so it works offline and on any server),
// and wires only handles that exist today. `validateTemplate` is covered by a
// test so a template cannot silently drift out of sync with the nodes.
import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "./store";
import { edgeStyle } from "./edgeStyles";

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  build: () => { nodes: Node<NodeData>[]; edges: Edge[]; nodeCounters: Record<string, number> };
}

type Handle = "prompt" | "image" | "references" | "variables" | "startFrame";

function node(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  data: Partial<NodeData> & { label: string },
): Node<NodeData> {
  return { id, type, position: { x, y }, style: { width, height }, data: { status: "idle", ...data } as NodeData };
}

function edge(source: string, target: string, targetHandle: Handle, sourceHandle?: string): Edge {
  return {
    id: `tpl-${source}-${target}-${targetHandle}`,
    source,
    target,
    targetHandle,
    ...(sourceHandle ? { sourceHandle } : {}),
    animated: false,
    style: edgeStyle(targetHandle),
  };
}

function counters(nodes: Node<NodeData>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of nodes) out[item.type ?? "unknown"] = (out[item.type ?? "unknown"] ?? 0) + 1;
  return out;
}

const NOTE_STYLE = { zIndex: -1001 } as const;

/** Prompt → image: the smallest useful flow. */
function textToImage() {
  const nodes: Node<NodeData>[] = [
    { ...node("tpl-note", "noteNode", -40, -70, 840, 380, {
      label: "Text to image",
      noteText: "Write a prompt on the left, then press Generate on the image node.\nChange the model, ratio and quality on the image node itself.",
      noteColor: "teal",
    }), ...NOTE_STYLE },
    node("tpl-prompt", "promptNode", 0, 0, 380, 260, {
      label: "Text #1",
      prompt: "A ceramic coffee mug on a sunlit oak table, soft morning light, shallow depth of field, photorealistic",
    }),
    node("tpl-image", "generateNode", 460, 0, 300, 300, { label: "Image Generator #1" }),
  ];
  return { nodes, edges: [edge("tpl-prompt", "tpl-image", "prompt")], nodeCounters: counters(nodes) };
}

/** Prompt → image → video: animate a generated still. */
function imageToVideo() {
  const nodes: Node<NodeData>[] = [
    { ...node("tpl-note", "noteNode", -40, -70, 1280, 400, {
      label: "Image to video",
      noteText: "1. Generate the still. 2. It feeds the video node as the start frame. 3. Describe the motion and generate the clip.",
      noteColor: "violet",
    }), ...NOTE_STYLE },
    node("tpl-prompt-image", "promptNode", 0, 0, 340, 240, {
      label: "Text #1",
      prompt: "A lighthouse on a cliff at dusk, waves below, cinematic, 35mm",
    }),
    node("tpl-image", "generateNode", 400, 0, 300, 300, { label: "Image Generator #1" }),
    node("tpl-prompt-video", "promptNode", 760, -20, 340, 200, {
      label: "Text #2",
      prompt: "Slow push-in toward the lighthouse, waves rolling, light slowly fading",
    }),
    node("tpl-video", "videoGeneratorNode", 760, 200, 340, 240, { label: "Video Generator #1" }),
  ];
  return {
    nodes,
    edges: [
      edge("tpl-prompt-image", "tpl-image", "prompt"),
      edge("tpl-image", "tpl-video", "startFrame"),
      edge("tpl-prompt-video", "tpl-video", "prompt"),
    ],
    nodeCounters: counters(nodes),
  };
}

/** Photo → Vision report → AI Agent prompt → image: improve a prompt from what the photo actually shows. */
function photoToPrompt() {
  const nodes: Node<NodeData>[] = [
    { ...node("tpl-note", "noteNode", -40, -70, 1560, 520, {
      label: "Photo to prompt",
      noteText: "Upload a photo on the Image node, let Vision describe it, and the AI Agent turns that report plus your brief into a generation prompt.",
      noteColor: "sky",
    }), ...NOTE_STYLE },
    node("tpl-upload", "imageInputNode", 0, 0, 340, 340, { label: "Image #1", referenceImages: [] }),
    node("tpl-vision", "visionNode", 400, 0, 340, 420, { label: "Vision #1", localPrompt: "Describe the subject, materials, lighting and background." }),
    node("tpl-agent", "assistantNode", 800, 0, 340, 300, {
      label: "AI Agent",
      localPrompt: "Write one image prompt for a clean product photo of this subject, using the report below.",
    }),
    node("tpl-image", "generateNode", 1200, 0, 300, 300, { label: "Image Generator #1" }),
  ];
  return {
    nodes,
    edges: [
      edge("tpl-upload", "tpl-vision", "references"),
      edge("tpl-vision", "tpl-agent", "prompt", "textOut"),
      edge("tpl-agent", "tpl-image", "prompt", "textOut"),
    ],
    nodeCounters: counters(nodes),
  };
}

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  { id: "text-to-image", name: "Text to image", description: "A prompt and an image generator.", build: textToImage },
  { id: "image-to-video", name: "Image to video", description: "Generate a still, then animate it.", build: imageToVideo },
  { id: "photo-to-prompt", name: "Photo to prompt", description: "Vision reads a photo, an Agent writes the prompt.", build: photoToPrompt },
];

export function findTemplate(id: string): WorkflowTemplate | undefined {
  return WORKFLOW_TEMPLATES.find((template) => template.id === id);
}

/** Target handles each node type exposes; a template may only wire to these. */
const TARGET_HANDLES: Record<string, readonly string[]> = {
  generateNode: ["prompt", "image"],
  videoGeneratorNode: ["prompt", "startFrame", "endFrame", "resource", "referenceVideo", "audioRef", "videoRef"],
  visionNode: ["references", "prompt"],
  assistantNode: ["prompt", "references", "variables"],
  imageInputNode: [],
  promptNode: [],
  noteNode: [],
};

/** Problems found in a built template (empty when it is sound). Used by tests. */
export function validateTemplate(built: ReturnType<WorkflowTemplate["build"]>): string[] {
  const problems: string[] = [];
  const byId = new Map<string, Node<NodeData>>();
  for (const item of built.nodes) {
    if (byId.has(item.id)) problems.push(`duplicate node id ${item.id}`);
    byId.set(item.id, item);
    if (!(item.type && item.type in TARGET_HANDLES)) problems.push(`unknown node type ${item.type} on ${item.id}`);
  }
  const edgeIds = new Set<string>();
  for (const link of built.edges) {
    if (edgeIds.has(link.id)) problems.push(`duplicate edge id ${link.id}`);
    edgeIds.add(link.id);
    const from = byId.get(link.source);
    const to = byId.get(link.target);
    if (!from || !to) { problems.push(`edge ${link.id} points at a missing node`); continue; }
    const handles = TARGET_HANDLES[to.type ?? ""] ?? [];
    if (!link.targetHandle || !handles.includes(link.targetHandle)) problems.push(`edge ${link.id} targets unknown handle ${link.targetHandle} on ${to.type}`);
  }
  for (const [type, count] of Object.entries(built.nodeCounters)) {
    if (built.nodes.filter((item) => item.type === type).length !== count) problems.push(`counter for ${type} is wrong`);
  }
  return problems;
}
