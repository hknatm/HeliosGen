"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  BackgroundVariant,
  Node,
  NodeChange,
  Connection,
  Edge,
  Viewport,
  OnNodeDrag,
  useReactFlow,
  useViewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { useWorkflowStore, NodeData } from "@/lib/store";
import { VIDEO_MODELS } from "@/lib/modelConfig";
import CuttableEdge from "@/components/edges/CuttableEdge";
import { topoSort, resolveInputs } from "@/lib/executor";
import { detectTextMode, splitTextBlocks } from "@/lib/textFormat";
import { numberedReferencePrompt, resolveAgentSignature, resolveReferenceImages, validateAgentGenerationPackage } from "@/lib/referenceBundle";
import { buildComposerContext, buildComposerTargetMedia, resolveComposerConnections, resolveComposerTemplate, buildComposerPrompt } from "@/lib/composerSources";
import { defaultStyleProfileJson } from "@/lib/profileNodes";
import { NODE_SIZE, FALLBACK_SIZE, getLastNodeSettings, getDefaultNodeSize } from "@/lib/nodeTypes";
import { edgeStyle } from "@/lib/edgeStyles";
import { createClient } from "@/lib/supabase/client";
import { sha256Hex } from "@/lib/assetHash";
import { IS_LOCAL_MODE } from "@/lib/runtimeConfig";
import { customModelSupportsVision, loadCustomProviderConfig } from "@/lib/customProvider";
import { buildAgentSystemPrompt, COMPOSER_OUTPUT_CONTRACT, COPY_OUTPUT_CONTRACT, resolveAgentSystemPrompt } from "@/lib/systemPrompt";
import { hasRenderableText, rendererInputSignature, resolveTextRendererContent, resolveTextRendererInputs } from "@/lib/textRendererSources";
import { buildCopyComposerPrompt, hasRefinedCopy, mergeRefinedCopy, parseCopyJson, rawCopySignature, resolveCopyComposerInputs, validateRefinedCopy } from "@/lib/copyComposer";
import { loadTextFonts, resolveTextFont } from "@/lib/textFonts";
import { loadTextRenderingSettings } from "@/lib/textRenderingSettings";

import PromptNode from "./nodes/PromptNode";
import ImageInputNode from "./nodes/ImageInputNode";
import VideoInputNode from "./nodes/VideoInputNode";
import GenerateNode from "./nodes/GenerateNode";
import VideoGeneratorNode from "./nodes/VideoGeneratorNode";
import VisionNode from "@/components/nodes/VisionNode";
import ListingSetNode from "@/components/nodes/ListingSetNode";
import AssistantNode from "./nodes/AssistantNode";
import { runVisionAssessment, visionModelReady } from "@/lib/vision";
import VariableNode from "./nodes/VariableNode";
import PromptComposerNode from "./nodes/PromptComposerNode";
import BrandProfileNode from "./nodes/BrandProfileNode";
import StyleProfileNode from "./nodes/StyleProfileNode";
import TextContentNode from "./nodes/TextContentNode";
import TextRendererNode from "./nodes/TextRendererNode";
import CopyComposerNode from "./nodes/CopyComposerNode";
import GroupNode from "./nodes/GroupNode";
import NoteNode from "./nodes/NoteNode";
import NodePickerMenu, { DropState } from "./NodePickerMenu";
import SelectionToolbar from "./SelectionToolbar";
import CanvasToolbar from "./CanvasToolbar";
import AddNodeMenu from "./AddNodeMenu";
import ShareModal from "./ShareModal";
import { MessageSquare, Sparkles, Clapperboard } from "lucide-react";

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

async function getAccessToken(): Promise<string | undefined> {
  try {
    const { data } = await createClient().auth.getSession();
    return data.session?.access_token;
  } catch {
    return undefined;
  }
}

function authHeaders(token: string | undefined): HeadersInit {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

const nodeTypes = {
  promptNode: PromptNode,
  imageInputNode: ImageInputNode,
  videoInputNode: VideoInputNode,
  generateNode: GenerateNode,
  videoGeneratorNode: VideoGeneratorNode,
  assistantNode: AssistantNode,
  visionNode: VisionNode,
  listingSetNode: ListingSetNode,
  variableNode: VariableNode,
  brandProfileNode: BrandProfileNode,
  styleProfileNode: StyleProfileNode,
  textContentNode: TextContentNode,
  textRendererNode: TextRendererNode,
  promptComposerNode: PromptComposerNode,
  copyComposerNode: CopyComposerNode,
  groupNode: GroupNode,
  noteNode: NoteNode,
};

const edgeTypes = {
  default: CuttableEdge,
};

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const SNAP_THRESHOLD = 8; // canvas units

interface SnapGuide { type: "h" | "v"; canvasPos: number }

// Runs inside the ReactFlow provider so it can call useReactFlow()
function ViewportSyncer() {
  const { setViewport } = useReactFlow();
  const activeSpaceId = useWorkflowStore((s) => s.activeSpaceId);
  const spaces = useWorkflowStore((s) => s.spaces);

  useEffect(() => {
    const space = spaces.find((sp) => sp.id === activeSpaceId);
    if (space?.viewport) {
      setViewport(space.viewport, { duration: 0 });
    } else {
      // No saved viewport — let ReactFlow keep its current state (fitView handled elsewhere)
      setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 0 });
    }
    // Only run when the active space changes, not on every spaces update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSpaceId]);

  return null;
}

/** Dashed group-preview outline shown when selecting a non-grouped node.
 *  Must be rendered inside <ReactFlow> to access useViewport / useReactFlow. */
function GroupPreviewOverlay({ groupIds }: { groupIds: Set<string> | null }) {
  const { getNodes } = useReactFlow();
  const { x: vpX, y: vpY, zoom } = useViewport();

  if (!groupIds || groupIds.size === 0) return null;

  const allNodes = getNodes();
  const relevant = allNodes.filter((n) => groupIds.has(n.id));
  if (relevant.length === 0) return null;

  const PAD = 28;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of relevant) {
    const w = (n.measured?.width  ?? NODE_SIZE[n.type ?? ""]?.w ?? FALLBACK_SIZE.w);
    const h = (n.measured?.height ?? NODE_SIZE[n.type ?? ""]?.h ?? FALLBACK_SIZE.h);
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + w);
    maxY = Math.max(maxY, n.position.y + h);
  }

  const sx = (minX - PAD) * zoom + vpX;
  const sy = (minY - PAD) * zoom + vpY;
  const sw = (maxX - minX + PAD * 2) * zoom;
  const sh = (maxY - minY + PAD * 2) * zoom;

  return (
    <div
      style={{
        position: "absolute",
        left: sx,
        top: sy,
        width: sw,
        height: sh,
        border: "2px dashed rgba(150, 150, 150, 0.45)",
        borderRadius: Math.max(10, 14 * zoom),
        background: "transparent",
        pointerEvents: "none",
        zIndex: 0,
      }}
    />
  );
}

/** Human-readable label with auto-incrementing counter per type */
const MAX_PASTED_BLOCKS = 12;

function nodeLabel(type: string, existingNodes: Node<NodeData>[]): string {
  const count = existingNodes.filter((n) => n.type === type).length + 1;
  const names: Record<string, string> = {
    videoInputNode: "VIDEO",
    imageInputNode: "IMAGE",
    promptNode: "TEXT",
    generateNode: "IMAGE GEN",
    videoGeneratorNode: "VIDEO GEN",
    assistantNode: "AI AGENT",
    visionNode: "VISION",
    listingSetNode: "LISTING SET",
    variableNode: "VARIABLE",
    brandProfileNode: "BRAND",
    styleProfileNode: "STYLE",
    textContentNode: "TEXT CONTENT",
    textRendererNode: "TEXT OVERLAY",
    promptComposerNode: "COMPOSER",
    copyComposerNode: "COPY COMPOSER",
  };
  if (type === "assistantNode") return "AI AGENT";
  if (type === "visionNode") return `VISION #${count}`;
  if (type === "listingSetNode") return `LISTING SET #${count}`;
  if (type === "variableNode") return `VARIABLE #${count}`;
  if (type === "brandProfileNode") return `BRAND #${count}`;
  if (type === "styleProfileNode") return `STYLE #${count}`;
  if (type === "textContentNode") return `TEXT CONTENT #${count}`;
  if (type === "textRendererNode") return `TEXT OVERLAY #${count}`;
  if (type === "promptComposerNode") return `COMPOSER #${count}`;
  if (type === "copyComposerNode") return `COPY COMPOSER #${count}`;
  return `${names[type] ?? type} #${count}`;
}

/** True if `node` has a free "prompt" input handle that a pasted text node can connect into. */
function nodeAcceptsPromptInput(node: Node<NodeData>, edges: Edge[]): boolean {
  const taken = edges.some((e) => e.target === node.id && e.targetHandle === "prompt");
  if (taken) return false;

  if (node.type === "generateNode") return true;

  if (node.type === "videoGeneratorNode") {
    const videoModelId = (node.data?.videoModel as string | undefined) ?? "kling-3.0";
    const videoCfg = VIDEO_MODELS.find((m) => m.id === videoModelId);
    return videoCfg?.handles.includes("prompt" as never) ?? false;
  }

  return false;
}

