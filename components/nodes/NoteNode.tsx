"use client";
import { useCallback } from "react";
import { NodeProps, Node, NodeResizer } from "@xyflow/react";
import { useWorkflowStore, NodeData } from "@/lib/store";
import { useReadOnly } from "@/lib/readOnlyContext";
import { NOTE_COLORS, noteColor } from "@/lib/noteColors";

type NoteNodeType = Node<NodeData, "noteNode">;

/**
 * A solid labelled panel for marking and explaining a cluster of nodes. It has
 * no handles and takes no part in a run; it simply sits behind the nodes placed
 * over it (zIndex -1, set where the node is created).
 */
export default function NoteNode({ id, data, selected }: NodeProps<NoteNodeType>) {
  const readOnly = useReadOnly();
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const onNodesChange = useWorkflowStore((s) => s.onNodesChange);

  const color = noteColor(data.noteColor as string | undefined);
  const editable = !!selected && !readOnly;

  const handleDelete = useCallback(() => {
    onNodesChange([{ type: "remove", id }]);
  }, [id, onNodesChange]);

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden rounded-xl shadow-lg"
      style={{ background: color.fill, border: `1px solid ${color.accent}66` }}
    >
      <NodeResizer
        isVisible={editable}
        minWidth={180}
        minHeight={110}
        color={color.accent}
        handleStyle={{ width: 8, height: 8, borderRadius: 2 }}
      />

      {/* Header doubles as the drag handle */}
      <div
        className="flex select-none items-center gap-2 px-3 py-2"
        style={{ background: `${color.accent}22`, borderBottom: `1px solid ${color.accent}33` }}
      >
        <input
          className="nodrag min-w-0 flex-1 bg-transparent text-[12px] font-semibold tracking-wide focus:outline-none"
          style={{ color: color.text, pointerEvents: editable ? "auto" : "none" }}
          value={data.label ?? ""}
          placeholder="Title"
          maxLength={80}
          readOnly={readOnly}
          aria-label="Note title"
          onChange={(event) => updateNodeData(id, { label: event.target.value })}
        />
        {editable && (
          <div className="nodrag flex items-center gap-1" onMouseDown={(event) => event.stopPropagation()}>
            {NOTE_COLORS.map((option) => (
              <button
                key={option.id}
                type="button"
                title={option.label}
                aria-label={`${option.label} note`}
                aria-pressed={option.id === color.id}
                onClick={() => updateNodeData(id, { noteColor: option.id })}
                className="h-3.5 w-3.5 rounded-full"
                style={{
                  background: option.accent,
                  outline: option.id === color.id ? `2px solid ${color.text}` : "none",
                  outlineOffset: 1,
                }}
              />
            ))}
            <button
              type="button"
              title="Delete note"
              aria-label="Delete note"
              onClick={handleDelete}
              className="ml-1 flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-red-500/20"
              style={{ color: `${color.text}99` }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M9 6V4h6v2" />
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* Editable only while selected, so an unselected note can be dragged from anywhere on its body */}
      <textarea
        className="nodrag nowheel w-full flex-1 resize-none bg-transparent p-3 text-[13px] leading-relaxed focus:outline-none"
        style={{ color: color.text, pointerEvents: editable ? "auto" : "none" }}
        placeholder="Explain what this group of nodes does…"
        value={(data.noteText as string | undefined) ?? ""}
        readOnly={readOnly}
        aria-label="Note text"
        onChange={(event) => updateNodeData(id, { noteText: event.target.value })}
      />
    </div>
  );
}
