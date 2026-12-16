// Colour choices for the Note node. A note is an opaque panel behind a cluster
// of nodes, so each preset pairs a solid fill with a readable text colour.
export interface NoteColor {
  id: string;
  label: string;
  /** Solid panel background. */
  fill: string;
  /** Border, header tint and swatch. */
  accent: string;
  /** Title and body text. */
  text: string;
}

export const NOTE_COLORS: readonly NoteColor[] = [
  { id: "slate",  label: "Slate",  fill: "#1b2230", accent: "#94a3b8", text: "#e2e8f0" },
  { id: "teal",   label: "Teal",   fill: "#0f2a2a", accent: "#2dd4bf", text: "#ccfbf1" },
  { id: "amber",  label: "Amber",  fill: "#2b2208", accent: "#fbbf24", text: "#fef3c7" },
  { id: "rose",   label: "Rose",   fill: "#2c1219", accent: "#fb7185", text: "#ffe4e6" },
  { id: "violet", label: "Violet", fill: "#1f1738", accent: "#a78bfa", text: "#ede9fe" },
  { id: "sky",    label: "Sky",    fill: "#0e2236", accent: "#38bdf8", text: "#e0f2fe" },
];

/** The preset for a stored id; unknown or missing ids fall back to the first. */
export function noteColor(id: string | undefined): NoteColor {
  return NOTE_COLORS.find((color) => color.id === id) ?? NOTE_COLORS[0];
}
