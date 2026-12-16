import assert from "node:assert/strict";
import { NOTE_COLORS, noteColor } from "../lib/noteColors";

assert.ok(NOTE_COLORS.length >= 4, "offers several colours");
assert.equal(new Set(NOTE_COLORS.map((c) => c.id)).size, NOTE_COLORS.length, "colour ids are unique");
for (const color of NOTE_COLORS) {
  assert.match(color.fill, /^#[0-9a-f]{6}$/i, `${color.id} fill is a solid hex colour`);
  assert.match(color.accent, /^#[0-9a-f]{6}$/i, `${color.id} accent is a solid hex colour`);
  assert.match(color.text, /^#[0-9a-f]{6}$/i, `${color.id} text is a solid hex colour`);
}

// Text must stay readable on the panel: simple relative-luminance contrast check.
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
for (const color of NOTE_COLORS) {
  assert.ok(contrast(color.text, color.fill) >= 7, `${color.id} text has AAA contrast on its fill`);
}

assert.equal(noteColor("teal").id, "teal");
assert.equal(noteColor(undefined).id, NOTE_COLORS[0].id, "missing id falls back to the first colour");
assert.equal(noteColor("not-a-colour").id, NOTE_COLORS[0].id, "unknown id falls back to the first colour");

console.log("note colour tests passed");
