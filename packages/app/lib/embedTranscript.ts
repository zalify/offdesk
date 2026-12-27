import type { EmbedSequencedEvent } from "./embedChatApi";

export interface EmbedToolStep {
  toolCallId: string;
  title: string;
  kind?: string | null;
  status: string;
  content: string;
}

export type EmbedChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "thought"; id: string; text: string }
  | { kind: "tools"; id: string; steps: EmbedToolStep[] }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "error"; id: string; message: string };

export type MarkdownSegment =
  | { kind: "prose"; content: string }
  | { kind: "code"; lang: string; code: string; closed: boolean };

/**
 * Reduce ordered `AgentEvent` items into renderable chat blocks:
 * - consecutive `agent_message_chunk` -> merged markdown assistant bubble
 * - consecutive `thought_chunk` -> merged collapsible thinking card
 * - consecutive `tool_call` / `tool_call_update` -> grouped collapsible tool steps
 */
export function buildEmbedChatItems(
  events: readonly EmbedSequencedEvent[],
): EmbedChatItem[] {
  const items: EmbedChatItem[] = [];
  const toolIndexById = new Map<string, { itemIndex: number; stepIndex: number }>();

  for (const { seq, event } of events) {
    switch (event.type) {
      case "user_message": {
        if (!event.text.trim()) break;
        items.push({ kind: "user", id: `user-${seq}`, text: event.text });
        break;
      }

      case "thought_chunk": {
        if (!event.text) break;
        const last = items[items.length - 1];
        if (last && last.kind === "thought") {
          last.text += event.text;
        } else {
          items.push({ kind: "thought", id: `thought-${seq}`, text: event.text });
        }
        break;
      }

      case "tool_call": {
        const step: EmbedToolStep = {
          toolCallId: event.tool_call_id,
          title: event.title || event.kind || "Tool call",
          kind: event.kind,
          status: event.status || "running",
          content: "",
        };
        const last = items[items.length - 1];
        if (last && last.kind === "tools") {
          const existingIdx = last.steps.findIndex(
            (s) => s.toolCallId === event.tool_call_id,
          );
          if (existingIdx >= 0) {
            last.steps[existingIdx] = {
              ...last.steps[existingIdx],
              title: step.title,
              kind: step.kind,
              status: step.status,
            };
            toolIndexById.set(event.tool_call_id, {
              itemIndex: items.length - 1,
              stepIndex: existingIdx,
            });
          } else {
            last.steps.push(step);
            toolIndexById.set(event.tool_call_id, {
              itemIndex: items.length - 1,
              stepIndex: last.steps.length - 1,
            });
          }
        } else {
          const itemIndex = items.length;
          items.push({ kind: "tools", id: `tools-${seq}`, steps: [step] });
          toolIndexById.set(event.tool_call_id, { itemIndex, stepIndex: 0 });
        }
        break;
      }

      case "tool_call_update": {
        const loc = toolIndexById.get(event.tool_call_id);
        if (loc) {
          const targetItem = items[loc.itemIndex];
          if (targetItem && targetItem.kind === "tools") {
            const step = targetItem.steps[loc.stepIndex];
            if (step) {
              if (event.status) step.status = event.status;
              if (event.content) {
                step.content = step.content
                  ? `${step.content}\n${event.content}`
                  : event.content;
              }
            }
          }
        } else {
          const step: EmbedToolStep = {
            toolCallId: event.tool_call_id,
            title: event.tool_call_id,
            status: event.status || "completed",
            content: event.content || "",
          };
          const last = items[items.length - 1];
          if (last && last.kind === "tools") {
            last.steps.push(step);
            toolIndexById.set(event.tool_call_id, {
              itemIndex: items.length - 1,
              stepIndex: last.steps.length - 1,
            });
          } else {
            const itemIndex = items.length;
            items.push({ kind: "tools", id: `tools-${seq}`, steps: [step] });
            toolIndexById.set(event.tool_call_id, { itemIndex, stepIndex: 0 });
          }
        }
        break;
      }

      case "agent_message_chunk": {
        if (!event.text) break;
        const last = items[items.length - 1];
        if (last && last.kind === "assistant") {
          last.text += event.text;
        } else {
          items.push({
            kind: "assistant",
            id: `assistant-${seq}`,
            text: event.text,
          });
        }
        break;
      }

      case "error": {
        if (!event.message) break;
        items.push({ kind: "error", id: `error-${seq}`, message: event.message });
        break;
      }

      case "turn_ended":
      case "plan":
      case "question":
      case "question_resolved":
      case "background_work":
        break;
    }
  }

  return items;
}

/**
 * Split Markdown into prose segments and fenced code blocks (supporting streaming
 * unclosed fences) so every fenced code block can render with an accessible
 * `@/components/odk-ui` Copy button.
 */
export function splitMarkdownCodeBlocks(markdown: string): MarkdownSegment[] {
  if (!markdown) return [];
  const lines = markdown.split(/\r?\n/);
  const segments: MarkdownSegment[] = [];
  let proseBuf: string[] = [];
  let inFence = false;
  let fenceChar = "`";
  let fenceLen = 3;
  let fenceLang = "";
  let codeBuf: string[] = [];

  const flushProse = () => {
    const content = proseBuf.join("\n");
    proseBuf = [];
    if (content.trim().length > 0) {
      segments.push({ kind: "prose", content });
    }
  };

  for (const line of lines) {
    if (!inFence) {
      const openMatch = /^\s*(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (openMatch) {
        flushProse();
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        fenceLang = openMatch[2].trim().split(/\s+/)[0] || "";
        codeBuf = [];
        continue;
      }
      proseBuf.push(line);
    } else {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        segments.push({
          kind: "code",
          lang: fenceLang,
          code: codeBuf.join("\n"),
          closed: true,
        });
        inFence = false;
        fenceLang = "";
        codeBuf = [];
        continue;
      }
      codeBuf.push(line);
    }
  }

  if (inFence) {
    segments.push({
      kind: "code",
      lang: fenceLang,
      code: codeBuf.join("\n"),
      closed: false,
    });
  } else {
    flushProse();
  }

  return segments;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;

export function isEmbedImageOutput(file: { name: string; mime?: string }): boolean {
  if (file.mime && file.mime.toLowerCase().startsWith("image/")) {
    return true;
  }
  return IMAGE_EXT_RE.test(file.name);
}

export function formatEmbedFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
