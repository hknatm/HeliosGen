// Adapter for Kie.ai text models that speak the OpenAI Responses format
// (GPT 6, Grok, DeepSeek, Kimi). The app's clients all read chat-completions
// chunks, so the request is converted on the way in and the event stream is
// rewritten as chat-completions chunks on the way out.

export type ChatPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string | ChatPart[];
}

type ResponsesPart =
  | { type: "input_text" | "output_text"; text: string }
  | { type: "input_image"; image_url: string };

function partsOf(content: ChatMessage["content"]): ChatPart[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

/** System messages become `instructions`; the rest become typed input items. */
export function toResponsesRequest(model: string, messages: ChatMessage[]) {
  const instructions = messages
    .filter((message) => message.role === "system")
    .map((message) => partsOf(message.content).map((part) => (part.type === "text" ? part.text : "")).join("\n\n"))
    .filter(Boolean)
    .join("\n\n");

  const input = messages
    .filter((message) => message.role !== "system")
    .map((message) => ({
      role: message.role,
      content: partsOf(message.content).map((part): ResponsesPart =>
        part.type === "image_url"
          ? { type: "input_image", image_url: part.image_url.url }
          // Assistant turns are output_text; user turns are input_text.
          : { type: message.role === "assistant" ? "output_text" : "input_text", text: part.text },
      ),
    }));

  return { model, ...(instructions ? { instructions } : {}), input, stream: true };
}

/** One chat-completions SSE line carrying `text`. */
export function chatChunk(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
}

/**
 * Turns Responses SSE into chat-completions SSE. Text deltas pass through,
 * `response.completed` ends the stream, and failure events raise an error.
 */
export function responsesToChatStream(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let finished = false;

  function handleBlock(block: string, controller: TransformStreamDefaultController<Uint8Array>) {
    if (finished) return;
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("");
    if (!data) return;
    let event: { type?: string; delta?: unknown; response?: { error?: { message?: string } }; error?: { message?: string }; message?: string };
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      controller.enqueue(encoder.encode(chatChunk(event.delta)));
    } else if (event.type === "response.completed") {
      finished = true;
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
    } else if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "error") {
      finished = true;
      const detail = event.response?.error?.message ?? event.error?.message ?? event.message;
      controller.error(new Error(detail || `Model response ${event.type?.replace("response.", "") ?? "failed"}.`));
    }
  }

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
      let end: number;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        handleBlock(buffer.slice(0, end), controller);
        buffer = buffer.slice(end + 2);
      }
    },
    flush(controller) {
      if (buffer.trim()) handleBlock(buffer, controller);
      if (!finished) controller.enqueue(encoder.encode("data: [DONE]\n\n"));
    },
  });
}
