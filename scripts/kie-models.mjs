#!/usr/bin/env node
// Kie.ai model checker. Reads the public docs index (https://docs.kie.ai/llms.txt),
// extracts each model's API id and input schema from its OpenAPI page, and diffs
// that against lib/modelConfig.ts so new models are easy to spot and add.
//
//   node scripts/kie-models.mjs                 image models: new vs configured
//   node scripts/kie-models.mjs --video         same for video models
//   node scripts/kie-models.mjs --text          text (chat) models
//   node scripts/kie-models.mjs --all           image, video and text
//   node scripts/kie-models.mjs show <apiId>    input schema for one model
//   node scripts/kie-models.mjs --json          machine-readable output
//   add --refresh to bypass the 1h response cache
//
// Read-only: it never edits the repo. Add models to lib/modelConfig.ts by hand
// (or from the `show` output), then run `pnpm test`.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = "https://docs.kie.ai";
const CONFIG = new URL("../lib/modelConfig.ts", import.meta.url);
const TEXT_MODELS = new URL("../lib/models.ts", import.meta.url);
const args = process.argv.slice(2);
const wantJson = args.includes("--json");
const showId = args[0] === "show" ? args[1] : null;
const kinds = args.includes("--all") ? ["Image", "Video", "Chat"] : args.includes("--video") ? ["Video"] : args.includes("--text") ? ["Chat"] : ["Image"];

const CACHE_DIR = join(tmpdir(), "kie-models-cache");
const CACHE_MS = 60 * 60 * 1000;
const fresh = args.includes("--refresh");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fetch with a 1h disk cache and backoff; the docs host rate-limits bursts (403/429). */
async function get(url) {
  mkdirSync(CACHE_DIR, { recursive: true });
  const file = join(CACHE_DIR, createHash("sha1").update(url).digest("hex"));
  if (!fresh && existsSync(file) && Date.now() - statSync(file).mtimeMs < CACHE_MS) return readFileSync(file, "utf8");
  let lastStatus = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    lastStatus = res.status;
    if (res.ok) { const text = await res.text(); writeFileSync(file, text); return text; }
    if (res.status !== 403 && res.status !== 429 && res.status < 500) break;
    await sleep(1500 * (attempt + 1) ** 2);
  }
  throw new Error(`${url} -> ${lastStatus}`);
}

/** Index entries for the given kind, English pages only. */
function parseIndex(text, kind) {
  const out = [];
  const re = new RegExp(`^- ${kind}\\s+Models > ([^\\[]*)\\[([^\\]]*)\\]\\((https://docs\\.kie\\.ai/[^)]*\\.md)\\)`, "gm");
  for (const m of text.matchAll(re)) {
    if (m[3].includes("/cn/")) continue;
    out.push({ family: m[1].trim(), title: m[2].trim(), url: m[3] });
  }
  return out;
}

/** True when line j sits inside an `enum:` list (not examples or x-apidog-enum). */
function inEnumBlock(lines, j) {
  for (let k = j - 1; k >= 0; k--) {
    const t = lines[k].trim();
    if (/^- /.test(t)) continue;
    return t === "enum:";
  }
  return false;
}

