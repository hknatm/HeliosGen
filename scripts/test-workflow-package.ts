import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { crc32, makeZip } from "../lib/makeZip";
import { readZip, ZIP_LIMITS } from "../lib/readZip";
import {
  ASSET_PREFIX, assetContentType, assetExtension, buildManifest, collectAssetUrls, looksLikeAssetUrl,
  parseManifest, resetRuntimeState, rewriteStrings, safeFileName, WORKFLOW_FORMAT,
} from "../lib/workflowPackage";
import type { NodeData, Space } from "../lib/store";

let failures = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve().then(fn).then(
    () => console.log("PASS:", name),
    (error) => { console.error("FAIL:", name, "-", error instanceof Error ? error.message : error); failures++; },
  );
}

const node = (id: string, data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  ({ id, type: "promptNode", position: { x: 1, y: 2 }, data: { label: id, ...data }, ...extra });

const space = (nodes: unknown[], edges: unknown[] = []): Space => ({
  id: "s1", name: "My flow / v2", nodes: nodes as Space["nodes"], edges: edges as Space["edges"],
  nodeCounters: { promptNode: 2 }, createdAt: 1, viewport: { x: 5, y: 6, zoom: 0.5 },
});

async function main() {
  // ── asset URL detection ────────────────────────────────────────────────────
  await check("media URLs are recognised, plain text is not", () => {
    for (const url of ["/generated/images/a.png", "https://x.test/a.png", "data:image/png;base64,AA", "data:video/mp4;base64,AA", "data:audio/mpeg;base64,AA"]) assert.equal(looksLikeAssetUrl(url), true, url);
    for (const text of ["hello", "", "assets/a.png", "data:text/plain;base64,AA", 5, null]) assert.equal(looksLikeAssetUrl(text), false, String(text));
  });
  await check("collect finds URLs in nested data once", () => {
    const urls = collectAssetUrls({ a: "/generated/a.png", b: [{ c: "https://x.test/a.png" }, "/generated/a.png"], d: "no" });
    assert.deepEqual([...urls].sort(), ["/generated/a.png", "https://x.test/a.png"]);
  });
  await check("rewrite replaces matching strings without touching others or mutating input", () => {
    const input = { a: "/generated/a.png", list: ["/generated/a.png", "keep"], n: 3 };
    const out = rewriteStrings(input, new Map([["/generated/a.png", "assets/h.png"]])) as typeof input;
    assert.deepEqual(out, { a: "assets/h.png", list: ["assets/h.png", "keep"], n: 3 });
    assert.equal(input.a, "/generated/a.png");
  });

  // ── file names and types ───────────────────────────────────────────────────
  await check("extensions come from content type, then URL", () => {
    assert.equal(assetExtension("x", "image/jpeg"), "jpg");
    assert.equal(assetExtension("x", "audio/mpeg"), "mp3");
    assert.equal(assetExtension("x", "audio/x-m4a"), "m4a");
    assert.equal(assetExtension("https://x.test/p/clip.MP4?token=1", ""), "mp4");
    assert.equal(assetExtension("https://x.test/p/photo.jpeg", ""), "jpg");
    assert.equal(assetExtension("https://x.test/p/blob", ""), "bin");
  });
  await check("only known media types are accepted on import", () => {
    assert.equal(assetContentType("assets/a.png"), "image/png");
    assert.equal(assetContentType("assets/a.mp3"), "audio/mpeg");
    assert.equal(assetContentType("assets/a.exe"), null);
    assert.equal(assetContentType("assets/a.bin"), null);
  });
  await check("file names are made safe", () => {
    assert.equal(safeFileName("My flow / v2"), "My_flow_v2");
    assert.equal(safeFileName("../../etc"), "etc");
    assert.equal(safeFileName(""), "workflow");
  });

  // ── manifest roundtrip ─────────────────────────────────────────────────────
  await check("export manifest parses back to the same workflow with media paths", () => {
    const s = space([node("a", { img: "/generated/images/a.png" }), node("b")], [{ id: "e1", source: "a", target: "b" }]);
    const manifest = buildManifest(s, new Map([["/generated/images/a.png", "assets/h.png"]]), new Date(0));
    assert.equal(manifest.format, WORKFLOW_FORMAT);
    const parsed = parseManifest(JSON.stringify(manifest));
    assert.equal(parsed.name, "My flow / v2");
    assert.equal(parsed.nodes.length, 2);
    assert.equal((parsed.nodes[0].data as Record<string, unknown>).img, "assets/h.png");
    assert.equal(parsed.edges.length, 1);
    assert.deepEqual(parsed.viewport, { x: 5, y: 6, zoom: 0.5 });
    assert.equal(parsed.nodeCounters.promptNode, 2);
  });

  // ── validation of untrusted input ──────────────────────────────────────────
  const wrap = (workflow: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ format: WORKFLOW_FORMAT, version: 1, workflow, ...extra });
  await check("rejects invalid JSON, wrong format, newer versions and empty workflows", () => {
    assert.throws(() => parseManifest("{nope"), /not valid JSON/);
    assert.throws(() => parseManifest(JSON.stringify({ format: "other" })), /not a HeliosGen/);
    assert.throws(() => parseManifest(JSON.stringify([])), /not a HeliosGen/);
    assert.throws(() => parseManifest(wrap({ nodes: [node("a")] }, { version: 99 })), /newer version/);
    assert.throws(() => parseManifest(wrap({ nodes: [] })), /no nodes/);
  });
  await check("rejects damaged nodes and duplicate ids", () => {
    assert.throws(() => parseManifest(wrap({ nodes: [{ id: "a" }] })), /damaged node/);
    assert.throws(() => parseManifest(wrap({ nodes: [node("a", {}, { position: { x: "1", y: 2 } })] })), /damaged node/);
    assert.throws(() => parseManifest(wrap({ nodes: [node("a"), node("a")] })), /two nodes/);
  });
  await check("limits node and edge counts", () => {
    const many = Array.from({ length: 1001 }, (_, i) => node(`n${i}`));
    assert.throws(() => parseManifest(wrap({ nodes: many })), /too many nodes/);
    const edges = Array.from({ length: 5001 }, (_, i) => ({ id: `e${i}`, source: "a", target: "a" }));
    assert.throws(() => parseManifest(wrap({ nodes: [node("a")], edges })), /too many connections/);
  });
  await check("drops edges to missing nodes and bad counters/viewports", () => {
    const parsed = parseManifest(wrap({
      nodes: [node("a"), node("b")],
      edges: [{ id: "ok", source: "a", target: "b" }, { id: "bad", source: "a", target: "ghost" }, { source: "a", target: "b" }],
      nodeCounters: { promptNode: 2, junk: "x" },
      viewport: { x: 1, y: 2, zoom: 0 },
    }));
    assert.deepEqual(parsed.edges.map((e) => e.id), ["ok"]);
    assert.deepEqual(parsed.nodeCounters, { promptNode: 2 });
    assert.equal(parsed.viewport, undefined);
  });
  await check("name falls back from workflow to manifest to a default and is trimmed to length", () => {
    assert.equal(parseManifest(wrap({ nodes: [node("a")] }, { name: "From manifest" })).name, "From manifest");
    assert.equal(parseManifest(wrap({ nodes: [node("a")] })).name, "Imported workflow");
    assert.equal(parseManifest(wrap({ name: "x".repeat(500), nodes: [node("a")] })).name.length, 120);
  });
  await check("imported nodes are deselected and runtime state is reset", () => {
    const running = node("a", { status: "running", taskId: "t1", listingSlots: [{ id: 1, status: "running" }, { id: 2, status: "done", imageUrl: "x" }], generations: [{ status: "pending" }, { status: "done" }] }, { selected: true });
    const parsed = parseManifest(wrap({ nodes: [running] }));
    const data = parsed.nodes[0].data as unknown as Record<string, unknown> & { listingSlots: Array<{ status: string }>; generations: Array<{ status: string }> };
    assert.equal(parsed.nodes[0].selected, false);
    assert.equal(data.status, "idle");
    assert.equal("taskId" in data, false);
    assert.equal(data.listingSlots[0].status, "idle");
    assert.equal(data.listingSlots[1].status, "done");
    assert.equal(data.generations[0].status, "error");
    assert.equal(data.generations[1].status, "done");
  });
  await check("reset leaves finished nodes alone and does not mutate its input", () => {
    const data = { label: "x", status: "done", imageUrl: "/generated/a.png" } as NodeData;
    assert.deepEqual(resetRuntimeState(data), data);
    const busy = { label: "x", status: "running", taskId: "t" } as NodeData;
    resetRuntimeState(busy);
    assert.equal(busy.status, "running");
  });

  // ── zip roundtrip ──────────────────────────────────────────────────────────
  const buf = async (blob: Blob) => blob.arrayBuffer();
  await check("zip written by makeZip is read back byte for byte", async () => {
    const files = [
      { name: "workflow.json", data: new TextEncoder().encode('{"a":1}') },
      { name: "assets/one.png", data: Uint8Array.from({ length: 5000 }, (_, i) => i % 251) },
      { name: "assets/empty.txt", data: new Uint8Array(0) },
    ];
    const back = await readZip(await buf(makeZip(files)));
    assert.deepEqual(back.map((e) => e.name), files.map((f) => f.name));
    back.forEach((entry, i) => assert.deepEqual([...entry.data], [...files[i].data]));
  });
  await check("a deflate-compressed zip from another tool is read", async () => {
    const payload = new TextEncoder().encode("hello hello hello hello ".repeat(50));
    const compressed = deflateRawSync(payload);
    const name = new TextEncoder().encode("a.txt");
    const u16 = (n: number) => [n & 255, (n >> 8) & 255];
    const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    const crc = crc32(payload);
    const local = [0x50, 0x4b, 3, 4, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, ...u32(crc), ...u32(compressed.length), ...u32(payload.length), ...u16(name.length), 0, 0, ...name];
    const central = [0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, ...u32(crc), ...u32(compressed.length), ...u32(payload.length), ...u16(name.length), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u32(0), ...name];
    const localBytes = Uint8Array.from([...local, ...compressed]);
    const eocd = [0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(1), ...u16(1), ...u32(central.length), ...u32(localBytes.length), 0, 0];
    const zip = Uint8Array.from([...localBytes, ...central, ...eocd]);
    const [entry] = await readZip(zip.buffer);
    assert.equal(new TextDecoder().decode(entry.data), new TextDecoder().decode(payload));
  });
  await check("corrupt, truncated and non-zip input is rejected", async () => {
    await assert.rejects(readZip(new TextEncoder().encode("this is not a zip file at all, no way").buffer), /not a valid zip/);
    await assert.rejects(readZip(new ArrayBuffer(4)), /not a valid zip/);
    const good = new Uint8Array(await buf(makeZip([{ name: "a.bin", data: Uint8Array.from([1, 2, 3, 4]) }])));
    const tampered = good.slice();
    tampered[tampered.indexOf(1, 30)] = 99; // flip a payload byte
    await assert.rejects(readZip(tampered.buffer), /checksum/);
    await assert.rejects(readZip(good.slice(0, good.length - 30).buffer), /not a valid zip|corrupt|truncated/);
  });
  await check("zip limits are enforced before decompression", async () => {
    const tooMany = makeZip(Array.from({ length: ZIP_LIMITS.maxEntries + 1 }, (_, i) => ({ name: `f${i}`, data: new Uint8Array(1) })));
    await assert.rejects(readZip(await buf(tooMany)), /too many files/);
  });
  await check("an exported bundle round-trips: manifest + assets resolve after import mapping", async () => {
    const s = space([node("a", { img: "/generated/images/a.png" })]);
    const path = `${ASSET_PREFIX}abc.png`;
    const manifest = buildManifest(s, new Map([["/generated/images/a.png", path]]));
    const zip = makeZip([
      { name: "workflow.json", data: new TextEncoder().encode(JSON.stringify(manifest)) },
      { name: path, data: Uint8Array.from([137, 80, 78, 71]) },
    ]);
    const entries = await readZip(await buf(zip));
    const parsed = parseManifest(new TextDecoder().decode(entries.find((e) => e.name === "workflow.json")!.data));
    const restored = rewriteStrings(parsed.nodes[0].data, new Map([[path, "/generated/uploads/new.png"]])) as Record<string, unknown>;
    assert.equal(restored.img, "/generated/uploads/new.png");
    assert.deepEqual([...entries.find((e) => e.name === path)!.data], [137, 80, 78, 71]);
  });

  if (failures) process.exit(1);
  console.log("\nAll workflow package tests passed.");
}

main();