export default function WorkflowCanvas() {
  const {
    nodes, edges,
    onNodesChange: _onNodesChange, onEdgesChange, onConnect,
    addNode, insertEdge,
    updateNodeData, isRunning, setIsRunning, debugMode, toggleDebug,
    setConnectingHandleType,
    saveViewport: _saveViewport,
    pushUndoSnapshot, undo, redo,
    undoStack, redoStack,
  } = useWorkflowStore();

  // Debounce viewport saves so zoom/pan doesn't trigger a Zustand update every frame
  const saveViewportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveViewport = useCallback((vp: { x: number; y: number; zoom: number }) => {
    if (saveViewportTimerRef.current) clearTimeout(saveViewportTimerRef.current);
    saveViewportTimerRef.current = setTimeout(() => _saveViewport(vp), 300);
  }, [_saveViewport]);
  const updateNodeDataRef = useRef(updateNodeData);
  updateNodeDataRef.current = updateNodeData;
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  const [activeTool, setActiveTool] = useState<"select" | "hand">("select");

  useEffect(() => {
    const reportStorageFailure = () => useWorkflowStore.getState().addToast(
      "Workflow changes could not be saved in this browser. Free storage space and keep this tab open, then try again.",
      "error",
    );
    window.addEventListener("helios-workflow-storage-error", reportStorageFailure);
    return () => window.removeEventListener("helios-workflow-storage-error", reportStorageFailure);
  }, []);

  const canUndo = undoStack.length > 0;
  const canRedo = redoStack.length > 0;

  const [dyingEdgeIds, setDyingEdgeIds] = useState<Set<string>>(new Set());
  const [dyingNodeIds, setDyingNodeIds] = useState<Set<string>>(new Set());
  const [ancestorIds, setAncestorIds] = useState<Set<string>>(new Set());
  const [ancestorEdgeIds, setAncestorEdgeIds] = useState<Set<string>>(new Set());
  const [potentialGroupIds, setPotentialGroupIds] = useState<Set<string> | null>(null);
  // Ref so the nodes map always reads the latest selected IDs in the same render
  const selectedIdsRef = useRef<Set<string>>(new Set());
  // True while the rubber-band drag is in progress — skip BFS and dimming to prevent blinking
  const isRubberBandSelectingRef = useRef(false);
  // Edge IDs that will be removed by our delayed node-delete handler — suppress RF's auto-remove
  const suppressedEdgeRemovesRef = useRef<Set<string>>(new Set());

  const handleUndo = useCallback(() => {
    undo();
    setDyingNodeIds(new Set());
    setDyingEdgeIds(new Set());
    suppressedEdgeRemovesRef.current = new Set();
  }, [undo]);

  const handleRedo = useCallback(() => {
    redo();
    setDyingNodeIds(new Set());
    setDyingEdgeIds(new Set());
    suppressedEdgeRemovesRef.current = new Set();
  }, [redo]);

  // BFS helper: compute ancestor nodes/edges for the current selectedIdsRef and update state
  const runAncestorBFS = useCallback(() => {
    const selectedIds = selectedIdsRef.current;
    if (selectedIds.size === 0) {
      setAncestorIds(new Set());
      setAncestorEdgeIds(new Set());
      return;
    }
    const visitedNodes = new Set<string>();
    const visitedEdges = new Set<string>();
    const queue = [...selectedIds];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const edge of edges) {
        if (edge.target !== id) continue;
        visitedEdges.add(edge.id);
        if (!selectedIds.has(edge.source) && !visitedNodes.has(edge.source)) {
          visitedNodes.add(edge.source);
          queue.push(edge.source);
        }
      }
    }
    setAncestorIds(visitedNodes);
    setAncestorEdgeIds(visitedEdges);
  }, [edges]);

  // Walk edges upstream from selected nodes, collecting all ancestor node + edge IDs
  const onSelectionChange = useCallback(
    ({ nodes: selected }: { nodes: Node[] }) => {
      // Update ref synchronously — visible to the render triggered by setAncestorIds below
      selectedIdsRef.current = new Set(selected.map((n) => n.id));

      // During rubber-band drag: skip BFS and state updates to prevent per-frame re-renders
      // and blinking. Ancestor highlighting is applied once when the drag ends.
      if (isRubberBandSelectingRef.current) return;

      // When a group node is selected, also select all its members
      const selectedGroups = selected.filter((n) => n.type === "groupNode");
      if (selectedGroups.length > 0) {
        const toSelect: string[] = [];
        for (const g of selectedGroups) {
          const memberIds = g.data?.memberIds as string[] | undefined;
          memberIds?.forEach((mid) => { if (!selectedIdsRef.current.has(mid)) toSelect.push(mid); });
        }
        if (toSelect.length > 0) {
          _onNodesChange(toSelect.map((id) => ({ type: "select" as const, id, selected: true })));
        }
      }

      if (selected.length === 0) {
        setAncestorIds(new Set());
        setAncestorEdgeIds(new Set());
        return;
      }
      runAncestorBFS();
    },
    [edges, runAncestorBFS],
  );

  const handleEdgesChange = useCallback((changes: Parameters<typeof onEdgesChange>[0]) => {
    const filtered = changes.filter(
      (c) => c.type !== "remove" || !suppressedEdgeRemovesRef.current.has(c.id)
    );

    // Clear capturedFrameUrl from source nodes when their frame-bearing edge is removed
    for (const c of filtered) {
      if (c.type !== "remove") continue;
      const edge = edges.find((e) => e.id === c.id);
      if (!edge) continue;
      const isFrameEdge =
        (edge.targetHandle === "image" && nodes.find((n) => n.id === edge.target)?.type === "generateNode") ||
        (edge.targetHandle === "startFrame" && nodes.find((n) => n.id === edge.target)?.type === "videoGeneratorNode") ||
        (edge.targetHandle === "endFrame" && nodes.find((n) => n.id === edge.target)?.type === "videoGeneratorNode") ||
        edge.sourceHandle === "imagePickOut";
      if (!isFrameEdge) continue;
      const srcNode = nodes.find((n) => n.id === edge.source);
      if (srcNode?.type !== "videoInputNode" && srcNode?.type !== "videoGeneratorNode") continue;
      // Only clear if no other frame-bearing edges from this source remain
      const remaining = edges.filter((e) =>
        e.id !== edge.id &&
        e.source === edge.source &&
        (e.targetHandle === "image" || e.targetHandle === "startFrame" || e.targetHandle === "endFrame" || e.sourceHandle === "imagePickOut")
      );
      if (remaining.length === 0) {
        updateNodeData(edge.source, { capturedFrameUrl: undefined });
      }
    }

    if (filtered.length > 0) onEdgesChange(filtered);
  }, [onEdgesChange, edges, nodes, updateNodeData]);

  const handleEdgeClick = useCallback((_: React.MouseEvent, edge: Edge) => {
    pushUndoSnapshot();
    setDyingEdgeIds((prev) => new Set([...prev, edge.id]));
    setTimeout(() => {
      handleEdgesChange([{ type: "remove", id: edge.id }]);
      setDyingEdgeIds((prev) => { const s = new Set(prev); s.delete(edge.id); return s; });
    }, 450);
  }, [handleEdgesChange, pushUndoSnapshot]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    // ── Node deletion animation ──────────────────────────────────────────────────
    const removeChanges = changes.filter((c) => c.type === "remove");
    if (removeChanges.length > 0) {
      pushUndoSnapshot();
      const currentEdges = edgesRef.current;
      const removingIds = new Set(removeChanges.map((c) => c.id));
      const connectedEdgeIds = currentEdges
        .filter((e) => removingIds.has(e.source) || removingIds.has(e.target))
        .map((e) => e.id);

      // Suppress RF's auto-fired edge removes so we control the timing
      connectedEdgeIds.forEach((id) => suppressedEdgeRemovesRef.current.add(id));

      setDyingNodeIds((prev) => new Set([...prev, ...removingIds]));
      setDyingEdgeIds((prev) => new Set([...prev, ...connectedEdgeIds]));

      setTimeout(() => {
        _onNodesChange(removeChanges);
        useWorkflowStore.getState().onEdgesChange(connectedEdgeIds.map((id) => ({ type: "remove" as const, id })));
        connectedEdgeIds.forEach((id) => suppressedEdgeRemovesRef.current.delete(id));
        setDyingNodeIds((prev) => { const s = new Set(prev); removingIds.forEach((id) => s.delete(id)); return s; });
        setDyingEdgeIds((prev) => { const s = new Set(prev); connectedEdgeIds.forEach((id) => s.delete(id)); return s; });
      }, 300);
    }

    // Only pass non-remove changes through the snap logic
    const nonRemoveChanges = changes.filter((c) => c.type !== "remove");
    if (nonRemoveChanges.length === 0) return;

    // ── Alignment snap (edge-to-edge + center magnetic effect) ─────────────────
    const newGuides: SnapGuide[] = [];

    const currentNodes = nodesRef.current;
    const snappedChanges = nonRemoveChanges.map((change) => {
      if (change.type !== "position" || !change.position) return change;

      // React Flow supplies the final pointer position. Reusing the previous
      // frame's snap target here made nodes jump backward on release.
      if (!change.dragging) {
        if (snapTargetRef.current?.id === change.id) snapTargetRef.current = null;
        return change;
      }

      const dragged = currentNodes.find((n) => n.id === change.id);
      if (!dragged) return change;

      const dw = dragged.measured?.width ?? (NODE_SIZE[dragged.type ?? ""] ?? FALLBACK_SIZE).w;
      const dh = dragged.measured?.height ?? (NODE_SIZE[dragged.type ?? ""] ?? FALLBACK_SIZE).h;
      const { x, y } = change.position;

      let snapX: number | null = null, guideX: number | null = null, minDX = SNAP_THRESHOLD;
      let snapY: number | null = null, guideY: number | null = null, minDY = SNAP_THRESHOLD;

      for (const other of currentNodes) {
        if (other.id === change.id) continue;
        const ow = other.measured?.width ?? (NODE_SIZE[other.type ?? ""] ?? FALLBACK_SIZE).w;
        const oh = other.measured?.height ?? (NODE_SIZE[other.type ?? ""] ?? FALLBACK_SIZE).h;

        // Check left / right borders of dragged vs left / right borders of other
        for (const [dx, offsetX] of [[x, 0], [x + dw, dw]] as [number, number][]) {
          for (const ox of [other.position.x, other.position.x + ow]) {
            const dist = Math.abs(dx - ox);
            if (dist < minDX) { minDX = dist; snapX = ox - offsetX; guideX = ox; }
          }
        }

        // Check top / bottom borders of dragged vs top / bottom borders of other
        for (const [dy, offsetY] of [[y, 0], [y + dh, dh]] as [number, number][]) {
          for (const oy of [other.position.y, other.position.y + oh]) {
            const dist = Math.abs(dy - oy);
            if (dist < minDY) { minDY = dist; snapY = oy - offsetY; guideY = oy; }
          }
        }
      }

      if (guideX !== null) newGuides.push({ type: "v", canvasPos: guideX });
      if (guideY !== null) newGuides.push({ type: "h", canvasPos: guideY });

      const snappedX = snapX ?? x;
      const snappedY = snapY ?? y;
      snapTargetRef.current = (guideX !== null || guideY !== null)
        ? { id: change.id, x: snappedX, y: snappedY }
        : null;

      return { ...change, position: { x: snappedX, y: snappedY } };
    });

    // ── Alignment guides during resize ────────────────────────────────────────
    let hasEndedResize = false;
    for (const change of nonRemoveChanges) {
      if (change.type !== "dimensions" || !change.dimensions) continue;
      if (!change.resizing) { hasEndedResize = true; continue; }

      const resized = currentNodes.find((n) => n.id === change.id);
      if (!resized) continue;

      const { x, y } = resized.position;
      const dw = change.dimensions.width;
      const dh = change.dimensions.height;

      for (const other of currentNodes) {
        if (other.id === change.id) continue;
        const ow = other.measured?.width ?? (NODE_SIZE[other.type ?? ""] ?? FALLBACK_SIZE).w;
        const oh = other.measured?.height ?? (NODE_SIZE[other.type ?? ""] ?? FALLBACK_SIZE).h;

        for (const dx of [x, x + dw]) {
          for (const ox of [other.position.x, other.position.x + ow]) {
            if (Math.abs(dx - ox) < SNAP_THRESHOLD) newGuides.push({ type: "v", canvasPos: ox });
          }
        }

        for (const dy of [y, y + dh]) {
          for (const oy of [other.position.y, other.position.y + oh]) {
            if (Math.abs(dy - oy) < SNAP_THRESHOLD) newGuides.push({ type: "h", canvasPos: oy });
          }
        }
      }
    }
    if (hasEndedResize && newGuides.length === 0) setSnapGuides([]);

    // When a group node moves, also move its members by the same delta
    const extraMemberChanges: NodeChange[] = [];
    for (const change of snappedChanges) {
      if (change.type !== "position" || !change.position) continue;
      const node = currentNodes.find((n) => n.id === change.id);
      if (node?.type !== "groupNode") continue;
      const memberIds = node.data?.memberIds as string[] | undefined;
      if (!memberIds?.length) continue;
      const dx = change.position.x - node.position.x;
      const dy = change.position.y - node.position.y;
      for (const memberId of memberIds) {
        const member = currentNodes.find((n) => n.id === memberId);
        if (!member) continue;
        extraMemberChanges.push({
          type: "position" as const,
          id: memberId,
          position: { x: member.position.x + dx, y: member.position.y + dy },
          dragging: change.dragging,
        });
      }
    }

    setSnapGuides(newGuides);
    _onNodesChange(extraMemberChanges.length > 0 ? [...snappedChanges, ...extraMemberChanges] : snappedChanges);
  }, [_onNodesChange, pushUndoSnapshot]);

  // ── Sidebar drag-and-drop ────────────────────────────────────────────────────
  const wrapperRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const hasFiles = e.dataTransfer.types.includes("Files");
    e.dataTransfer.dropEffect = hasFiles ? "copy" : "copy";
  }, []);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();

    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const { x: panX, y: panY, zoom } = viewportRef.current;

    // ── File drop (images / videos dragged from OS or browser) ─────────────
    const files = Array.from(e.dataTransfer.files).filter(
      (f) => f.type.startsWith("image/") || f.type.startsWith("video/")
    );
    if (files.length > 0) {
      if (DEMO_MODE) { useWorkflowStore.getState().setAuthModalOpen(true); return; }
      const dropX = (e.clientX - rect.left - panX) / zoom;
      const dropY = (e.clientY - rect.top - panY) / zoom;

      const allImages = files.filter((file) => file.type.startsWith("image/"));
      const imageFiles = allImages.slice(0, 16);
      if (allImages.length === files.length) {
        if (allImages.length > 16) {
          useWorkflowStore.getState().addToast("A reference node supports up to 16 images. The extra files were not added.", "error");
        }
        const size = getDefaultNodeSize("imageInputNode", useWorkflowStore.getState().lastNodeSize);
        const nodeId = `imageInputNode-${uid()}`;
        const current = useWorkflowStore.getState().nodes;
        const referenceImages = imageFiles.map((file, index) => ({
          id: uid(),
          inputImage: URL.createObjectURL(file),
          name: file.name.replace(/\.[^.]+$/, "").slice(0, 80) || `Reference ${index + 1}`,
          usageNote: "",
          status: "uploading" as const,
        }));
        addNode({
          id: nodeId,
          type: "imageInputNode",
          position: { x: dropX - size.w / 2, y: dropY - size.h / 2 },
          style: { width: size.w, height: size.h },
          data: { label: nodeLabel("imageInputNode", current), status: "idle", referenceImages },
        });
        imageFiles.forEach(async (file, index) => {
          const blobUrl = referenceImages[index].inputImage!;
          try {
            if (file.size > 30 * 1024 * 1024) throw new Error(`${file.name}: reference images must be 30 MB or smaller.`);
            const bytes = await file.arrayBuffer();
            const { data: authData } = await (await import("@/lib/supabase/client")).createClient().auth.getSession();
            const headers: Record<string, string> = { "Content-Type": file.type || "image/jpeg" };
            if (authData.session?.access_token) headers.Authorization = `Bearer ${authData.session.access_token}`;
            const response = await fetch("/api/upload-asset", { method: "POST", headers, body: bytes });
            const payload = await response.json() as { cdnUrl?: string; error?: string };
            if (!response.ok || !payload.cdnUrl) throw new Error(payload.error || "Upload failed");
            const refs = useWorkflowStore.getState().nodes.find((node) => node.id === nodeId)?.data.referenceImages ?? [];
            updateNodeDataRef.current(nodeId, {
              referenceImages: refs.map((reference) => reference.id === referenceImages[index].id
                ? { ...reference, inputImage: payload.cdnUrl, r2Url: payload.cdnUrl, status: "ready" as const }
                : reference),
            });
            URL.revokeObjectURL(blobUrl);
          } catch (error) {
            const refs = useWorkflowStore.getState().nodes.find((node) => node.id === nodeId)?.data.referenceImages ?? [];
            updateNodeDataRef.current(nodeId, {
              referenceImages: refs.map((reference) => reference.id === referenceImages[index].id
                ? { ...reference, inputImage: undefined, status: "error" as const, error: error instanceof Error ? error.message : "Upload failed" }
                : reference),
            });
            URL.revokeObjectURL(blobUrl);
            useWorkflowStore.getState().addToast(error instanceof Error ? error.message : "Upload failed", "error");
          }
        });
        return;
      }

      // Lay out mixed media or a single file in a row, centred on the drop point.
      // Gap between node edges (canvas units).
      const GAP = 24;

      // First pass: compute per-file node type + size so we can centre the row.
      const lastNodeSize = useWorkflowStore.getState().lastNodeSize;
      const fileMeta = files.map((f) => {
        const type = f.type.startsWith("image/") ? "imageInputNode" : "videoInputNode";
        const size = getDefaultNodeSize(type, lastNodeSize);
        return { file: f, type, size } as { file: File; type: string; size: { w: number; h: number } };
      });

      const totalWidth = fileMeta.reduce((sum, m, i) =>
        sum + m.size.w + (i < fileMeta.length - 1 ? GAP : 0), 0
      );
      let cursorX = dropX - totalWidth / 2;

      for (const { file, type, size } of fileMeta) {
        const nodeId = `${type}-${uid()}`;
        const current = useWorkflowStore.getState().nodes;
        const blobUrl = URL.createObjectURL(file);
        const posX = cursorX;
        const posY = dropY - size.h / 2;
        cursorX += size.w + GAP;

        if (type === "imageInputNode") {
          // Add node immediately with blob URL so the image shows at once
          addNode({
            id: nodeId, type,
            position: { x: posX, y: posY },
            style: { width: size.w },
            data: { label: nodeLabel(type, current), status: "idle", inputImage: blobUrl },
          });

          // Measure natural dimensions
          const img = new window.Image();
          img.onload = () =>
            updateNodeDataRef.current(nodeId, {
              imageNaturalRatio: `${img.naturalWidth} / ${img.naturalHeight}`,
            });
          img.src = blobUrl;

          // Hash + lookup + upload in background
          (async () => {
            try {
              const bytes = await file.arrayBuffer();
              const hash = await sha256Hex(bytes);
              const { data: authData } = await (await import("@/lib/supabase/client")).createClient().auth.getSession();
              const token = authData.session?.access_token;
              const authHdr: Record<string, string> = {};
              if (token) authHdr["Authorization"] = `Bearer ${token}`;

              try {
                const lk = await fetch(`/api/lookup-asset?hash=${hash}`, { headers: authHdr });
                const { cdnUrl } = await lk.json() as { cdnUrl: string | null };
                if (cdnUrl) { updateNodeDataRef.current(nodeId, { inputImage: cdnUrl, r2Url: cdnUrl }); return; }
              } catch { /* fall through */ }

              const res = await fetch("/api/upload-asset", {
                method: "POST",
                headers: { "Content-Type": file.type || "image/jpeg", ...authHdr },
                body: bytes,
              });
              const { cdnUrl } = await res.json() as { cdnUrl?: string };
              if (cdnUrl) updateNodeDataRef.current(nodeId, { inputImage: cdnUrl, r2Url: cdnUrl });
            } catch { /* blob URL stays as fallback */ }
          })();

        } else {
          // videoInputNode
          addNode({
            id: nodeId, type,
            position: { x: posX, y: posY },
            style: { width: size.w },
            data: { label: nodeLabel(type, current), status: "idle", videoUrl: blobUrl },
          });

          (async () => {
            try {
              const bytes = await file.arrayBuffer();
              const hash = await sha256Hex(bytes);
              const { data: authData } = await (await import("@/lib/supabase/client")).createClient().auth.getSession();
              const token = authData.session?.access_token;
              const authHdr: Record<string, string> = {};
              if (token) authHdr["Authorization"] = `Bearer ${token}`;

              try {
                const lk = await fetch(`/api/lookup-asset?hash=${hash}`, { headers: authHdr });
                const { cdnUrl } = await lk.json() as { cdnUrl: string | null };
                if (cdnUrl) { updateNodeDataRef.current(nodeId, { videoUrl: cdnUrl }); return; }
              } catch { /* fall through */ }

              const res = await fetch("/api/upload-asset", {
                method: "POST",
                headers: { "Content-Type": file.type || "video/mp4", ...authHdr },
                body: bytes,
              });
              const { cdnUrl } = await (await res.json()) as { cdnUrl?: string };
              if (cdnUrl) updateNodeDataRef.current(nodeId, { videoUrl: cdnUrl });
            } catch { /* blob URL stays as fallback */ }
          })();
        }
      }
      return;
    }

    // ── Sidebar node-type drop ───────────────────────────────────────────────
    const type = e.dataTransfer.getData("application/reactflow-node");
    if (!type) return;

    const position = {
      x: (e.clientX - rect.left - panX) / zoom,
      y: (e.clientY - rect.top - panY) / zoom,
    };


    const size = getDefaultNodeSize(type, useWorkflowStore.getState().lastNodeSize);
    // Read nodes fresh from the store (not from stale closure)
    const currentNodes = useWorkflowStore.getState().nodes;
    const label = nodeLabel(type, currentNodes);
    addNode({
      id: `${type}-${uid()}`,
      type,
      position,
      style: type === "imageInputNode" || type === "videoInputNode" ? { width: size.w } : { width: size.w, height: size.h },
      data: { label, status: "idle" },
    });
  }, [addNode, insertEdge]);

  // ── Copy / Paste ─────────────────────────────────────────────────────────────
  const clipboardRef = useRef<{ nodes: Node<NodeData>[]; edges: Edge[] } | null>(null);
  // Written to the OS clipboard when nodes are copied, so Ctrl+V can tell the
  // difference between "paste my nodes" and "paste real external text".
  const nodeSentinelRef = useRef<string | null>(null);
  const mousePosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const handleCopy = useCallback(() => {
    const selected = nodes.filter((n) => n.selected);
    if (selected.length === 0) return;
    const selectedIds = new Set(selected.map((n) => n.id));

    // Always include group member nodes even if auto-selection hasn't processed yet
    for (const n of selected) {
      if (n.type === "groupNode") {
        ((n.data?.memberIds as string[] | undefined) ?? []).forEach((mid) => selectedIds.add(mid));
      }
    }

    const allNodes = nodes.filter((n) => selectedIds.has(n.id));
    const selectedEdges = edges.filter(
      (e) => selectedIds.has(e.source) && selectedIds.has(e.target)
    );
    clipboardRef.current = { nodes: allNodes, edges: selectedEdges };
    // Write a sentinel to the OS clipboard so Ctrl+V knows this was a node copy,
    // not real external text the user wants to paste as a prompt node.
    const sentinel = `__rf_nodes_${Date.now()}__`;
    nodeSentinelRef.current = sentinel;
    navigator.clipboard.writeText(sentinel).catch(() => { });
  }, [nodes, edges]);

  const handlePaste = useCallback(() => {
    if (!clipboardRef.current) return;
    const { nodes: copied, edges: copiedEdges } = clipboardRef.current;

    // Convert current mouse screen position → canvas position
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const { x: panX, y: panY, zoom } = viewportRef.current;
    const cursorCanvas = {
      x: (mousePosRef.current.x - rect.left - panX) / zoom,
      y: (mousePosRef.current.y - rect.top - panY) / zoom,
    };

    // Find the bounding-box center of the copied group
    const xs = copied.map((n) => n.position.x);
    const ys = copied.map((n) => n.position.y);
    const groupCenter = {
      x: (Math.min(...xs) + Math.max(...xs)) / 2,
      y: (Math.min(...ys) + Math.max(...ys)) / 2,
    };

    const idMap = new Map<string, string>();
    for (const n of copied) {
      idMap.set(n.id, `${n.type}-${uid()}`);
    }

    for (const n of copied) {
      const newId = idMap.get(n.id)!;
      const data: NodeData = { ...n.data, status: n.data.status === "running" ? "idle" : n.data.status };
      if (n.type === "groupNode") {
        data.memberIds = ((n.data.memberIds as string[] | undefined) ?? []).map(
          (mid) => idMap.get(mid) ?? mid
        );
      }
      addNode({
        ...n,
        id: newId,
        selected: false,
        position: {
          x: cursorCanvas.x + (n.position.x - groupCenter.x),
          y: cursorCanvas.y + (n.position.y - groupCenter.y),
        },
        data,
      });
    }

    for (const e of copiedEdges) {
      const src = idMap.get(e.source);
      const tgt = idMap.get(e.target);
      if (!src || !tgt) continue;
      insertEdge({ ...e, id: `edge-${uid()}`, source: src, target: tgt });
    }
  }, [addNode, insertEdge]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ignore when typing in an input / textarea
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === "v" || e.key === "V") setActiveTool("select");
        if (e.key === "h" || e.key === "H") setActiveTool("hand");
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        if (e.shiftKey) handleRedo(); else handleUndo();
      }
      if (mod && (e.key === "y" || e.key === "Y")) { e.preventDefault(); handleRedo(); }
      if (mod && e.key === "c") { e.preventDefault(); handleCopy(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [handleCopy, handleUndo, handleRedo]);

  // Native `paste` event rather than navigator.clipboard.readText(): reading the
  // clipboard off the event counts as a user gesture, so the browser does not
  // show its "Paste" permission bubble. Pasted text becomes text node(s); our own
  // copied nodes (marked by a sentinel on the clipboard) are pasted as nodes.
  useEffect(() => {
    const onPasteEvent = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      const text = (e.clipboardData?.getData("text/plain") ?? "").trim();
      if (!text || text === nodeSentinelRef.current) {
        if (clipboardRef.current) { e.preventDefault(); handlePaste(); }
        return;
      }
      e.preventDefault();

      const blocks = splitTextBlocks(text).slice(0, MAX_PASTED_BLOCKS);
      if (blocks.length === 0) return;
      const state = useWorkflowStore.getState();
      const size = getDefaultNodeSize("promptNode", state.lastNodeSize);

      // One selected node with a free prompt input: put the first block next to it and wire it in.
      const selected = state.nodes.filter((n) => n.selected);
      const target = selected.length === 1 ? selected[0] : null;
      const wireToTarget = !!target && nodeAcceptsPromptInput(target, state.edges);

      const gap = 60;
      let base: { x: number; y: number };
      if (target && wireToTarget) {
        const targetHeight = target.measured?.height
          ?? (typeof target.style?.height === "number" ? target.style.height : undefined)
          ?? NODE_SIZE[target.type ?? ""]?.h ?? FALLBACK_SIZE.h;
        base = { x: target.position.x - size.w - gap, y: target.position.y + (targetHeight - size.h) / 2 };
      } else {
        const rect = wrapperRef.current?.getBoundingClientRect();
        if (!rect) return;
        const { x: panX, y: panY, zoom } = viewportRef.current;
        base = {
          x: (mousePosRef.current.x - rect.left - panX) / zoom - size.w / 2,
          y: (mousePosRef.current.y - rect.top - panY) / zoom - size.h / 2,
        };
      }

      blocks.forEach((block, index) => {
        const mode = detectTextMode(block);
        const newId = `promptNode-${uid()}`;
        addNode({
          id: newId,
          type: "promptNode",
          position: { x: base.x, y: base.y + index * (size.h + gap) },
          style: { width: size.w, height: size.h },
          data: {
            label: nodeLabel("promptNode", useWorkflowStore.getState().nodes),
            prompt: block,
            ...(mode !== "text" ? { textMode: mode } : {}),
          },
        });
        if (index === 0 && target && wireToTarget) {
          insertEdge({ id: `edge-${uid()}`, source: newId, target: target.id, targetHandle: "prompt", animated: false, style: edgeStyle("prompt") });
        }
      });
      if (text.length > 0 && splitTextBlocks(text).length > MAX_PASTED_BLOCKS) {
        useWorkflowStore.getState().addToast(`Pasted the first ${MAX_PASTED_BLOCKS} blocks; the rest were ignored.`, "info");
      }
    };
    document.addEventListener("paste", onPasteEvent);
    return () => document.removeEventListener("paste", onPasteEvent);
  }, [handlePaste, addNode, insertEdge]);

  // ── Auto-trim + frame-extract on new connections ─────────────────────────────
  const handleConnect = useCallback((connection: Connection) => {
    onConnect(connection);

    // Extract frame immediately when a Video source is wired to an image-consuming handle.
    // Exception: imagePickOut → user picks manually via the frame picker, no auto-extraction.
    const th = connection.targetHandle;
    const sh = connection.sourceHandle;
    const IMAGE_TARGET_HANDLES = new Set(["image", "startFrame", "endFrame", "resource"]);
    const isImageTarget = !th || IMAGE_TARGET_HANDLES.has(th);

    if (isImageTarget && sh !== "imagePickOut") {
      const srcNode = nodes.find((n) => n.id === connection.source);
      const tgtNode = nodes.find((n) => n.id === connection.target);
      const validTarget =
        (th === "image" && tgtNode?.type === "generateNode") ||
        (th === "startFrame" && tgtNode?.type === "videoGeneratorNode") ||
        (th === "endFrame" && tgtNode?.type === "videoGeneratorNode") ||
        (th === "resource" && tgtNode?.type === "videoGeneratorNode") ||
        (!th && tgtNode?.type === "imageInputNode");

      if ((srcNode?.type === "videoInputNode" || srcNode?.type === "videoGeneratorNode") && validTarget) {
        const videoUrl = (srcNode.data.videoUrl ?? srcNode.data.r2Url) as string | undefined;
        // For startFrame/endFrame always re-extract (user is declaring which frame they want).
        // For image handle, skip if already extracted to avoid redundant uploads.
        const alreadyExtracted = !!(srcNode.data.capturedFrameUrl as string | undefined);
        const shouldExtract = videoUrl && !videoUrl.startsWith("blob:") &&
          (th === "startFrame" || th === "endFrame" || !alreadyExtracted);

        if (shouldExtract) {
          const trimEnd = srcNode.data.trimEnd as number | undefined;
          const trimStart = srcNode.data.trimStart as number | undefined;
          let extractBody: Record<string, unknown>;
          if (th === "startFrame") {
            extractBody = { videoUrl, timeSeconds: trimStart ?? 0 };
          } else if (th === "endFrame") {
            extractBody = trimEnd !== undefined
              ? { videoUrl, timeSeconds: trimEnd }
              : { videoUrl, lastFrame: true };
          } else {
            extractBody = trimEnd !== undefined
              ? { videoUrl, timeSeconds: trimEnd }
              : { videoUrl, timeSeconds: trimStart ?? 0 };
          }
          const srcId = srcNode.id;
          const tgtId = tgtNode?.id;
          updateNodeDataRef.current(srcId, { extractingFrame: true });
          getAccessToken().then((token) => {
            if (!token && !IS_LOCAL_MODE) { updateNodeDataRef.current(srcId, { extractingFrame: false }); return; }
            fetch("/api/extract-frame", {
              method: "POST",
              headers: authHeaders(token),
              body: JSON.stringify(extractBody),
            }).then((r) => r.json()).then((j) => {
              if (j.cdnUrl) {
                updateNodeDataRef.current(srcId, { capturedFrameUrl: j.cdnUrl });
                if (tgtNode?.type === "imageInputNode" && tgtId) {
                  updateNodeDataRef.current(tgtId, { r2Url: j.cdnUrl, inputImage: j.cdnUrl });
                }
              }
            }).catch(() => { }).finally(() => {
              updateNodeDataRef.current(srcId, { extractingFrame: false });
            });
          });
        } else if (videoUrl && (th === "startFrame" || th === "endFrame" || alreadyExtracted)) {
          // If already extracted or using existing frame, and target is ImageInputNode, update it immediately
          if (tgtNode?.type === "imageInputNode") {
            const frameUrl = srcNode.data.capturedFrameUrl as string | undefined;
            if (frameUrl) {
              updateNodeDataRef.current(tgtNode.id, { r2Url: frameUrl, inputImage: frameUrl });
            }
          }
        }
      }
    }

    // HappyHorse: startFrame and resource are mutually exclusive
    if (connection.targetHandle === "startFrame" || connection.targetHandle === "resource") {
      const targetNode = nodes.find((n) => n.id === connection.target);
      if (targetNode?.type === "videoGeneratorNode") {
        const videoModelId = (targetNode.data?.videoModel as string | undefined) ?? "";
        if (videoModelId === "happyhorse") {
          const conflictHandle = connection.targetHandle === "startFrame" ? "resource" : "startFrame";
          const toRemove = edges.filter(
            (e) => e.target === connection.target && e.targetHandle === conflictHandle
          );
          if (toRemove.length > 0) {
            onEdgesChange(toRemove.map((e) => ({ type: "remove" as const, id: e.id })));
          }
        }
      }
    }

    const h = connection.targetHandle;
    if (h !== "resource" && h !== "videoRef") return;

    const sourceNode = nodes.find((n) => n.id === connection.source);
    const targetNode = nodes.find((n) => n.id === connection.target);
    if (sourceNode?.type !== "videoInputNode") return;
    if (targetNode?.type !== "videoGeneratorNode") return;

    const videoModelId = (targetNode.data?.videoModel as string | undefined) ?? "kling-3.0";
    const cfg = VIDEO_MODELS.find((m) => m.id === videoModelId);
    if (!cfg) return;

    // Pick the right cap: videoRef uses videoRefMaxDuration, resource uses durationMax
    const maxDuration = h === "videoRef"
      ? cfg.apiInput.videoRefMaxDuration
      : cfg.apiInput.durationMax > 0 ? cfg.apiInput.durationMax : undefined;
    if (!maxDuration) return;

    const videoDuration = sourceNode.data?.videoDuration as number | undefined;
    if (!videoDuration) return;

    // If a trim is already applied, use the trimmed duration — not the full video length
    const trimStart = sourceNode.data?.trimStart as number | undefined;
    const trimEnd = sourceNode.data?.trimEnd as number | undefined;
    const effectiveDuration = (trimStart !== undefined && trimEnd !== undefined)
      ? trimEnd - trimStart
      : videoDuration;

    if (effectiveDuration <= maxDuration) return;

    // Video exceeds model limit — ask the VideoInputNode to open the trimmer
    updateNodeData(connection.source, { triggerTrimMaxDuration: maxDuration });
  }, [onConnect, nodes, updateNodeData]);

  // ── Edge drop → node picker ─────────────────────────────────────────────
  const [isConnecting, setIsConnecting] = useState(false);
  const [isRubberBandSelecting, setIsRubberBandSelecting] = useState(false);
  const [dropState, setDropState] = useState<DropState | null>(null);
  const [log, setLog] = useState<{ text: string; ok: boolean }[]>([]);

  // ── Add-node menu (+ button) ─────────────────────────────────────────
  const [addMenuAnchor, setAddMenuAnchor] = useState<DOMRect | null>(null);

  const setSettingsOpen = useWorkflowStore((s) => s.setSettingsOpen);
  const [exporting, setExporting] = useState(false);

  const handleExport = useCallback(async () => {
    const { spaces, activeSpaceId, nodes: liveNodes, edges: liveEdges, nodeCounters } = useWorkflowStore.getState();
    const saved = spaces.find((sp) => sp.id === activeSpaceId);
    // The store keeps the open canvas separately from the saved space until the next sync.
    const space = saved ? { ...saved, nodes: liveNodes, edges: liveEdges, nodeCounters } : undefined;
    if (!space || space.nodes.length === 0) {
      useWorkflowStore.getState().addToast("Nothing to export yet", "error");
      return;
    }
    setExporting(true);
    try {
      const { exportWorkflow } = await import("@/lib/exportWorkflow");
      const result = await exportWorkflow(space);
      useWorkflowStore.getState().addToast(
        result.skipped > 0
          ? `Exported with ${result.assetCount} file(s); ${result.skipped} could not be bundled and keep their original links`
          : `Exported with ${result.assetCount} file(s)`,
        result.skipped > 0 ? "info" : "success",
      );
    } catch (error) {
      useWorkflowStore.getState().addToast(`Export failed: ${error instanceof Error ? error.message : "unknown error"}`, "error");
    } finally {
      setExporting(false);
    }
  }, []);
  const activeSpaceId = useWorkflowStore((s) => s.activeSpaceId);
  const activeSpace = useWorkflowStore((s) => s.spaces.find((sp) => sp.id === s.activeSpaceId));
  const [shareModalOpen, setShareModalOpen] = useState(false);

  // ── Alignment snap guides ─────────────────────────────────────────────────────
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const snapTargetRef = useRef<{ id: string; x: number; y: number } | null>(null);

  const push = useCallback((text: string, ok = true) => {
    setLog((l) => [...l.slice(-60), { text, ok }]);
  }, []);

  // Prompt inputs accept one source. Image/reference inputs accept up to 16,
  // matching GPT Image 2.5; individual model caps are still applied at request time.
  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      // Prevent self-loops
      if (connection.source === connection.target) return false;

      const source = nodes.find((n) => n.id === connection.source);
      const target = nodes.find((n) => n.id === connection.target);

      // Ref nodes are pure sources — nothing functional can connect into them.
      // Exception: the decorative input handles accept any wire but do nothing with it.
      if (target?.type === "imageInputNode" || target?.type === "videoInputNode") {
        return connection.targetHandle === "decorativeText" || connection.targetHandle === "decorativeImage";
      }

      // Prompt handles accept deterministic text sources and text-producing nodes.
      if (
        connection.targetHandle === "prompt" &&
        source?.type !== "promptNode" &&
        source?.type !== "assistantNode" &&
        source?.type !== "visionNode" &&
        source?.type !== "variableNode" &&
        source?.type !== "textContentNode" &&
        source?.type !== "promptComposerNode"
      ) return false;

      // Listing Set's IMAGES output carries a bundle of images: only multi-image inputs accept it.
      if (source?.type === "listingSetNode") {
        const th = connection.targetHandle;
        const multi = th === "references" && (target?.type === "visionNode" || target?.type === "assistantNode");
        if (!(multi || (th === "image" && target?.type === "generateNode"))) return false;
      }

      // Text Overlay accepts an app image, image-style, optional Variables/Brand
      // context for AI copy refinement, and (legacy) structured Text Content.
      if (target?.type === "textRendererNode") {
        const validRendererSource =
          (connection.targetHandle === "image" && (source?.type === "generateNode" || source?.type === "imageInputNode" || source?.type === "textRendererNode")) ||
          (connection.targetHandle === "text" && (source?.type === "textContentNode" || source?.type === "copyComposerNode")) ||
          (connection.targetHandle === "style" && source?.type === "styleProfileNode") ||
          (connection.targetHandle === "variables" && (source?.type === "variableNode" || source?.type === "brandProfileNode"));
        if (!validRendererSource) return false;
        if (connection.targetHandle !== "variables" && edges.some((edge) => edge.target === connection.target && edge.targetHandle === connection.targetHandle)) return false;
      }

      // Listing Set: product photos (max 16), spec nodes, and one Image node for settings.
      if (target?.type === "listingSetNode") {
        const dup = edges.some((edge) => edge.source === connection.source && edge.target === connection.target && edge.targetHandle === connection.targetHandle);
        if (dup) return false;
        if (connection.targetHandle === "references") return (source?.type === "imageInputNode" || source?.type === "generateNode" || source?.type === "textRendererNode");
        if (connection.targetHandle === "specs") return source?.type === "variableNode" || source?.type === "brandProfileNode" || source?.type === "styleProfileNode";
        if (connection.targetHandle === "settings") return source?.type === "generateNode" && !edges.some((edge) => edge.target === connection.target && edge.targetHandle === "settings");
        return false;
      }

      // Vision accepts ordered images (max 16) and one optional text brief.
      if (target?.type === "visionNode") {
        if (connection.targetHandle === "prompt") {
          if (source?.type !== "promptNode" && source?.type !== "assistantNode" && source?.type !== "visionNode" && source?.type !== "variableNode" && source?.type !== "textContentNode" && source?.type !== "promptComposerNode") return false;
          return !edges.some((edge) => edge.target === connection.target && edge.targetHandle === "prompt");
        }
        if (connection.targetHandle === "references") {
          if (source?.type !== "imageInputNode" && source?.type !== "generateNode" && source?.type !== "textRendererNode" && source?.type !== "listingSetNode") return false;
          if (edges.some((edge) => edge.source === connection.source && edge.target === connection.target && edge.targetHandle === "references")) return false;
          const used = edges
            .filter((edge) => edge.target === connection.target && edge.targetHandle === "references")
            .reduce((total, edge) => {
              const candidate = nodes.find((node) => node.id === edge.source);
              return total + (candidate?.type === "imageInputNode" && Array.isArray(candidate.data.referenceImages) ? candidate.data.referenceImages.length : 1);
            }, 0);
          const adding = source.type === "imageInputNode" && Array.isArray(source.data.referenceImages) ? source.data.referenceImages.length : 1;
          return used + adding <= 16;
        }
        return false;
      }

      // AI Agent accepts optional structured context and multiple image references.
      if (target?.type === "assistantNode") {
        if (connection.targetHandle === "variables") {
          return source?.type === "variableNode" || source?.type === "brandProfileNode" || source?.type === "styleProfileNode";
        }
        if (connection.targetHandle === "references") {
          if (source?.type !== "imageInputNode" && source?.type !== "generateNode" && source?.type !== "textRendererNode" && source?.type !== "listingSetNode") return false;
          const connectedCount = edges
            .filter((edge) => edge.target === connection.target && edge.targetHandle === "references")
            .reduce((total, edge) => {
              const candidate = nodes.find((node) => node.id === edge.source);
              return total + (candidate?.type === "imageInputNode" && Array.isArray(candidate.data.referenceImages) ? candidate.data.referenceImages.length : 1);
            }, 0);
          const sourceCount = source.type === "imageInputNode" && Array.isArray(source.data.referenceImages) ? source.data.referenceImages.length : 1;
          return connectedCount + sourceCount <= 16 && !edges.some((edge) => edge.source === connection.source && edge.target === connection.target && edge.targetHandle === "references");
        }
        if (connection.targetHandle === "prompt") {
          if (source?.type !== "promptNode" && source?.type !== "assistantNode" && source?.type !== "visionNode" && source?.type !== "variableNode" && source?.type !== "textContentNode" && source?.type !== "promptComposerNode") return false;
          return !edges.some((edge) => edge.target === connection.target && edge.targetHandle === "prompt");
        }
        return false;
      }

      // Copy Composer takes one Text Content node (required) plus optional
      // Variables / Brand Context. Image Style Profiles are excluded.
      if (target?.type === "copyComposerNode") {
        const validCopySource =
          (connection.targetHandle === "text" && source?.type === "textContentNode") ||
          (connection.targetHandle === "variables" && (source?.type === "variableNode" || source?.type === "brandProfileNode"));
        if (!validCopySource) return false;
        if (connection.targetHandle === "text" && edges.some((edge) => edge.target === connection.target && edge.targetHandle === "text")) return false;
      }

      // Prompt Composer tokens are named by Variables and Profile (Brand Context / Image Style Profile) nodes.
      if (connection.targetHandle === "variables" && source?.type !== "variableNode" && source?.type !== "brandProfileNode" && source?.type !== "styleProfileNode") return false;

      // videoRef handle only accepts video nodes
      if (connection.targetHandle === "videoRef") {
        if (source?.type !== "videoInputNode" && source?.type !== "videoGeneratorNode") return false;
      }

      // Image/resource handles do not accept text (prompt) nodes. The only AI
      // Agent image edge is its explicit ordered reference-bundle output.
      if (
        (source?.type === "promptNode" || source?.type === "variableNode" || source?.type === "textContentNode" || source?.type === "brandProfileNode" || source?.type === "styleProfileNode" || source?.type === "promptComposerNode" || source?.type === "visionNode") &&
        (connection.targetHandle === "image" ||
          connection.targetHandle === "resource" ||
          connection.targetHandle === "startFrame" ||
          connection.targetHandle === "endFrame" ||
          connection.targetHandle === "videoRef")
      ) return false;

      if (connection.targetHandle === "image" && source?.type === "assistantNode" && connection.sourceHandle !== "refsOut") return false;

      if (target?.type === "generateNode") {
        if (connection.targetHandle === "prompt") {
          const taken = edges.some(
            (e) => e.target === connection.target && e.targetHandle === "prompt"
          );
          if (taken) return false;
        }
        if (connection.targetHandle === "image") {
          const imageEdges = edges.filter(
            (e) => e.target === connection.target && e.targetHandle === "image"
          );
          const count = imageEdges.reduce((total, edge) => {
            const candidate = nodes.find((node) => node.id === edge.source);
            return total + (candidate?.type === "imageInputNode" && Array.isArray(candidate.data.referenceImages) ? candidate.data.referenceImages.length : 1);
          }, 0);
          const sourceCount = source?.type === "imageInputNode" && Array.isArray(source.data.referenceImages) ? source.data.referenceImages.length : 1;
          if (count + sourceCount > 16) return false;
          const hasBundle = edges.some((edge) => edge.target === connection.target && edge.targetHandle === "image" && nodes.find((candidate) => candidate.id === edge.source)?.type === "assistantNode");
          const addingBundle = source?.type === "assistantNode" && connection.sourceHandle === "refsOut";
          if ((hasBundle && !addingBundle) || (addingBundle && count > 0)) return false;

          // Same image source cannot be connected twice to the same node
          const duplicate = edges.some(
            (e) =>
              e.source === connection.source &&
              e.target === connection.target &&
              e.targetHandle === "image"
          );
          if (duplicate) return false;
        }
      }

      // Video generator: prompt/startFrame/endFrame accept 1 each; resource accepts up to 3
      if (target?.type === "videoGeneratorNode") {
        const videoModelId = (target.data?.videoModel as string | undefined) ?? "kling-3.0";
        const videoCfg = VIDEO_MODELS.find((m) => m.id === videoModelId);
        const isMotionControl = videoCfg?.apiInput.useMotionControl === true;

        // Only allow handles that the selected model actually supports
        if (connection.targetHandle && !videoCfg?.handles.includes(connection.targetHandle as never)) {
          return false;
        }

        if (
          connection.targetHandle === "prompt" ||
          connection.targetHandle === "startFrame" ||
          connection.targetHandle === "endFrame"
        ) {
          const taken = edges.some(
            (e) => e.target === connection.target && e.targetHandle === connection.targetHandle
          );
          if (taken) return false;
        }
        if (connection.targetHandle === "resource") {
          // Motion control uses videoRef instead — resource is blocked above via handles check
          const maxResources = isMotionControl ? 0 : 3;
          const count = edges.filter(
            (e) => e.target === connection.target && e.targetHandle === "resource"
          ).length;
          if (count >= maxResources) return false;
          // Same source can't connect twice via resource
          const dup = edges.some(
            (e) => e.source === connection.source && e.target === connection.target && e.targetHandle === "resource"
          );
          if (dup) return false;
        }
        if (connection.targetHandle === "videoRef") {
          // Motion control: only 1 reference video allowed
          const taken = edges.some(
            (e) => e.target === connection.target && e.targetHandle === "videoRef"
          );
          if (taken) return false;
        }
      }

      return true;
    },
    [nodes, edges]
  );

  // Tag the ReactFlow container with the output handle type so CSS can filter compatible inputs
  const onConnectStart = useCallback((event: MouseEvent | TouchEvent, params?: { nodeId: string | null; handleId: string | null; handleType: "source" | "target" | null }) => {
    const handle = (event.target as HTMLElement)?.closest?.(".react-flow__handle") as HTMLElement | null;
    const rf = (event.target as HTMLElement)?.closest?.(".react-flow") as HTMLElement | null;
    if (!handle || !rf) return;
    // Mark every handle that cannot accept this drag, using the real validation rules.
    if (params?.nodeId && params.handleType) {
      const fromSource = params.handleType === "source";
      rf.querySelectorAll<HTMLElement>(".react-flow__handle").forEach((el) => {
        const otherNode = el.dataset.nodeid;
        const isTarget = el.classList.contains("target");
        if (!otherNode || (fromSource ? !isTarget : el.classList.contains("target"))) return;
        const otherHandle = el.dataset.handleid ?? null;
        const ok = isValidConnection(fromSource
          ? { source: params.nodeId!, sourceHandle: params.handleId, target: otherNode, targetHandle: otherHandle }
          : { source: otherNode, sourceHandle: otherHandle, target: params.nodeId!, targetHandle: params.handleId });
        el.setAttribute("data-connect-valid", ok ? "true" : "false");
      });
    }
    let type = "unknown";
    if (handle.classList.contains("node-handle-icon-out-text")) type = "prompt";
    else if (handle.classList.contains("node-handle-icon-out-image")) type = "image";
    else if (handle.classList.contains("node-handle-icon-out-video")) type = "video";
    else if (handle.classList.contains("node-handle-icon-out-audio")) type = "audio";
    else if (handle.classList.contains("node-handle-prompt")) type = "prompt";
    else if (handle.classList.contains("node-handle-source")) type = "image";
    else if (handle.classList.contains("node-handle-video")) type = "video";
    rf.setAttribute("data-connecting-type", type);
    setConnectingHandleType(type);
    setIsConnecting(true);
    handle.classList.add("node-handle-connecting");
  }, [setConnectingHandleType, isValidConnection]);

  // Show node-picker when an edge is dragged and released on empty canvas
  const onConnectEnd = useCallback(
    (
      event: MouseEvent | TouchEvent,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      connectionState: any,
    ) => {
      // Remove connecting-type tag and handle highlight
      const rf = ((event.target as HTMLElement)?.closest?.(".react-flow") ?? document.querySelector(".react-flow")) as HTMLElement | null;
      rf?.removeAttribute("data-connecting-type");
      document.querySelectorAll(".node-handle-connecting").forEach((el) => el.classList.remove("node-handle-connecting"));
      document.querySelectorAll("[data-connect-valid]").forEach((el) => el.removeAttribute("data-connect-valid"));
      setConnectingHandleType(null);
      setIsConnecting(false);

      // toHandle is set whenever the drag landed on any handle (valid or blocked).
      // isValid is true when the connection was accepted.
      // Either condition means the user wasn't dropping on empty canvas → skip picker.
      if (connectionState.toHandle || connectionState.isValid) return;
      // No source node → drag started from canvas, skip
      if (!connectionState.fromNode) return;

      const { clientX, clientY } =
        "changedTouches" in event
          ? (event as TouchEvent).changedTouches[0]
          : (event as MouseEvent);

      setDropState({
        screenX: clientX,
        screenY: clientY,
        sourceNodeId: connectionState.fromNode.id,
        sourceNodeType: connectionState.fromNode.type,
        sourceHandleId: connectionState.fromHandle?.id ?? null,
        isInputHandle: connectionState.fromHandle?.type === "target",
      });
    },
    [],
  );

  const setAuthModalOpen = useWorkflowStore((s) => s.setAuthModalOpen);
  const addToast   = useWorkflowStore((s) => s.addToast);
  const kieKeySet  = useWorkflowStore((s) => s.kieKeySet);

  const runAll = useCallback(async () => {
    const token = await getAccessToken();
    if (!token && !IS_LOCAL_MODE) {
      setAuthModalOpen(true);
      return;
    }

    setIsRunning(true);
    setLog([]);
    push("Running workflow…");
    const order = topoSort(nodes, edges);

    for (const nodeId of order) {
      const node = nodes.find((n) => n.id === nodeId) as Node<NodeData> | undefined;
      if (!node) continue;

      // ── Prompt Composer ────────────────────────────────────────────────────
      // AI-only: compose through /api/assistant BEFORE downstream generators
      // consume this node's prompt, so image/video nodes read the AI result.
      // The prompt body is the deterministic structured JSON context alone.
      if (node.type === "promptComposerNode") {
        const fresh = useWorkflowStore.getState().nodes as Node<NodeData>[];
        const comp = resolveComposerTemplate(nodeId, fresh, edges);

        if (debugMode) {
          console.log(`[DEBUG] composerNode=${node.id}`, { model: node.data.composerModel });
          push(`[DEBUG] ${node.id} — logged to console`);
          continue;
        }

        const composerContext = buildComposerContext(comp.connectedValues);
        if (!Object.values(composerContext).some((section) => Object.keys(section).length > 0)) {
          updateNodeData(nodeId, { status: "error", errorMsg: "No valid connected context to compose.", resolvedPrompt: "", prompt: "" });
          push(`[${node.id}] skipped — no valid connected context`, false);
          continue;
        }

        push(`[${node.id}] composing with AI…`);
        updateNodeData(nodeId, { status: "running", errorMsg: undefined, resolvedPrompt: "", prompt: "" });

        try {
          const model = (node.data.composerModel as string | undefined) ?? "claude-sonnet-4-6";
          const customProvider = model.startsWith("custom:") ? loadCustomProviderConfig() : undefined;
          const res = await fetch("/api/assistant", {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({
              prompt: buildComposerPrompt(comp.connectedValues, buildComposerTargetMedia(nodeId, fresh, edges)),
              model,
              systemPrompt: buildAgentSystemPrompt(COMPOSER_OUTPUT_CONTRACT),
              ...(customProvider ? { customProvider } : {}),
            }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({ error: "Composing failed" }));
            throw new Error(err.error ?? "Composing failed");
          }

          const reader = res.body!.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let accumulated = "";
          outer: while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const payload = line.slice(6).trim();
              if (payload === "[DONE]") break outer;
              try {
                const parsed = JSON.parse(payload);
                const delta =
                  (parsed.type === "content_block_delta" && parsed.delta?.type === "text_delta"
                    ? parsed.delta.text
                    : null) ??
                  parsed.choices?.[0]?.delta?.content ??
                  "";
                if (delta) { accumulated += delta; updateNodeData(nodeId, { resolvedPrompt: accumulated, prompt: accumulated }); }
              } catch { /* skip malformed SSE lines */ }
            }
          }
          updateNodeData(nodeId, { status: "done", resolvedPrompt: accumulated, prompt: accumulated });
          push(`[${node.id}] done`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          // AI failure: clear the final prompt so downstream generators skip
          // (they never consume an older resolvedPrompt or raw JSON).
          updateNodeData(nodeId, { status: "error", errorMsg: msg, resolvedPrompt: "", prompt: "" });
          push(`[${node.id}] error: ${msg} — downstream skipped (no prompt)`, false);
        }
      }

      // ── Copy Composer ──────────────────────────────────────────────────────
      // AI-only: refines the exact authored Text Content (plus optional
      // Variables / Brand Context) into strict structured copy JSON. The raw
      // text is preserved verbatim; only copy the user explicitly accepts
      // (copyAccepted === true) is exposed to a downstream Text Renderer.
      if (node.type === "copyComposerNode") {
        const fresh = useWorkflowStore.getState().nodes as Node<NodeData>[];
        const copyInputs = resolveCopyComposerInputs(nodeId, fresh, edges);

        if (!copyInputs.raw || !hasRefinedCopy(copyInputs.raw)) {
          updateNodeData(nodeId, { status: "error", errorMsg: "Connect a Text Content node with non-empty text.", copyAccepted: false });
          push(`[${node.id}] skipped — no raw Text Content`, false);
          continue;
        }

        if (debugMode) {
          console.log(`[DEBUG] copyComposerNode=${node.id}`, { model: node.data.copyModel });
          push(`[DEBUG] ${node.id} — logged to console`);
          continue;
        }

        push(`[${node.id}] composing copy with AI…`);
        updateNodeData(nodeId, {
          status: "running",
          errorMsg: undefined,
          copyJson: "",
          refinedTextContent: undefined,
          copyAccepted: false,
          copyDraftRawSignature: undefined,
          copyAcceptedRawSignature: undefined,
          copySourceId: undefined,
          staleCopyNote: undefined,
        });

        try {
          const model = (node.data.copyModel as string | undefined) ?? "claude-sonnet-4-6";
          const customProvider = model.startsWith("custom:") ? loadCustomProviderConfig() : undefined;
          const res = await fetch("/api/assistant", {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({
              prompt: buildCopyComposerPrompt(copyInputs),
              model,
              systemPrompt: buildAgentSystemPrompt(COPY_OUTPUT_CONTRACT),
              ...(customProvider ? { customProvider } : {}),
            }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({ error: "Copy composing failed" }));
            throw new Error(err.error ?? "Copy composing failed");
          }

          const reader = res.body!.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let accumulated = "";
          outer: while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const payload = line.slice(6).trim();
              if (payload === "[DONE]") break outer;
              try {
                const parsed = JSON.parse(payload);
                const delta =
                  (parsed.type === "content_block_delta" && parsed.delta?.type === "text_delta"
                    ? parsed.delta.text
                    : null) ??
                  parsed.choices?.[0]?.delta?.content ??
                  "";
                if (delta) { accumulated += delta; updateNodeData(nodeId, { copyJson: accumulated }); }
              } catch { /* skip malformed SSE lines */ }
            }
          }

          const refinedFields = parseCopyJson(accumulated);
          if (!refinedFields) {
            updateNodeData(nodeId, {
              status: "error",
              errorMsg: "The model did not return valid structured copy JSON. No copy was produced.",
              copyJson: accumulated,
              refinedTextContent: undefined,
              copyAccepted: false,
            });
            push(`[${node.id}] error: invalid structured copy JSON — nothing exposed`, false);
            continue;
          }

          const validation = validateRefinedCopy(copyInputs.raw, refinedFields);
          if (!validation.ok) {
            const message = validation.warnings.join(" ");
            updateNodeData(nodeId, { status: "error", errorMsg: message, copyJson: accumulated, refinedTextContent: undefined, copyAccepted: false });
            push(`[${node.id}] error: ${message} — nothing exposed`, false);
            continue;
          }
          const merged = mergeRefinedCopy(copyInputs.raw, refinedFields);
          updateNodeData(nodeId, {
            status: "done",
            copyJson: accumulated,
            refinedTextContent: merged,
            copyAccepted: false,
            copyDraftRawSignature: rawCopySignature(copyInputs.raw),
            copyAcceptedRawSignature: undefined,
            copySourceId: copyInputs.textSourceId,
            staleCopyNote: undefined,
            errorMsg: undefined,
          });
          push(`[${node.id}] done — accept the copy before the Text Renderer uses it`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          updateNodeData(nodeId, { status: "error", errorMsg: msg, copyJson: "", refinedTextContent: undefined, copyAccepted: false });
          push(`[${node.id}] error: ${msg} — nothing exposed`, false);
        }
      }

      // ── Image generator ─────────────────────────────────────────────────────
      if (node.type === "generateNode") {
        // Extract frames from VideoInputNodes on the image handle that lack a capturedFrameUrl.
        // Uses trimEnd if set (end frame), otherwise trimStart ?? 0 (start / first frame).
        const videoImageEdges = edges.filter(
          (e) => e.target === nodeId && e.targetHandle === "image" &&
            useWorkflowStore.getState().nodes.find((n) => n.id === e.source)?.type === "videoInputNode"
        );
        for (const edge of videoImageEdges) {
          const src = useWorkflowStore.getState().nodes.find((n) => n.id === edge.source);
          if (!src || (src.data.capturedFrameUrl as string | undefined)) continue;
          const videoUrl = (src.data.videoUrl ?? src.data.r2Url) as string | undefined;
          if (!videoUrl || videoUrl.startsWith("blob:")) continue;
          const trimStart = src.data.trimStart as number | undefined;
          const trimEnd = src.data.trimEnd as number | undefined;
          const extractBody = trimEnd !== undefined
            ? { videoUrl, timeSeconds: trimEnd }
            : { videoUrl, timeSeconds: trimStart ?? 0 };
          try {
            const r = await fetch("/api/extract-frame", {
              method: "POST",
              headers: authHeaders(token),
              body: JSON.stringify(extractBody),
            });
            const j = await r.json();
            if (j.cdnUrl) updateNodeData(src.id, { capturedFrameUrl: j.cdnUrl });
          } catch { /* proceed without */ }
        }

        const freshGenerationNodes = useWorkflowStore.getState().nodes as Node<NodeData>[];
        const packageValidation = validateAgentGenerationPackage(nodeId, freshGenerationNodes, edges);
        if (packageValidation.error) {
          updateNodeData(nodeId, { status: "error", errorMsg: packageValidation.error });
          push(`[${node.id}] skipped — ${packageValidation.error}`, false);
          continue;
        }
        const upstream = resolveInputs(nodeId, freshGenerationNodes, edges);
        if (upstream.referenceError) {
          updateNodeData(nodeId, { status: "error", errorMsg: upstream.referenceError });
          push(`[${node.id}] skipped — ${upstream.referenceError}`, false);
          continue;
        }
        const prompt = upstream.prompt;
        const imageUrls = upstream.imageUrls;
        const connectedImageCount = edges.filter((edge) => edge.target === nodeId && edge.targetHandle === "image").length;
        if (connectedImageCount > 0 && imageUrls.length === 0) {
          const error = "Connected reference images are not ready. Wait for uploads or run the AI Agent again.";
          updateNodeData(nodeId, { status: "error", errorMsg: error });
          push(`[${node.id}] skipped — ${error}`, false);
          continue;
        }
        const aspectRatio = node.data.aspectRatio ?? "1:1";
        const quality = node.data.quality ?? "1k";
        const payload = { prompt, imageUrls, model: node.data.model, aspectRatio, quality };

        if (!prompt?.trim()) {
          const promptNodeId = edges.find(
            (e) => e.target === nodeId && e.targetHandle === "prompt"
          )?.source;
          if (promptNodeId) updateNodeData(promptNodeId, { hasError: true });
          push(`[${node.id}] skipped — prompt is empty`, false);
          continue;
        }

        if (debugMode) {
          console.log(`[DEBUG] node=${node.id}`, payload);
          push(`[DEBUG] ${node.id} — logged to console`);
          continue;
        }

        push(`[${node.id}] ${aspectRatio} · ${imageUrls.length} image(s)…`);
        updateNodeData(nodeId, { status: "running", imageUrl: undefined });

        try {
          // Submit job
          const res = await fetch("/api/generate", {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error);

          const { taskId, referenceImageUrls } = data as {
            taskId: string;
            referenceImageUrls?: string[];
          };

          // If reference images were uploaded to R2, update those nodes immediately
          if (referenceImageUrls?.length) {
            const imageEdges = edges.filter(
              (e) => e.target === nodeId && e.targetHandle === "image"
            );
            referenceImageUrls.forEach((cdnUrl, i) => {
              const srcId = imageEdges[i]?.source;
              if (srcId) updateNodeData(srcId, { r2Url: cdnUrl });
            });
          }

          // Poll /api/job-status until done (image generate is async/callback-based)
          push(`[${node.id}] waiting for result…`);
          let imageUrl: string | undefined;
          for (let attempt = 0; attempt < 120; attempt++) {
            await new Promise((r) => setTimeout(r, 3000));
            const poll = await fetch(`/api/job-status?taskId=${taskId}`);
            const result = await poll.json();
            if (result.status === "done") { imageUrl = result.imageUrl; break; }
            if (result.status === "error") throw new Error(result.error ?? "Generation failed");
            if (attempt > 0 && attempt % 5 === 0) push(`[${node.id}] still waiting…`);
          }

          if (!imageUrl) throw new Error("Timed out waiting for generation result");
          updateNodeData(nodeId, { status: "done", imageUrl });
          push(`[${node.id}] done`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          updateNodeData(nodeId, { status: "error", errorMsg: msg });
          push(`[${node.id}] error: ${msg}`, false);
        }
      }

      // ── Text Renderer ──────────────────────────────────────────────────────
      // A pure deterministic still-image pass. It never asks an LLM to render
      // or rewrite copy; it composites approved Text Content into the authored
      // Style Profile copy-space after upstream media is ready.
      if (node.type === "textRendererNode") {
        const fresh = useWorkflowStore.getState().nodes as Node<NodeData>[];
        const rendererInputs = resolveTextRendererInputs(nodeId, fresh, edges);
        const renderContent = resolveTextRendererContent(rendererInputs, node.data);
        if (!rendererInputs.imageUrl || !renderContent || !rendererInputs.composition || !hasRenderableText(renderContent)) {
          updateNodeData(nodeId, { status: "error", errorMsg: "Connect an image, non-empty Text Content, and Image Style Profile text area." });
          push(`[${node.id}] skipped — missing image, text, or text area`, false);
          continue;
        }
        if (debugMode) {
          console.log(`[DEBUG] textRendererNode=${node.id}`, rendererInputs);
          push(`[DEBUG] ${node.id} — logged to console`);
          continue;
        }
        push(`[${node.id}] rendering text overlay…`);
        updateNodeData(nodeId, { status: "running", imageUrl: undefined, errorMsg: undefined, truncatedLines: 0, renderedInputSignature: undefined });
        try {
          const font = resolveTextFont(loadTextFonts(), renderContent.fontFamily);
          const settings = loadTextRenderingSettings();
          const response = await fetch("/api/render-text", {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({
              imageUrl: rendererInputs.imageUrl,
              content: renderContent,
              composition: rendererInputs.composition,
              settings,
              ...(font?.familyKey ? { fontUrl: font.url, fontFamilyKey: font.familyKey } : {}),
            }),
          });
          const result = await response.json().catch(() => ({})) as { imageUrl?: string; error?: string; truncatedLines?: number };
          if (!response.ok || !result.imageUrl) throw new Error(result.error ?? "Text render failed");
          updateNodeData(nodeId, {
            status: "done",
            imageUrl: result.imageUrl,
            errorMsg: undefined,
            truncatedLines: typeof result.truncatedLines === "number" ? result.truncatedLines : 0,
            renderedInputSignature: rendererInputSignature({ ...rendererInputs, content: renderContent }, settings, font?.url, font?.familyKey),
          });
          push(`[${node.id}] done${result.truncatedLines ? ` — ${result.truncatedLines} line(s) clipped` : ""}`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          updateNodeData(nodeId, { status: "error", errorMsg: msg });
          push(`[${node.id}] error: ${msg}`, false);
        }
      }

      // ── Listing Set ─────────────────────────────────────────────────────────
      // The node owns its own run (prompts, images, pacing). Trigger it in "all"
      // mode and wait for it to settle so downstream nodes see its results.
      if (node.type === "listingSetNode") {
        push(`[${node.id}] running listing set…`);
        updateNodeData(nodeId, { pendingGenerate: true });
        await new Promise<void>((resolve) => {
          const started = Date.now();
          const timer = setInterval(() => {
            const cur = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
            const settled = !cur || (!cur.data.pendingGenerate && cur.data.status !== "running" && Date.now() - started > 1500);
            if (settled || Date.now() - started > 30 * 60_000) { clearInterval(timer); resolve(); }
          }, 1000);
        });
        push(`[${node.id}] listing set finished`);
      }

      // ── Vision assessment ───────────────────────────────────────────────────
      if (node.type === "visionNode") {
        const fresh = useWorkflowStore.getState().nodes as Node<NodeData>[];
        const resolution = resolveReferenceImages(nodeId, fresh, edges, "references");
        const visionModel = (node.data.visionModel as string | undefined) ?? "gpt-5-2";
        const error = resolution.error
          ?? (resolution.references.length === 0 ? "Connect at least one image to assess." : undefined)
          ?? (visionModelReady(visionModel) ? undefined : "Select GPT 5.2 · Vision or a custom model marked Vision.");
        if (error) {
          updateNodeData(nodeId, { status: "error", errorMsg: error });
          push(`[${node.id}] skipped — ${error}`, false);
          continue;
        }
        if (debugMode) { push(`[DEBUG] ${node.id} — vision skipped`); continue; }
        push(`[${node.id}] assessing images…`);
        updateNodeData(nodeId, { status: "running", outputText: "", errorMsg: undefined });
        try {
          const text = await runVisionAssessment({
            model: visionModel,
            presetId: node.data.visionPreset,
            promptId: node.data.visionPromptId,
            outputMode: node.data.visionOutput === "json" ? "json" : "text",
            question: (node.data.localPrompt as string | undefined) ?? "",
            connectedText: resolveInputs(nodeId, fresh, edges).prompt ?? "",
            references: resolution.references,
            headers: authHeaders(token),
            onDelta: (acc) => updateNodeData(nodeId, { outputText: acc }),
          });
          updateNodeData(nodeId, { status: "done", outputText: text });
          push(`[${node.id}] done`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          updateNodeData(nodeId, { status: "error", errorMsg: msg, outputText: "" });
          push(`[${node.id}] error: ${msg}`, false);
        }
      }

      // ── Assistant (text-to-text LLM) ────────────────────────────────────────
      if (node.type === "assistantNode") {
        const fresh = useWorkflowStore.getState().nodes as Node<NodeData>[];
        const upstream = resolveInputs(nodeId, fresh, edges);
        const localPrompt = (node.data.localPrompt as string | undefined) ?? "";
        const connectedValues = resolveComposerConnections(nodeId, fresh, edges);
        const authoredPrompt = [upstream.prompt?.trim(), localPrompt.trim()].filter(Boolean).join("\n\n");
        const referenceResolution = resolveReferenceImages(nodeId, fresh, edges, "references");
        if (referenceResolution.error) {
          updateNodeData(nodeId, { status: "error", errorMsg: referenceResolution.error });
          push(`[${node.id}] skipped — ${referenceResolution.error}`, false);
          continue;
        }
        const references = referenceResolution.references;
        const agentModel = (node.data.model as string | undefined) ?? "claude-sonnet-4-6";
        if (references.length > 0 && agentModel !== "gpt-5-2" && !customModelSupportsVision(agentModel)) {
          const error = "Connected reference images require GPT 5.2 · Vision or a custom model marked Vision.";
          updateNodeData(nodeId, { status: "error", errorMsg: error });
          push(`[${node.id}] skipped — ${error}`, false);
          continue;
        }
        const prompt = [
          connectedValues.length ? buildComposerPrompt(connectedValues, undefined, authoredPrompt) : authoredPrompt,
          numberedReferencePrompt(references),
        ].filter(Boolean).join("\n\n");

        if (!prompt.trim()) {
          push(`[${node.id}] skipped — prompt is empty`, false);
          continue;
        }

        if (debugMode) {
          console.log(`[DEBUG] assistantNode=${node.id}`, { prompt, model: node.data.model });
          push(`[DEBUG] ${node.id} — logged to console`);
          continue;
        }

        push(`[${node.id}] generating text…`);
        updateNodeData(nodeId, { status: "running", outputText: "", errorMsg: undefined, referencePackage: undefined, agentInputSignature: undefined });

        try {
          const model = agentModel;
          const customProvider = model.startsWith("custom:") ? loadCustomProviderConfig() : undefined;
          const res = await fetch("/api/assistant", {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({
              prompt,
              model,
              references,
              systemPrompt: resolveAgentSystemPrompt(
                typeof node.data.systemPromptId === "string" ? node.data.systemPromptId : undefined,
                connectedValues.length ? COMPOSER_OUTPUT_CONTRACT : undefined,
              ),
              ...(customProvider ? { customProvider: { ...customProvider, vision: customModelSupportsVision(model) } } : {}),
            }),
            signal: AbortSignal.timeout(300_000),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({ error: "Generation failed" }));
            throw new Error(err.error ?? "Generation failed");
          }

          const reader = res.body!.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let accumulated = "";
          let terminalReceived = false;
          outer: while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const payload = line.slice(6).trim();
              if (payload === "[DONE]") { terminalReceived = true; break outer; }
              let parsed: {
                type?: string;
                error?: { message?: string };
                delta?: { type?: string; text?: string };
                choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
              };
              try { parsed = JSON.parse(payload) as typeof parsed; } catch { continue; }
              if (parsed.type === "error" || parsed.error) throw new Error(parsed.error?.message ?? "The AI provider stream failed.");
              if (parsed.type === "message_stop" || parsed.choices?.[0]?.finish_reason) terminalReceived = true;
              const delta =
                (parsed.type === "content_block_delta" && parsed.delta?.type === "text_delta"
                  ? parsed.delta.text
                  : null) ??
                parsed.choices?.[0]?.delta?.content ??
                "";
              if (delta) { accumulated += delta; updateNodeData(nodeId, { outputText: accumulated }); }
            }
          }
          if (!terminalReceived) throw new Error("The AI Agent response ended before completion. Please try again.");
          if (!accumulated.trim()) throw new Error("The AI Agent returned no text. Please try again.");
          const signature = resolveAgentSignature(nodeId, useWorkflowStore.getState().nodes as Node<NodeData>[], edges, references);
          updateNodeData(nodeId, {
            status: "done",
            outputText: accumulated,
            agentInputSignature: signature,
            referencePackage: { prompt: accumulated, references, signature },
          });
          push(`[${node.id}] done`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          updateNodeData(nodeId, { status: "error", errorMsg: msg, outputText: "", referencePackage: undefined, agentInputSignature: undefined });
          push(`[${node.id}] error: ${msg}`, false);
        }
      }

      // ── Video generator (Kling 3.0) ─────────────────────────────────────────
      if (node.type === "videoGeneratorNode") {
        const upstream = resolveInputs(nodeId, useWorkflowStore.getState().nodes as Node<NodeData>[], edges);
        const prompt = upstream.prompt ?? "";
        const duration = node.data.duration ?? 5;
        const aspectRatio = node.data.aspectRatio ?? "16:9";
        const klingMode = node.data.klingMode ?? "pro";
        const sound = node.data.sound ?? false;
        const payload = {
          prompt,
          startFrameUrl: upstream.startFrameUrl,
          endFrameUrl: upstream.endFrameUrl,
          resources: upstream.resources,
          sound, duration, aspectRatio,
          mode: klingMode,
        };

        if (!prompt.trim()) {
          const promptNodeId = edges.find(
            (e) => e.target === nodeId && e.targetHandle === "prompt"
          )?.source;
          if (promptNodeId) updateNodeData(promptNodeId, { hasError: true });
          push(`[${node.id}] skipped — prompt is empty`, false);
          continue;
        }

        if (debugMode) {
          console.log(`[DEBUG] videoNode=${node.id}`, payload);
          push(`[DEBUG] ${node.id} — logged to console`);
          continue;
        }

        push(`[${node.id}] Kling 3.0 · ${klingMode} · ${duration}s…`);
        updateNodeData(nodeId, { status: "running", videoUrl: undefined });

        try {
          const res = await fetch("/api/generate-video", {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error);
          updateNodeData(nodeId, { status: "done", videoUrl: data.videoUrl });
          push(`[${node.id}] done`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          updateNodeData(nodeId, { status: "error", errorMsg: msg });
          push(`[${node.id}] error: ${msg}`, false);
        }
      }
    }

    push("Complete");
    setIsRunning(false);
  }, [nodes, edges, updateNodeData, setIsRunning, debugMode, push, kieKeySet, addToast]);

  // ── Place a node at the viewport center (used by the empty-state picker) ────
  const addNodeAtCenter = useCallback((type: string) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const { x: panX, y: panY, zoom } = viewportRef.current;
    const cx = (rect.width / 2 - panX) / zoom;
    const cy = (rect.height / 2 - panY) / zoom;
    const currentState = useWorkflowStore.getState();
    const size = getDefaultNodeSize(type, currentState.lastNodeSize);

    const currentNodes = currentState.nodes;
    const seededData: Partial<NodeData> = type === "styleProfileNode" ? { profileJson: defaultStyleProfileJson() } : {};
    addNode({
      id: `${type}-${uid()}`,
      type,
      position: { x: cx - size.w / 2, y: cy - size.h / 2 },
      style: type === "imageInputNode" || type === "videoInputNode"
        ? { width: size.w }
        : { width: size.w, height: size.h },
      data: { label: nodeLabel(type, currentNodes), status: "idle", ...getLastNodeSettings(type, currentNodes), ...seededData },
    });
  }, [addNode, insertEdge]);

  const clear = useCallback(() => {
    const { activeSpaceId, spaces } = useWorkflowStore.getState();
    useWorkflowStore.setState({
      nodes: [],
      edges: [],
      spaces: spaces.map((sp) =>
        sp.id === activeSpaceId ? { ...sp, nodes: [], edges: [] } : sp
      ),
    });
    setLog([]);
  }, []);

  const handleNodeDragStop = useCallback(() => {
    setSnapGuides([]);
    snapTargetRef.current = null;
  }, []);

  // When a member node inside a selected group is clicked or dragged,
  // break the group selection so only that member moves.
  const breakGroupSelection = useCallback((node: Node) => {
    if (node.type === "groupNode") return;
    const state = useWorkflowStore.getState();
    const selectedGroups = state.nodes.filter((n) => n.type === "groupNode" && n.selected);
    const isMember = selectedGroups.some((g) =>
      (g.data?.memberIds as string[] | undefined)?.includes(node.id)
    );
    if (!isMember) return;
    const newNodes = state.nodes.map((n) =>
      n.id === node.id ? n : { ...n, selected: false }
    );
    useWorkflowStore.setState((s) => ({
      nodes: newNodes,
      spaces: s.spaces.map((sp) =>
        sp.id === s.activeSpaceId ? { ...sp, nodes: newNodes } : sp
      ),
    }));
  }, []);

  const handleNodeClick = useCallback((_e: React.MouseEvent, node: Node) => {
    breakGroupSelection(node);
    const currentNodes = nodesRef.current;
    const currentEdges = edgesRef.current;

    // Group nodes and nodes already in a group don't show a preview
    if (node.type === "groupNode") {
      setPotentialGroupIds(null);
      return;
    }
    const isInGroup = currentNodes.some(
      (n) => n.type === "groupNode" && (n.data?.memberIds as string[] | undefined)?.includes(node.id)
    );
    if (isInGroup) {
      setPotentialGroupIds(null);
      return;
    }

    // Bidirectional BFS — collect all connected non-group nodes
    const visited = new Set<string>([node.id]);
    const queue = [node.id];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const edge of currentEdges) {
        const next =
          edge.source === cur ? edge.target :
          edge.target === cur ? edge.source : null;
        if (!next || visited.has(next)) continue;
        const nextNode = currentNodes.find((n) => n.id === next);
        if (!nextNode || nextNode.type === "groupNode") continue;
        visited.add(next);
        queue.push(next);
      }
    }

    // Only show when there are actual connections
    setPotentialGroupIds(visited.size > 1 ? visited : null);
  }, [breakGroupSelection]);

  const handleNodeDragStart: OnNodeDrag = useCallback((_e, node) => {
    pushUndoSnapshot();
    breakGroupSelection(node);
    setPotentialGroupIds(null);
  }, [breakGroupSelection, pushUndoSnapshot]);

  const handlePaneClick = useCallback(() => {
    setPotentialGroupIds(null);
  }, []);

  const canRun = !isRunning && nodes.some(
    (n) => n.type === "generateNode" || n.type === "videoGeneratorNode" || n.type === "assistantNode" || n.type === "visionNode" || n.type === "listingSetNode"
  );

  const computedNodes = useMemo(() => {
    // During rubber-band: return nodes as-is so only actually-changed nodes (selected state)
    // get new references. Wrapping every node in a new object causes ReactFlow to re-render
    // ALL nodes on every mousemove frame, which is the source of the blinking.
    // CSS class .is-rubber-band-selecting suppresses handle/card animations.
    if (isRubberBandSelecting && dyingNodeIds.size === 0) return nodes;

    const selIds = selectedIdsRef.current;
    const anySelected = selIds.size > 0;
    const lockedMemberIds = new Set<string>();
    nodes.filter((n) => n.type === "groupNode" && n.data?.locked).forEach((g) => {
      (g.data?.memberIds as string[] | undefined)?.forEach((mid) => lockedMemberIds.add(mid));
    });
    const hasPotentialGroup = potentialGroupIds !== null && potentialGroupIds.size > 0;
    return nodes.map((n) => {
      const isInGroup = hasPotentialGroup && potentialGroupIds!.has(n.id);
      const isHighlighted = selIds.has(n.id) || ancestorIds.has(n.id) || isInGroup;
      const isDimmed = !isRubberBandSelecting && (anySelected || hasPotentialGroup) && !isHighlighted && !isConnecting;
      const ancestorClass = ancestorIds.has(n.id) ? "node-ancestor" : null;
      const groupPreviewClass = (isInGroup && !selIds.has(n.id) && !ancestorIds.has(n.id)) ? "node-group-preview" : null;
      const isLockedMember = lockedMemberIds.has(n.id);
      const isLockedGroup = n.type === "groupNode" && !!n.data?.locked;
      const isDying = dyingNodeIds.has(n.id);
      const dyingClass = isDying ? "node-dying" : null;
      const draggable = (isLockedMember || isLockedGroup) ? false : undefined;
      const className = [n.className, ancestorClass, groupPreviewClass, dyingClass].filter(Boolean).join(" ") || undefined;
      const opacity = isDying ? undefined : (isDimmed ? 0.25 : undefined);
      const transition = isDying || isRubberBandSelecting ? undefined : ((anySelected || hasPotentialGroup) ? "opacity 150ms" : undefined);
      if (draggable === undefined && className === n.className && opacity === undefined && transition === undefined) return n;
      return { ...n, draggable, className, style: { ...n.style, opacity, transition } };
    });
  }, [nodes, ancestorIds, potentialGroupIds, dyingNodeIds, isConnecting, isRubberBandSelecting]);

  const computedEdges = useMemo(() => {
    const selIds = selectedIdsRef.current;
    const anySelected = selIds.size > 0;
    const hasPotentialGroup = potentialGroupIds !== null && potentialGroupIds.size > 0;
    return edges.map((e) => {
      const isAncestorEdge = ancestorEdgeIds.has(e.id);
      const isGroupEdge = hasPotentialGroup && potentialGroupIds!.has(e.source) && potentialGroupIds!.has(e.target);
      const isDimmed = (anySelected || hasPotentialGroup) && !isAncestorEdge && !isGroupEdge;
      const className = isAncestorEdge ? [e.className, "edge-ancestor"].filter(Boolean).join(" ") : e.className;
      const dying = dyingEdgeIds.has(e.id) || e.data?.dying === true;
      if (className === e.className && dying === (e.data?.dying === true) && isDimmed === (e.data?.dimmed === true)) return e;
      return { ...e, className, data: { ...e.data, dying, dimmed: isDimmed } };
    });
  }, [edges, ancestorEdgeIds, potentialGroupIds, dyingEdgeIds]);

  return (
    <div className="workflow-canvas-shell relative flex-1 flex flex-col min-w-0 h-full" style={{ background: "#0B0E14" }}>
      <div
        ref={wrapperRef}
        className={`relative flex-1 flex flex-col min-h-0 min-w-0${activeTool === "hand" ? " canvas-hand-mode" : ""}`}
        style={{ background: "transparent" }}
        onPointerMoveCapture={(event) => {
          mousePosRef.current = { x: event.clientX, y: event.clientY };
        }}
      >
        <ReactFlow
          nodes={computedNodes}
          edges={computedEdges}
          onNodesChange={onNodesChange}
          onEdgesChange={handleEdgesChange}
          onEdgeClick={handleEdgeClick}
          onSelectionChange={onSelectionChange}
          onNodeClick={handleNodeClick}
          onPaneClick={handlePaneClick}
          onNodeDragStart={handleNodeDragStart}
          onNodeDragStop={handleNodeDragStop}
          onConnect={handleConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          isValidConnection={isValidConnection}
          onSelectionStart={() => { isRubberBandSelectingRef.current = true; setIsRubberBandSelecting(true); }}
          onSelectionEnd={() => {
            isRubberBandSelectingRef.current = false;
            setIsRubberBandSelecting(false);
            runAncestorBFS();
          }}
          onMove={(_, vp) => { viewportRef.current = vp; saveViewport(vp); }}
          onDrop={onDrop}
          onDragOver={onDragOver}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          minZoom={0.05}
          colorMode="dark"
          className={`flex-1${isRubberBandSelecting ? " is-rubber-band-selecting" : ""}`}
          style={{ background: "transparent" }}
          // Hand mode: left-click pans; Select mode: right-click pans + left-click selects
          panOnDrag={activeTool === "hand" ? [0] : [2]}
          selectionOnDrag={activeTool !== "hand"}
          nodesDraggable={activeTool !== "hand"}
          deleteKeyCode={["Delete", "Backspace"]}
          multiSelectionKeyCode="Shift"
          panOnScroll
          defaultEdgeOptions={{ animated: false }}
          connectionLineStyle={{
            stroke: "#555555",
            strokeWidth: 2,
            strokeDasharray: "6 3",
            strokeLinecap: "round",
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={28} size={1.5} color="#888888" />
          <ViewportSyncer />
          <GroupPreviewOverlay groupIds={potentialGroupIds} />
          <SelectionToolbar />

          {dropState && (
            <NodePickerMenu
              dropState={dropState}
              onClose={() => setDropState(null)}
            />
          )}

          {/* ── Add-node menu (+ button) — needs to be inside ReactFlow for useReactFlow() ── */}
          {addMenuAnchor && (
            <AddNodeMenu
              anchorRect={addMenuAnchor}
              onClose={() => setAddMenuAnchor(null)}
            />
          )}

          <Controls
            showInteractive={false}
            className="workflow-controls"
          />

        </ReactFlow>

        {/* ── Left-middle toolbar ───────────────────────────────────────────── */}
        <CanvasToolbar
          activeTool={activeTool}
          onToolChange={(tool) => setActiveTool(tool as "select" | "hand")}
          onAddNode={(rect) => setAddMenuAnchor(rect)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={canUndo}
          canRedo={canRedo}
          onOpenSettings={() => setSettingsOpen(true)}
          onShare={() => setShareModalOpen(true)}
          onExport={handleExport}
          exporting={exporting}
          isPublic={activeSpace?.isPublic ?? false}
        />

        {shareModalOpen && (
          <ShareModal
            spaceId={activeSpaceId}
            open={shareModalOpen}
            onClose={() => setShareModalOpen(false)}
          />
        )}


        {/* ── Alignment guide lines ────────────────────────────────────────────── */}
        {snapGuides.length > 0 && (
          <svg
            className="absolute inset-0 pointer-events-none z-20"
            style={{ width: "100%", height: "100%" }}
          >
            {snapGuides.map((guide, i) => {
              const { x: panX, y: panY, zoom } = viewportRef.current;
              if (guide.type === "h") {
                const sy = guide.canvasPos * zoom + panY;
                return (
                  <line key={i} x1={-100000} y1={sy} x2={100000} y2={sy}
                    stroke="#555" strokeWidth={1} opacity={0.8} />
                );
              }
              const sx = guide.canvasPos * zoom + panX;
              return (
                <line key={i} x1={sx} y1={-100000} x2={sx} y2={100000}
                  stroke="#555" strokeWidth={1} opacity={0.8} />
              );
            })}
          </svg>
        )}

        {/* ── Empty canvas actions ────────────────────────────────────────── */}
        {nodes.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-10">
            <div className="flex flex-col items-center gap-5">
              <p className="pointer-events-none" style={{ color: "var(--muted)", fontSize: 13, margin: 0 }}>Add your first node</p>
              <div className="empty-canvas-actions flex items-stretch gap-4 pointer-events-auto">
                {[
                  { type: "promptNode", label: "Text", desc: "Write or connect a prompt", accent: "#4ee5b7", icon: <MessageSquare size={20} strokeWidth={1.6} /> },
                  { type: "generateNode", label: "Image Generator", desc: "Generate an image", accent: "#ff955a", icon: <Sparkles size={20} strokeWidth={1.6} /> },
                  { type: "videoGeneratorNode", label: "Video Generator", desc: "Generate a video", accent: "#a78bfa", icon: <Clapperboard size={20} strokeWidth={1.6} /> },
                ].map(({ type, label, desc, icon, accent }) => (
                  <button key={type} onClick={() => addNodeAtCenter(type)} className="empty-canvas-action">
                    <span className="empty-canvas-action-icon" style={{ color: accent, background: `${accent}18` }}>{icon}</span>
                    <span className="empty-canvas-action-copy"><strong>{label}</strong><small>{desc}</small></span>
                  </button>
                ))}
              </div>
              <p style={{ color: "var(--muted)", fontSize: 11, margin: 0 }}>or drag and drop media onto the canvas</p>
            </div>
          </div>
        )}

        {log.length > 0 && (
          <div className="h-24 bg-[#0B0E14] border-t border-[#1A2030] overflow-y-auto px-4 py-2 shrink-0">
            {log.map((l, i) => (
              <p key={i} className={`text-[11px] font-mono leading-5 ${l.ok ? "text-[#A0A0A0]" : "text-red-500"}`}>
                {l.text}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