/** Pull `model` enum values and the `input` property block out of an OpenAPI page. */
function parseSpec(md) {
  const lines = md.split("\n");
  const indent = (l) => l.length - l.trimStart().length;
  const models = [];
  const input = [];
  let postsTo = (md.match(/^\s{2}(\/[A-Za-z0-9/_.{}-]+):\s*$/m) || [])[1] || "";

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t === "model:" && !models.length) {
      const base = indent(lines[i]);
      let inEnum = false;
      for (let j = i + 1; j < lines.length && (indent(lines[j]) > base || !lines[j].trim()); j++) {
        const lt = lines[j].trim();
        if (lt === "enum:") { inEnum = true; continue; }
        const em = lt.match(/^- ['"]?([^'"\s]+)['"]?$/);
        if (inEnum && em) models.push(em[1]);
        else if (inEnum && lt) inEnum = false;
      }
    }
    if (t === "input:" && !input.length) {
      const base = indent(lines[i]);
      let propsAt = -1;
      for (let j = i + 1; j < lines.length && (indent(lines[j]) > base || !lines[j].trim()); j++) {
        if (lines[j].trim() === "properties:" && indent(lines[j]) === base + 2) { propsAt = j; break; }
      }
      if (propsAt < 0) continue;
      const pBase = indent(lines[propsAt]);
      let cur = null;
      for (let j = propsAt + 1; j < lines.length; j++) {
        const l = lines[j];
        if (l.trim() && indent(l) <= pBase) break;
        const ind = indent(l);
        const tt = l.trim();
        if (ind === pBase + 2 && /^[A-Za-z0-9_]+:$/.test(tt)) {
          cur = { name: tt.slice(0, -1), type: "", enum: [], default: "", max: "" };
          input.push(cur);
        } else if (cur) {
          let mm;
          if ((mm = tt.match(/^type: (\w+)/)) && !cur.type) cur.type = mm[1];
          else if ((mm = tt.match(/^default: (.+)$/)) && ind === pBase + 4) cur.default = mm[1];
          else if ((mm = tt.match(/^maxItems: (\d+)/))) cur.max = `max ${mm[1]} items`;
          else if ((mm = tt.match(/^maxLength: (\d+)/))) cur.max = `max ${mm[1]} chars`;
          else if ((mm = tt.match(/^- [\'"]?([\w.:/\-]+)[\'"]?$/)) && inEnumBlock(lines, j)) cur.enum.push(mm[1]);
        }
      }
    }
  }
  if (!models.length) {
    // Chat pages often name the model in prose or in the endpoint path instead of an enum.
    const prose = md.match(/model name\.? Allowed values: `([^`]+)`/i);
    if (prose) models.push(prose[1]);
    const path = md.match(/^\s{2}\/([a-z0-9.\-]+)\/v1\/chat\/completions:/m);
    if (!models.length && path) models.push(path[1]);
  }
  return { models, input, postsTo };
}

/** apiIds we already configure, read from modelConfig.ts (text scan, no TS needed). */
function configured() {
  const src = readFileSync(CONFIG, "utf8");
  const split = src.indexOf("export const VIDEO_MODELS");
  const grab = (s) => new Set([...s.matchAll(/(?:apiId|textOnlyApiId|imageToVideoApiId|\w*ApiId):\s*"([^"]+)"/g)].map((m) => m[1]));
  const imageEnd = src.indexOf("// ── Video models");
  const text = new Set([...readFileSync(TEXT_MODELS, "utf8").matchAll(/id:\s*"([^"]+)"/g)].map((m) => m[1]));
  return { Image: grab(src.slice(0, imageEnd > 0 ? imageEnd : split)), Video: grab(src.slice(imageEnd > 0 ? imageEnd : 0)), Chat: text };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; try { out[i] = await fn(items[i]); } catch (e) { out[i] = { error: String(e.message || e) }; } }
  }));
  return out;
}

async function main() {
  const index = await get(`${BASE}/llms.txt`);

  if (showId) {
    const all = ["Image", "Video", "Chat"].flatMap((k) => parseIndex(index, k));
    const hits = [];
    await pool(all, 3, async (e) => {
      const s = parseSpec(await get(e.url));
      if (s.models.includes(showId)) hits.push({ ...e, ...s });
    });
    if (!hits.length) { console.error(`No docs page found for model "${showId}".`); process.exit(1); }
    for (const h of hits) {
      console.log(`${h.title}  (${h.url})\n  POST ${h.postsTo}\n  model: ${h.models.join(", ")}`);
      for (const p of h.input) console.log(`  - ${p.name}: ${p.type}${p.enum.length ? ` [${p.enum.join(" | ")}]` : ""}${p.default ? ` default ${p.default}` : ""}${p.max ? ` (${p.max})` : ""}`);
    }
    return;
  }

  const have = configured();
  const report = {};
  for (const kind of kinds) {
    const entries = parseIndex(index, kind);
    const specs = await pool(entries, 3, async (e) => ({ ...e, ...parseSpec(await get(e.url)) }));
    const seen = new Set();
    const fresh = [];
    const known = [];
    for (const s of specs) {
      if (s.error || !s.models.length) continue;
      for (const m of s.models) {
        seen.add(m);
        (have[kind].has(m) ? known : fresh).push({ apiId: m, title: s.title, family: s.family, url: s.url });
      }
    }
    // Configured ids that no docs page lists any more: possibly renamed or retired.
    const missing = [...have[kind]].filter((id) => !seen.has(id));
    report[kind] = { fresh, known: known.length, missing, pages: entries.length };
  }

  if (wantJson) { console.log(JSON.stringify(report, null, 2)); return; }
  for (const kind of kinds) {
    const r = report[kind];
    console.log(`\n${kind} models: ${r.pages} docs pages, ${r.known} configured, ${r.fresh.length} not configured`);
    let family = "";
    for (const f of r.fresh.sort((a, b) => a.family.localeCompare(b.family) || a.apiId.localeCompare(b.apiId))) {
      if (f.family !== family) { family = f.family; console.log(`\n  ${family}`); }
      console.log(`    ${f.apiId.padEnd(52)} ${f.title}`);
    }
    if (r.missing.length) console.log(`\n  Configured but not in docs (renamed or retired?): ${r.missing.join(", ")}`);
  }
  console.log("\nInspect one: node scripts/kie-models.mjs show <apiId>");
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
