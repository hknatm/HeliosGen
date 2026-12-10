import { IMAGE_MODELS } from "../lib/modelConfig";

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

if (failures) process.exit(1);
console.log("\nAll model config tests passed.");
