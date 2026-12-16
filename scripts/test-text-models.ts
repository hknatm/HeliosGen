import { MODEL_GROUPS, findTextModel } from "../lib/models";
import { parseDisabledModels, pickableModels, withModelEnabled } from "../lib/enabledModels";
import { chatChunk, responsesToChatStream, toResponsesRequest } from "../lib/responsesApi";

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log("PASS:", message);
  else { console.error("FAIL:", message); failures++; }
}

// ── Text model list ──────────────────────────────────────────────────────────
const all = MODEL_GROUPS.flatMap((group) => group.models);
assert(new Set(all.map((m) => m.id)).size === all.length, "text model ids are unique");
assert(all.every((m) => m.api === undefined || m.api === "claude" || !!m.endpoint), "chat/responses models declare an endpoint");
assert(all.every((m) => !m.endpoint || m.endpoint.startsWith("https://api.kie.ai/")), "endpoints point at Kie.ai");
assert(findTextModel("gpt-6-sol")?.api === "responses", "GPT 6 Sol uses the Responses API");
assert(findTextModel("claude-sonnet-4-6")?.api === undefined, "Claude models use the default messages API");
assert(findTextModel("custom:abc") === undefined, "unknown and custom ids have no entry");

// ── Enabled/disabled models ──────────────────────────────────────────────────
assert(parseDisabledModels(null).length === 0, "no stored value means nothing is disabled");
assert(parseDisabledModels("not json").length === 0, "malformed storage is ignored");
assert(parseDisabledModels('{"a":1}').length === 0, "a non-array value is ignored");
assert(parseDisabledModels('["a","a",3,"b"]').join() === "a,b", "duplicates and non-strings are dropped");
assert(withModelEnabled(["a"], "b", false).join() === "a,b", "disabling adds the id");
assert(withModelEnabled(["a", "b"], "a", true).join() === "b", "enabling removes the id");
assert(withModelEnabled(["a"], "a", false).join() === "a", "disabling twice does not duplicate");
const models = [{ id: "x" }, { id: "y" }, { id: "z" }];
assert(pickableModels(models, new Set(["y"])).map((m) => m.id).join() === "x,z", "pickers hide disabled models");
assert(pickableModels(models, new Set(["y"]), "y").map((m) => m.id).join() === "x,y,z", "the selected model stays visible even when disabled");
assert(pickableModels(models, new Set()).length === 3, "everything is shown by default");

// ── Responses request ────────────────────────────────────────────────────────
const request = toResponsesRequest("gpt-6-sol", [
  { role: "system", content: "Be brief." },
  { role: "user", content: [{ type: "text", text: "Look" }, { type: "image_url", image_url: { url: "https://x.test/a.png" } }] },
  { role: "assistant", content: "Ok" },
  { role: "user", content: "Again" },
]);
assert(request.instructions === "Be brief." && request.stream === true, "system messages become instructions");
assert(request.input.length === 3, "system messages are not repeated in the input");
assert(request.input[0].content[1].type === "input_image", "images become input_image parts");
assert(request.input[1].content[0].type === "output_text", "assistant turns use output_text");
assert(request.input[2].content[0].type === "input_text", "user turns use input_text");
assert(!("instructions" in toResponsesRequest("m", [{ role: "user", content: "hi" }])), "no instructions when there is no system message");

// ── Responses stream → chat-completions stream ───────────────────────────────
async function convert(chunks: string[]): Promise<{ text: string; error?: string }> {
  const encoder = new TextEncoder();
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  const reader = source.pipeThrough(responsesToChatStream()).getReader();
  const decoder = new TextDecoder();
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      out += decoder.decode(value);
    }
  } catch (error) {
    return { text: out, error: error instanceof Error ? error.message : String(error) };
  }
  return { text: out };
}

function textOf(sse: string): string {
  return sse.split("\n\n").filter((b) => b.startsWith("data: {")).map((b) => JSON.parse(b.slice(6)).choices[0].delta.content).join("");
}

async function main() {
  const delta = (t: string) => `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: t })}\n\n`;
  const done = `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: {} })}\n\n`;

  const basic = await convert([delta("Hel"), delta("lo"), done]);
  assert(textOf(basic.text) === "Hello" && basic.text.endsWith("data: [DONE]\n\n"), "text deltas are re-emitted as chat chunks and end with [DONE]");

  const joined = delta("a") + delta("b") + done;
  const split = await convert([joined.slice(0, 17), joined.slice(17, 90), joined.slice(90)]);
  assert(textOf(split.text) === "ab", "events split across network chunks are reassembled");

  const crlf = await convert([(delta("x") + done).replace(/\n/g, "\r\n")]);
  assert(textOf(crlf.text) === "x", "CRLF line endings are handled");

  const ignored = await convert([`data: ${JSON.stringify({ type: "response.created" })}\n\n`, `data: ${JSON.stringify({ type: "response.reasoning.delta", delta: "hidden" })}\n\n`, delta("ok"), done]);
  assert(textOf(ignored.text) === "ok", "non-text events are ignored");

  const failed = await convert([delta("a"), `data: ${JSON.stringify({ type: "response.failed", response: { error: { message: "quota exceeded" } } })}\n\n`]);
  assert(failed.error === "quota exceeded", "a failed response surfaces the provider's message");

  const noEnd = await convert([delta("tail")]);
  assert(textOf(noEnd.text) === "tail" && noEnd.text.endsWith("data: [DONE]\n\n"), "a stream that ends without response.completed still terminates cleanly");

  assert(JSON.parse(chatChunk("hi").slice(6)).choices[0].delta.content === "hi", "chatChunk matches the shape clients parse");

  if (failures) process.exit(1);
  console.log("\nAll text model tests passed.");
}

main();
