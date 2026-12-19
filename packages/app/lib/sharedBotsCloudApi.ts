/**
 * Shared Bots (共享 Bot), the member's side: Bots someone in their Space shared with them,
 * run on that person's computer and reached through Offdesk Cloud (`/api/shared-bots`,
 * `/api/shared-runs/:id/*`). Signed in with the Cloud session cookie like the rest of the
 * Cloud web app.
 */
import { CloudWebApiError, type CloudNeedsYouOption } from "./cloudWebApi";

export interface SharedBot {
  id: string;
  bot: { id: string; name: string; handle: string | null; role: string | null };
  sharedBy: { id: string; name: string };
  tools: string[];
  state: "active" | "paused";
  /** The computer it runs on is connected now. */
  online: boolean;
  usage: { estUsd: number; monthlyUsd: number | null; conversations: number } | null;
  /** Always true: the person who shared it can read these conversations. */
  sharedByCanRead: boolean;
}

export interface SharedRunRequest {
  id: string;
  kind?: string;
  prompt?: string | null;
  options?: CloudNeedsYouOption[];
  answer_sent_at_ms?: number | null;
}

export interface SharedConversation {
  id: string;
  shareId: string;
  status: string;
  request: SharedRunRequest | null;
  label: string | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface SharedMessage {
  id: string;
  role: "user" | "agent" | "tool";
  text: string;
  at_ms?: number | null;
}

export type SharedAnswer = { approve: boolean } | { optionId: string } | { text: string };

export interface SharedUploadProgress {
  name: string;
  sent: number;
  size: number;
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** 8 MiB a part, as Cloud asks: a failed part is sent again, not the whole file. */
const MAX_PART_TRIES = 4;

export function createSharedBotsApi(apiOrigin: string, fetcher: Fetcher = (input, init) => fetch(input, init)) {
  const url = (path: string) =>
    typeof window !== "undefined" && window.location?.origin === apiOrigin ? path : `${apiOrigin}${path}`;

  async function call<T>(method: string, path: string, body?: unknown, raw?: Blob): Promise<T> {
    const res = await fetcher(url(path), {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(raw ? { "Content-Type": "application/octet-stream" } : body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(raw ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const code = typeof parsed?.error === "string" ? parsed.error : typeof parsed?.code === "string" ? parsed.code : undefined;
      const message = typeof parsed?.message === "string" ? parsed.message : code ?? `Request failed (${res.status})`;
      const err = new CloudWebApiError(message, res.status, code);
      (err as CloudWebApiError & { body?: unknown }).body = parsed;
      throw err;
    }
    return (parsed ?? {}) as T;
  }

  const enc = encodeURIComponent;

  return {
    list: () => call<SharedBot[]>("GET", "/api/shared-bots"),
    conversations: (shareId: string) => call<SharedConversation[]>("GET", `/api/shared-bots/${enc(shareId)}/conversations`),
    start: (shareId: string, prompt: string) =>
      call<SharedConversation>("POST", `/api/shared-bots/${enc(shareId)}/conversations`, { prompt }),
    messages: (runId: string) =>
      call<{ messages: SharedMessage[]; found: boolean; conversation: SharedConversation }>(
        "GET",
        `/api/shared-runs/${enc(runId)}/messages?limit=200`,
      ),
    send: (runId: string, text: string) => call<SharedConversation>("POST", `/api/shared-runs/${enc(runId)}/message`, { text }),
    answer: (runId: string, answer: SharedAnswer) =>
      call<SharedConversation>("POST", `/api/shared-runs/${enc(runId)}/answer`, answer),

    /**
     * Sends a file into the conversation's folder (`uploads/`), in parts. A part that fails
     * is sent again from where Cloud says it got to, so a 20 GB video survives a bad
     * connection. Resolves to the path on the Bot's computer.
     */
    async upload(runId: string, file: Blob & { name?: string }, onProgress?: (p: SharedUploadProgress) => void) {
      const name = file.name || "file";
      const begun = await call<{ uploadId: string; partBytes: number; parts: number }>(
        "POST",
        `/api/shared-runs/${enc(runId)}/uploads`,
        { name, size: file.size },
      );
      const base = `/api/shared-runs/${enc(runId)}/uploads/${enc(begun.uploadId)}`;
      let part = 0;
      let tries = 0;
      while (part < begun.parts) {
        const start = part * begun.partBytes;
        try {
          await call("PUT", `${base}/parts/${part}`, undefined, file.slice(start, Math.min(file.size, start + begun.partBytes)));
          part += 1;
          tries = 0;
          onProgress?.({ name, sent: Math.min(file.size, part * begun.partBytes), size: file.size });
        } catch (err) {
          tries += 1;
          if (tries >= MAX_PART_TRIES) throw err;
          // Ask where it got to: a part may have arrived though its answer didn't
          const state = await call<{ nextPart: number }>("GET", base).catch(() => null);
          if (state && Number.isInteger(state.nextPart)) part = state.nextPart;
          await new Promise((resolve) => setTimeout(resolve, 500 * tries));
        }
      }
      return call<{ path: string; size: number }>("POST", `${base}/end`);
    },
  };
}

export type SharedBotsApi = ReturnType<typeof createSharedBotsApi>;

/** The member's own answer to what their conversation waits on. */
export function waitingRequest(conversation: SharedConversation | null | undefined): SharedRunRequest | null {
  const request = conversation?.request;
  if (!request || request.answer_sent_at_ms != null || conversation?.endedAt) return null;
  return request;
}
