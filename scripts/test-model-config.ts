import { IMAGE_MODELS, VIDEO_MODELS } from "../lib/modelConfig";

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log("PASS:", message);
  else { console.error("FAIL:", message); failures++; }
}

for (const [id, apiStem] of [
  ["gpt-image-2-5-flare", "gpt-image-2-5-flare"],
  ["gpt-image-2-5-sunburst", "gpt-image-2-5-sunburst"],
] as const) {
  const model = IMAGE_MODELS.find((item) => item.id === id);
  assert(!!model, `${id} is registered`);
  assert(model?.apiId === `${apiStem}-image-to-image`, `${id} uses the upstream image-to-image API id`);
  assert(model?.textOnlyApiId === `${apiStem}-text-to-image`, `${id} uses the upstream text-to-image API id`);
  assert(model?.maxImages === 16, `${id} supports 16 reference images`);
  assert(model?.ratios.includes("21:9") === true && model.ratios.includes("8:9") === true, `${id} exposes the upstream extended ratios`);
  assert(model?.apiInput.qualityOptions?.join(",") === "1k,2k,4k", `${id} exposes 1K/2K/4K quality`);
}

// Invariants every image model must satisfy, so a bad new entry fails the suite.
const ids = new Set<string>();
for (const m of IMAGE_MODELS) {
  assert(!ids.has(m.id), `${m.id} has a unique id`);
  ids.add(m.id);
  assert(m.apiId.length > 0 && m.ratios.length > 0, `${m.id} has an apiId and ratios`);
  if (m.supportsImages) {
    assert(!!m.apiInput.imageInputKey && m.maxImages > 0, `${m.id} declares its image input field and limit`);
  }
  if (m.supportsQuality) {
    assert(!!m.apiInput.qualityKey || !!m.azureQualityOptions, `${m.id} declares its quality field`);
  }
  assert(m.apiInput.promptMaxLength > 0, `${m.id} has a prompt limit`);
}

for (const [id, text, edit] of [
  ["gpt-image-2-6-flare", "gpt-image-2-6/flare-text-to-image", "gpt-image-2-6/flare-image-to-image"],
  ["gpt-image-2-6-sunburst", "gpt-image-2-6/sunburst-text-to-image", "gpt-image-2-6/sunburst-image-to-image"],
  ["gpt-image-2-6-economy", "gpt-image-2-6/economy-text-to-image", "gpt-image-2-6/economy-image-to-image"],
  ["seedream-5-5", "seedream/5-5-text-to-image", "seedream/5-5-image-to-image"],
  ["grok-imagine-image-2-0", "grok-imagine-image-2-0/text-to-image", "grok-imagine-image-2-0/image-edit"],
] as const) {
  const m = IMAGE_MODELS.find((item) => item.id === id);
  assert(m?.textOnlyApiId === text && m?.apiId === edit, `${id} uses the documented text and edit API ids`);
}

// Video models: unique ids. Models with their own payload branch (Veo, Kling, Gemini Omni)
// map references themselves, so the generic field checks apply only to H3 below.
const videoIds = new Set<string>();
for (const m of VIDEO_MODELS) {
  assert(!videoIds.has(m.id), `video ${m.id} has a unique id`);
  videoIds.add(m.id);
}

const h3 = VIDEO_MODELS.find((m) => m.id === "minimax-h3");
assert(h3?.apiId === "minimax-h3/text-to-video" && h3?.imageApiId === "minimax-h3/image-to-video", "MiniMax H3 uses the documented text and image endpoints");
assert(h3?.apiInput.useMinimaxH3 === true, "MiniMax H3 opts into its payload branch");
assert(!!h3?.apiInput.firstFrameKey && !!h3?.apiInput.lastFrameKey, "MiniMax H3 declares first/last frame fields");
assert(h3?.apiInput.referenceImagesKey === "reference_image_urls" && h3?.maxResources === 9, "MiniMax H3 sends up to 9 reference images");
assert(h3?.apiInput.referenceVideosKey === "reference_video_urls" && h3?.maxReferenceVideos === 3, "MiniMax H3 sends up to 3 reference videos");
assert(h3?.apiInput.referenceAudiosKey === "reference_audio_urls" && h3?.maxReferenceAudios === 3, "MiniMax H3 sends up to 3 reference audios");
assert(h3?.durations.length === 12 && h3.apiInput.durationMin === 4 && h3.apiInput.durationMax === 15, "MiniMax H3 durations span 4-15s");
assert(h3?.defaultResolution === "2K" && h3.resolutions?.join() === "768P,2K", "MiniMax H3 offers 768P and 2K");

if (failures) process.exit(1);
console.log("\nAll model config tests passed.");
