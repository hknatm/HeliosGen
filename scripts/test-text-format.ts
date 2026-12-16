import assert from "node:assert/strict";
import { detectTextMode, splitTextBlocks } from "../lib/textFormat";

// JSON
assert.equal(detectTextMode('{"a": 1}'), "json");
assert.equal(detectTextMode('  [1, 2, 3]  '), "json");
assert.equal(detectTextMode('{"broken": '), "text", "unparseable JSON is not JSON");
assert.equal(detectTextMode('"just a string"'), "text", "a bare string stays text");
assert.equal(detectTextMode("42"), "text", "a bare number stays text");

// YAML
assert.equal(detectTextMode("subject: cat\nstyle: oil painting\nmood: calm"), "yaml");
assert.equal(detectTextMode("- one\n- two\n- three"), "yaml");
assert.equal(detectTextMode("---\nkey: value"), "yaml");

// Prose must not flip modes
assert.equal(detectTextMode(""), "text");
assert.equal(detectTextMode("   \n  "), "text");
assert.equal(detectTextMode("A cat sitting on a windowsill at golden hour"), "text");
assert.equal(detectTextMode("Note: check this one"), "text", "a single colon line is not YAML");
assert.equal(detectTextMode("A long sentence about a cat.\nAnother sentence follows here.\nStyle: soft"), "text", "mostly prose stays text");

// Blocks
assert.deepEqual(splitTextBlocks("one\n\ntwo\n\n\n  three  "), ["one", "two", "three"]);
assert.deepEqual(splitTextBlocks("single line\nstill one block"), ["single line\nstill one block"]);
assert.deepEqual(splitTextBlocks("\n\n  \n"), []);

console.log("text format tests passed");
