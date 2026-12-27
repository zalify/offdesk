/**
 * Host-side Open Artifacts Shell capability broker (`postMessage`) for Offdesk.
 *
 * Bridges any framed Open Artifacts editor (`slides`, `design`, `design-system`,
 * `whiteboard`, `sheets`, `data`, `docs`, `motion`) over the `@openartifactsai/protocol`
 * `cap_want` / `cap_grant` / `cap` / `cap_r` / `cap_ev` and `chrome_*` wire protocol
 * directly to Offdesk Hub's `/api/open-artifacts/*` REST + SSE endpoints, browser
 * downloads, Offdesk Chat/Agent delivery, and the lazy-loaded browser engine bridge
 * (`/oa-assets/offdesk-bridge.mjs`) for Docs and Sheets.
 */

import { getAuthToken, getBaseUrl } from "./api";
import { isSecureConnection, openSocket } from "./secureTransport";
import {
  createOpenArtifact,
  createOpenArtifactComment,
  deleteOpenArtifactComment,
  getOpenArtifactHistoryRev,
  listOpenArtifactComments,
  listOpenArtifactFiles,
  listOpenArtifactHistory,
  oaDbGet,
  oaDbList,
  oaDbWrite,
  publishOpenArtifactFiles,
  readOpenArtifactFileBytes,
  readOpenArtifactFileText,
  replyOpenArtifactComment,
  restoreOpenArtifactHistoryRev,
  sendOpenArtifactToAgent,
  updateOpenArtifactComment,
  uploadOpenArtifactBlob,
  type OpenArtifactInfo,
} from "./openArtifactsApi";

export interface OpenArtifactChromeReport {
  saved?: "saved" | "saving" | "dirty" | "unsaved" | "reconnecting" | "readonly" | "waiting" | "error";
  title?: string;
  comments?: { count?: number; open?: number };
  agent?: { available?: boolean; listening?: boolean; busy?: boolean };
  [key: string]: unknown;
}

export interface AttachOpenArtifactBrokerOptions {
  iframe: HTMLIFrameElement;
  artifact: OpenArtifactInfo;
  actor: { id: string; name: string };
  /** Target origin of the iframe (usually Hub origin). */
  targetOrigin: string;
  /** Scoped HMAC frame token from `/api/open-artifacts/:id/frame-token`. */
  frameToken?: string;
  /** The app serves this editor: uploads and live changes use the encrypted connection too. */
  encryptedOnly?: boolean;
  /** Optional callback to send comments/Ask directly into the active Offdesk chat. */
  onSendToAgent?: (text: string) => Promise<void> | void;
  /** Optional callback for `window.offdesk.notify(...)` messages from private OA `page` frames. */
  onNotify?: (text: string) => void;
  /** Optional callback when the editor reports chrome state (save indicator, comments, etc.). */
  onChromeReport?: (report: OpenArtifactChromeReport) => void;
  /** Optional callback when the editor requests a title change. */
  onTitleChange?: (title: string) => void;
}

interface BridgeModule {
  markdownToDocFiles?(opts: {
    title: string;
    markdown: string;
    actor?: { id: string; name: string };
  }): Record<string, string>;
  createDocBridge(opts: {
    artifactId: string;
    title: string;
    actor: { id: string; name: string };
    store: {
      readText(path: string): Promise<string | null>;
      publish(writes: Record<string, string>, deletes?: string[]): Promise<void>;
    };
    emitFrame: (frame: unknown) => void;
  }): Record<string, (...args: unknown[]) => Promise<unknown>>;
  createSheetBridge(opts: {
    artifactId: string;
    title: string;
    actor: { id: string; name: string };
    wasmUrl: string;
    store: {
      readText(path: string): Promise<string | null>;
      publish(writes: Record<string, string>, deletes?: string[]): Promise<void>;
    };
    emitFrame: (frame: unknown) => void;
  }): Record<string, (...args: unknown[]) => Promise<unknown>> & { dispose?: () => void };
}

let cachedBridgeOrigin: string | null = null;
let cachedBridgeModule: Promise<BridgeModule> | null = null;

async function loadEngineBridge(origin: string): Promise<BridgeModule> {
  const cleanOrigin = origin.replace(/\/$/, "");
  if (!cachedBridgeModule || cachedBridgeOrigin !== cleanOrigin) {
    cachedBridgeOrigin = cleanOrigin;
    const url = `${cleanOrigin}/oa-assets/offdesk-bridge.mjs`;
    // Dynamic ESM import from Hub-served bridge bundle (kept out of Vite static graph)
    const dynamicImport = new Function("u", "return import(u)") as (
      u: string,
    ) => Promise<BridgeModule>;
    cachedBridgeModule = dynamicImport(url).catch((err) => {
      if (cachedBridgeOrigin === cleanOrigin) {
        cachedBridgeModule = null;
      }
      throw err;
    });
  }
  return cachedBridgeModule;
}

function buildFallbackDocFiles(title: string, markdown: string): Record<string, string> {
  const now = new Date().toISOString();
  const cleanTitle = (title || "Untitled Doc").trim() || "Untitled Doc";
  const paragraphs = (markdown || "")
    .split(/\r?\n\r?\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const blocks = (paragraphs.length > 0 ? paragraphs : [""]).map((text, idx) => ({
    id: `fb.${idx + 1}`,
    type: "paragraph",
    content: text ? [{ type: "text", text }] : [],
  }));
  const manifest = {
    id: "doc",
    name: cleanTitle,
    created: now,
    head: 1,
    updated: now,
    files: [
      {
        id: "t1",
        name: "Tab 1",
        order: "V",
        rev: 1,
        content: { kind: "node", id: "n_t1", engine: "prose" },
      },
    ],
    enums: [],
  };
  return {
    "doc/doc.json": JSON.stringify(manifest, null, 2) + "\n",
    "doc/tabs/t1.json": JSON.stringify({ rev: 1, blocks }, null, 2) + "\n",
  };
}

/**
 * Upgrade a Markdown note into a rich collaborative Open Artifact (`docs`)
 * directly in the browser using the Hub-served `@openartifactsai/docs-core`
 * bridge (zero Node runtime required on Hub). Preserves the original Markdown note.
 */
export async function convertMarkdownToOpenArtifactDoc(opts: {
  title: string;
  markdown: string;
  spaceId?: string | null;
  tags?: string[];
  projectGroup?: string;
  actor?: { id: string; name: string };
}): Promise<OpenArtifactInfo> {
  const cleanTitle = (opts.title || "Untitled Doc").trim() || "Untitled Doc";
  let files: Record<string, string>;
  try {
    const origin = getBaseUrl() || (typeof window !== "undefined" ? window.location.origin : "");
    const bridge = await loadEngineBridge(origin);
    if (typeof bridge.markdownToDocFiles === "function") {
      files = bridge.markdownToDocFiles({
        title: cleanTitle,
        markdown: opts.markdown,
        actor: opts.actor,
      });
    } else {
      files = buildFallbackDocFiles(cleanTitle, opts.markdown);
    }
  } catch {
    files = buildFallbackDocFiles(cleanTitle, opts.markdown);
  }
  return createOpenArtifact({
    artifact_type: "docs",
    title: cleanTitle,
    space_id: opts.spaceId || undefined,
    tags: opts.tags,
    project_group: opts.projectGroup,
    files,
  });
}

const SUPPORTED_CAPS = new Set([
  "artifact",
  "assets",
  "user",
  "agent",
  "room",
  "downloads",
  "db",
  "comments",
  "history",
  "doc",
  "sheet",
]);

function saveBlobInBrowser(name: string, data: Blob | Uint8Array): { savedTo?: string } {
  const blob =
    data instanceof Blob
      ? data
      : new Blob([new Uint8Array(data).buffer], { type: "application/octet-stream" });
  const safeName =
    String(name || "download")
      .split(/[\\/]/)
      .pop()
      ?.replace(/[\u0000-\u001f\u007f]+/g, "")
      .trim() || "download";
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = safeName.slice(0, 200);
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
  return {};
}

/**
 * Encodes a Shell -> Page message using the `@openartifactsai/protocol` wire envelope:
 * `openArtifacts: "<kind>"` (plus legacy `openArtifact: "<kind>"` for older bundles).
 */
export function buildOpenArtifactsEnvelope(
  kind: string,
  payload: Record<string, unknown> = {},
): Record<string, unknown> {
  return { openArtifacts: kind, openArtifact: kind, ...payload };
}

/**
 * Extracts the message kind from an incoming Page -> Shell message.
 * Supports `@openartifactsai/protocol` (`openArtifacts: "cap_want"`, legacy `openArtifact: "cap_want"`)
 * as well as legacy test envelopes (`{ openArtifacts: true, type: "cap_want" }`).
 */
export function readOpenArtifactsMessageKind(msg: Record<string, unknown>): string | null {
  if (typeof msg.openArtifacts === "string" && msg.openArtifacts) {
    return msg.openArtifacts;
  }
  if (typeof msg.openArtifact === "string" && msg.openArtifact) {
    return msg.openArtifact;
  }
  if ((msg.openArtifacts === true || msg.openArtifact === true) && typeof msg.type === "string" && msg.type) {
    return msg.type;
  }
  return null;
}

/**
 * Normalizes a `PublishBatch` (`Record<string, { content, encoding?, ifMatch? } | null>`)
 * or legacy `{ writes, deletes }` object into `{ writes, deletes, note }`.
 */
export function normalizePublishBatch(raw: unknown): {
  writes: Record<string, string>;
  deletes: string[];
  note?: string;
} {
  if (!raw || typeof raw !== "object") {
    return { writes: {}, deletes: [] };
  }
  const obj = raw as Record<string, unknown>;
  if (
    (obj.writes && typeof obj.writes === "object" && !("content" in (obj.writes as Record<string, unknown>))) ||
    (obj.files && typeof obj.files === "object" && !("content" in (obj.files as Record<string, unknown>)))
  ) {
    return {
      writes: ((obj.writes ?? obj.files) as Record<string, string>) ?? {},
      deletes: Array.isArray(obj.deletes)
        ? (obj.deletes as string[])
        : Array.isArray(obj.remove)
          ? (obj.remove as string[])
          : [],
      note: typeof obj.note === "string" ? obj.note : undefined,
    };
  }
  const writes: Record<string, string> = {};
  const deletes: string[] = [];
  for (const [path, entry] of Object.entries(obj)) {
    if (entry === null) {
      deletes.push(path);
    } else if (typeof entry === "string") {
      writes[path] = entry;
    } else if (entry && typeof entry === "object" && typeof (entry as { content?: unknown }).content === "string") {
      const content = (entry as { content: string; encoding?: string }).content;
      if ((entry as { encoding?: string }).encoding === "base64") {
        const binary = atob(content);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        writes[path] = new TextDecoder().decode(bytes);
      } else {
        writes[path] = content;
      }
    }
  }
  return { writes, deletes };
}

function capGrantConfig(
  cap: string,
  artifact: OpenArtifactInfo,
  actor: { id: string; name: string },
): Record<string, unknown> | undefined {
  switch (cap) {
    case "artifact":
      return { id: artifact.id };
    case "user":
      return { me: { id: actor.id, name: actor.name, role: "owner" } };
    case "downloads":
      return { browser: true, allowed: true };
    case "assets":
      return { maxBytes: 25 * 1024 * 1024 };
    default:
      return undefined;
  }
}

export function attachOpenArtifactBroker(
  opts: AttachOpenArtifactBrokerOptions,
): () => void {
  const { iframe, artifact, actor, targetOrigin, frameToken, encryptedOnly = false } = opts;
  const gen = 1;
  let disposed = false;
  let greeted = false;
  let currentTitle = artifact.title;
  let presenceState: Record<string, unknown> = {};
  let docBridgePromise: Promise<Record<string, (...args: unknown[]) => Promise<unknown>>> | null =
    null;
  let sheetBridgePromise: Promise<
    Record<string, (...args: unknown[]) => Promise<unknown>> & { dispose?: () => void }
  > | null = null;
  let sheetBridgeInstance: { dispose?: () => void } | null = null;

  const post = (kind: string, payload: Record<string, unknown> = {}) => {
    if (disposed) return;
    try {
      iframe.contentWindow?.postMessage(buildOpenArtifactsEnvelope(kind, payload), targetOrigin);
    } catch {
      // iframe detached
    }
  };

  const sendChromeHello = () => {
    greeted = true;
    post("chrome_hello", {
      protocol: 1,
      draws: ["saved"],
      clipboard: false,
      sidebar: null,
    });
  };

  const emitEvent = (cap: string, event: string, data: unknown) => {
    post("cap_ev", { cap, event, data });
  };

  const fileStore = {
    async readText(path: string): Promise<string | null> {
      const res = await readOpenArtifactFileText(artifact.id, path);
      return res ? res.text : null;
    },
    async publish(writes: Record<string, string>, deletes: string[] = []): Promise<void> {
      await publishOpenArtifactFiles(artifact.id, writes, deletes, undefined, true);
    },
  };

  const getDocBridge = () => {
    if (!docBridgePromise) {
      docBridgePromise = loadEngineBridge(targetOrigin)
        .then((mod) =>
          mod.createDocBridge({
            artifactId: artifact.id,
            title: currentTitle,
            actor,
            store: fileStore,
            emitFrame: (frame) => emitEvent("doc", "frame", frame),
          }),
        )
        .catch((err) => {
          docBridgePromise = null;
          throw err;
        });
    }
    return docBridgePromise;
  };

  const getSheetBridge = () => {
    if (!sheetBridgePromise) {
      sheetBridgePromise = loadEngineBridge(targetOrigin)
        .then((mod) => {
          const inst = mod.createSheetBridge({
            artifactId: artifact.id,
            title: currentTitle,
            actor,
            wasmUrl: `${targetOrigin.replace(/\/$/, "")}/oa-assets/sheets.wasm`,
            store: fileStore,
            emitFrame: (frame) => emitEvent("sheet", "frame", frame),
          });
          sheetBridgeInstance = inst;
          return inst;
        })
        .catch((err) => {
          sheetBridgePromise = null;
          throw err;
        });
    }
    return sheetBridgePromise;
  };

  async function dispatchCap(
    cap: string,
    method: string,
    args: unknown[],
  ): Promise<unknown> {
    switch (cap) {
      case "artifact": {
        if (method === "title") return currentTitle;
        if (method === "list") {
          const files = await listOpenArtifactFiles(artifact.id);
          const listing: Record<string, { sha256: string; size: number }> = {};
          for (const f of files) {
            listing[f.path] = { sha256: f.hash, size: f.size };
          }
          return listing;
        }
        if (method === "readText") {
          const rel = String(args[0] ?? "");
          const res = await readOpenArtifactFileText(artifact.id, rel);
          if (!res) {
            throw Object.assign(new Error(`File not found: ${rel}`), {
              code: "not_found",
            });
          }
          return res.text;
        }
        if (method === "readBytes") {
          const rel = String(args[0] ?? "");
          const res = await readOpenArtifactFileBytes(artifact.id, rel);
          if (!res) {
            throw Object.assign(new Error(`File not found: ${rel}`), {
              code: "not_found",
            });
          }
          return res.bytes;
        }
        if (method === "publish") {
          const { writes, deletes, note } = normalizePublishBatch(args[0]);
          const hashes = await publishOpenArtifactFiles(
            artifact.id,
            writes,
            deletes,
            note,
            true,
          );
          return { hashes };
        }
        if (method === "info") return {};
        if (method === "systemCopy") return { state: "unavailable", changed: 0, removed: 0 };
        throw new Error(`Unsupported artifact.${method}`);
      }

      case "assets": {
        if (method === "upload") {
          const first = args[0];
          const input = (first && typeof first === "object" ? first : {}) as {
            bytes?: Uint8Array | ArrayBuffer;
            data?: Blob | Uint8Array | ArrayBuffer;
            mime?: string;
            mimeType?: string;
            type?: string;
          };
          let raw: Uint8Array;
          let mime = input.mime ?? input.mimeType ?? input.type ?? "application/octet-stream";
          if (first instanceof Blob) {
            mime = first.type || mime;
            raw = new Uint8Array(await first.arrayBuffer());
          } else if (first instanceof Uint8Array) {
            raw = first;
          } else if (first instanceof ArrayBuffer) {
            raw = new Uint8Array(first);
          } else if (input.data instanceof Blob) {
            mime = input.data.type || mime;
            raw = new Uint8Array(await input.data.arrayBuffer());
          } else if (input.bytes instanceof Uint8Array) {
            raw = input.bytes;
          } else if (input.bytes instanceof ArrayBuffer) {
            raw = new Uint8Array(input.bytes);
          } else if (input.data instanceof Uint8Array) {
            raw = input.data;
          } else if (input.data instanceof ArrayBuffer) {
            raw = new Uint8Array(input.data);
          } else {
            throw new Error("Missing upload payload");
          }
          const uploaded = await uploadOpenArtifactBlob(
            artifact.id,
            raw,
            mime,
            frameToken,
            encryptedOnly,
          );
          return {
            id: uploaded.id,
            url: uploaded.url,
            sizeBytes: uploaded.size,
            contentType: uploaded.mime,
          };
        }
        throw new Error(`Unsupported assets.${method}`);
      }

      case "user": {
        if (method === "me") {
          return {
            id: actor.id,
            name: actor.name,
            role: "owner",
          };
        }
        return null;
      }

      case "agent": {
        const available = Boolean(opts.onSendToAgent || artifact.terminal_id);
        if (method === "status") {
          return { available, busy: false, name: "Agent" };
        }
        if (method === "send") {
          const req = args[0] as { text?: string; prompt?: string } | string;
          const text =
            typeof req === "string"
              ? req
              : String(req?.text ?? req?.prompt ?? "");
          if (!text.trim()) return { status: "failed", reason: "Empty prompt" };
          if (opts.onSendToAgent) {
            await opts.onSendToAgent(
              `[Open Artifact: ${currentTitle} (${artifact.artifact_type}) odk://open-artifact/${artifact.id}] ${text.trim()}`,
            );
            return { status: "delivered" };
          }
          await sendOpenArtifactToAgent(artifact.id, text.trim(), artifact.terminal_id);
          return { status: "delivered" };
        }
        throw new Error(`Unsupported agent.${method}`);
      }

      case "room": {
        if (method === "self") {
          return `peer_${actor.id}`;
        }
        if (method === "presence") {
          const patch = (args[0] ?? {}) as Record<string, unknown>;
          presenceState = { ...presenceState, ...patch };
          return undefined;
        }
        if (method === "peers") {
          return [
            {
              id: `peer_${actor.id}`,
              name: actor.name,
              kind: "person",
              state: presenceState,
            },
          ];
        }
        if (method === "participants") {
          return [{ id: actor.id, name: actor.name, owner: true }];
        }
        if (method === "emit") return undefined;
        return null;
      }

      case "downloads": {
        if (method === "check") return undefined;
        if (method === "save") {
          const file = (args[0] ?? {}) as { name?: string; data?: Blob | Uint8Array };
          if (!file.data) throw new Error("Missing download data");
          return saveBlobInBrowser(file.name ?? `${currentTitle}.export`, file.data);
        }
        throw new Error(`Unsupported downloads.${method}`);
      }

      case "db": {
        if (method === "get") {
          const path = String(args[0] ?? "");
          return await oaDbGet(artifact.id, path);
        }
        if (method === "list") {
          const prefix = typeof args[0] === "string" ? args[0] : undefined;
          return await oaDbList(artifact.id, prefix);
        }
        if (method === "listing") {
          const prefix = typeof args[0] === "string" ? args[0] : undefined;
          const documents = await oaDbList(artifact.id, prefix);
          return { documents };
        }
        if (method === "write") {
          const writes = (Array.isArray(args[0])
            ? args[0]
            : ((args[0] as { writes?: unknown[] })?.writes ?? [])) as Array<{
            op: string;
            path: string;
            data?: unknown;
            patch?: unknown;
          }>;
          await oaDbWrite(
            artifact.id,
            writes.map((w) => ({
              op: w.op,
              path: w.path,
              data: w.data ?? w.patch,
            })),
          );
          return undefined;
        }
        throw new Error(`Unsupported db.${method}`);
      }

      case "comments": {
        if (method === "list") {
          return await listOpenArtifactComments(artifact.id);
        }
        if (method === "create") {
          const input = (args[0] ?? {}) as { anchor?: unknown; text?: string };
          return await createOpenArtifactComment(
            artifact.id,
            input.anchor ?? {},
            String(input.text ?? ""),
          );
        }
        if (method === "reply") {
          const cid =
            typeof args[0] === "string"
              ? args[0]
              : String((args[0] as { threadId?: string; id?: string })?.threadId ?? (args[0] as { id?: string })?.id ?? "");
          const text =
            typeof args[1] === "string"
              ? args[1]
              : String((args[0] as { text?: string })?.text ?? "");
          return await replyOpenArtifactComment(artifact.id, cid, text);
        }
        if (method === "edit") {
          const threadId =
            typeof args[0] === "string"
              ? args[0]
              : String((args[0] as { threadId?: string })?.threadId ?? "");
          const messageId =
            typeof args[1] === "string"
              ? args[1]
              : (args[0] as { messageId?: string })?.messageId;
          const text =
            typeof args[2] === "string"
              ? args[2]
              : (args[0] as { text?: string })?.text;
          return await updateOpenArtifactComment(artifact.id, threadId, {
            message_id: messageId,
            text,
          });
        }
        if (method === "setResolved") {
          const threadId =
            typeof args[0] === "string"
              ? args[0]
              : String((args[0] as { threadId?: string })?.threadId ?? "");
          const resolved =
            typeof args[1] === "boolean"
              ? args[1]
              : Boolean((args[0] as { resolved?: boolean })?.resolved);
          return await updateOpenArtifactComment(artifact.id, threadId, { resolved });
        }
        if (method === "move") {
          const threadId =
            typeof args[0] === "string"
              ? args[0]
              : String((args[0] as { threadId?: string })?.threadId ?? "");
          const anchor =
            typeof args[0] === "string"
              ? args[1]
              : (args[0] as { anchor?: unknown })?.anchor;
          return await updateOpenArtifactComment(artifact.id, threadId, { anchor });
        }
        if (method === "remove") {
          const cid =
            typeof args[0] === "string"
              ? args[0]
              : String((args[0] as { threadId?: string })?.threadId ?? "");
          await deleteOpenArtifactComment(artifact.id, cid);
          return undefined;
        }
        if (method === "sendToAgent") {
          const threadId = typeof args[0] === "string" ? args[0] : "";
          const threads = await listOpenArtifactComments(artifact.id);
          const targetThreads = threadId
            ? threads.filter((t) => t.id === threadId)
            : threads.filter((t) => !t.resolved);
          const openTexts = targetThreads
            .map((t) =>
              t.messages
                .map((m) => `${String(m.name ?? "User")}: ${String(m.text ?? "")}`)
                .join(" | "),
            )
            .filter(Boolean);
          const summary =
            openTexts.length > 0
              ? `Please address these comments:\n${openTexts.map((l, i) => `${i + 1}. ${l}`).join("\n")}`
              : "Please review the latest changes on this artifact.";
          if (opts.onSendToAgent) {
            await opts.onSendToAgent(
              `[Open Artifact: ${currentTitle} (${artifact.artifact_type}) odk://open-artifact/${artifact.id}] ${summary}`,
            );
          } else {
            await sendOpenArtifactToAgent(artifact.id, summary, artifact.terminal_id);
          }
          return targetThreads[0] ?? threads[0] ?? { id: threadId, resolved: false, messages: [] };
        }
        if (method === "react") {
          const threads = await listOpenArtifactComments(artifact.id);
          return threads.find((t) => t.id === String(args[0] ?? "")) ?? threads[0] ?? null;
        }
        if (method === "asset") return new Uint8Array();
        throw new Error(`Unsupported comments.${method}`);
      }

      case "history": {
        if (method === "list") {
          const entries = await listOpenArtifactHistory(artifact.id);
          return {
            versions: entries.map((e) => ({
              n: e.rev,
              at: new Date(e.created_at).toISOString(),
              by: e.actor_name,
              ...(e.note ? { note: e.note } : {}),
            })),
          };
        }
        if (method === "files") {
          const rev = Number(args[0] ?? 0);
          const files = await getOpenArtifactHistoryRev(artifact.id, rev);
          return Object.keys(files);
        }
        if (method === "read") {
          const rev = Number(args[0] ?? 0);
          const path = String(args[1] ?? "");
          const files = await getOpenArtifactHistoryRev(artifact.id, rev);
          return files[path] ?? "";
        }
        if (method === "readBytes") {
          const rev = Number(args[0] ?? 0);
          const path = String(args[1] ?? "");
          const files = await getOpenArtifactHistoryRev(artifact.id, rev);
          return new TextEncoder().encode(files[path] ?? "");
        }
        if (method === "diff") return { hunks: [] };
        if (method === "restore") {
          const rev = Number(args[0] ?? 0);
          await restoreOpenArtifactHistoryRev(artifact.id, rev);
          return { ok: true };
        }
        return undefined;
      }

      case "doc": {
        const bridge = await getDocBridge();
        const fn = bridge[method];
        if (!fn) throw new Error(`Unsupported doc.${method}`);
        return await fn(...args);
      }

      case "sheet": {
        const bridge = await getSheetBridge();
        const fn = bridge[method];
        if (!fn) throw new Error(`Unsupported sheet.${method}`);
        return await fn(...args);
      }

      default:
        throw new Error(`Unsupported capability: ${cap}`);
    }
  }

  const onMessage = (event: MessageEvent) => {
    if (disposed) return;
    if (event.source !== iframe.contentWindow) return;
    if (targetOrigin !== "*" && event.origin !== targetOrigin) return;
    const msg = event.data as Record<string, unknown> | null;
    if (!msg || typeof msg !== "object") return;

    // Private-frame `window.offdesk.{sendPrompt, notify}` bridge for authenticated OA `page` frames.
    if (msg.__offdesk_oa_page_bridge === true && artifact.artifact_type === "page") {
      const action = typeof msg.action === "string" ? msg.action : "";
      const text = typeof msg.text === "string" ? msg.text.trim() : "";
      if (!text) return;
      if (action === "sendPrompt") {
        const attributed = `[Artifact: ${currentTitle} (page) odk://open-artifact/${artifact.id}] ${text}`;
        if (opts.onSendToAgent) {
          void opts.onSendToAgent(attributed);
        } else {
          void sendOpenArtifactToAgent(artifact.id, text, artifact.terminal_id);
        }
      } else if (action === "notify") {
        opts.onNotify?.(text);
      }
      return;
    }

    const kind = readOpenArtifactsMessageKind(msg);
    if (!kind) return;

    if (kind === "chrome_ready" || kind === "chrome_hello") {
      sendChromeHello();
      return;
    }

    if (kind === "chrome_report") {
      if (!greeted) sendChromeHello();
      const report = (msg.report ?? msg) as OpenArtifactChromeReport;
      if (typeof report.title === "string" && report.title.trim() && report.title !== currentTitle) {
        currentTitle = report.title.trim();
        opts.onTitleChange?.(currentTitle);
      }
      opts.onChromeReport?.(report);
      return;
    }

    if (kind === "cap_want") {
      if (!greeted) sendChromeHello();
      const cap = String(msg.cap ?? "");
      const ok = SUPPORTED_CAPS.has(cap);
      const config = ok ? capGrantConfig(cap, artifact, actor) : undefined;
      post("cap_grant", {
        cap,
        ok,
        gen,
        ...(config ? { config } : {}),
      });
      return;
    }

    if (kind === "cap") {
      const id = msg.id;
      const cap = String(msg.cap ?? "");
      const method = String(msg.method ?? "");
      const args = Array.isArray(msg.args) ? msg.args : [];
      void dispatchCap(cap, method, args)
        .then((result) => {
          post("cap_r", { id, result });
        })
        .catch((err: unknown) => {
          const code =
            err && typeof err === "object" && "code" in err
              ? String((err as { code?: unknown }).code)
              : "unavailable";
          const message = err instanceof Error ? err.message : String(err);
          post("cap_r", { id, error: { code, message } });
        });
    }
  };

  const onIframeLoad = () => {
    greeted = false;
    sendChromeHello();
  };

  window.addEventListener("message", onMessage);
  iframe.addEventListener("load", onIframeLoad);

  const emitHubEvent = (kind: unknown, payload: unknown) => {
    if (kind === "files") emitEvent("artifact", "files", payload);
    else if (kind === "db") emitEvent("db", "change", payload);
    else if (kind === "comments") emitEvent("comments", "threads", payload);
    else if (kind === "history") emitEvent("history", "change", payload);
  };

  // Live SSE subscription so agent edits (`offdesk artifact oa push`) update open editors instantly
  const sseAbort = new AbortController();
  const startSse = async () => {
    const token = getAuthToken();
    const baseUrl = getBaseUrl() || targetOrigin;
    const qs = frameToken ? `?oa_t=${encodeURIComponent(frameToken)}` : "";
    const url = `${baseUrl.replace(/\/$/, "")}/api/open-artifacts/${encodeURIComponent(artifact.id)}/events${qs}`;
    try {
      const res = await fetch(url, {
        headers: token && !isSecureConnection() ? { Authorization: `Bearer ${token}` } : undefined,
        signal: sseAbort.signal,
      });
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let eventName = "message";
      while (!disposed) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx = buf.indexOf("\n\n");
        while (idx !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          eventName = "message";
          let dataLine = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
          }
          if (dataLine) {
            try {
              emitHubEvent(eventName, JSON.parse(dataLine));
            } catch {
              // ignore non-JSON heartbeat
            }
          }
          idx = buf.indexOf("\n\n");
        }
      }
    } catch {
      // aborted or offline
    }
  };

  // The same events over a socket: encrypted requests can't stream an answer.
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const startSocket = (reconnected: boolean) => {
    const base = getBaseUrl().replace(/\/$/, "").replace(/^http/, "ws");
    const ws = openSocket(`${base}/ws/open-artifacts/${encodeURIComponent(artifact.id)}/events`);
    socket = ws;
    ws.onopen = () => {
      // What changed while it was down was not sent.
      if (reconnected) emitHubEvent("files", { resync: true });
    };
    ws.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data)) as { kind?: unknown; payload?: unknown };
        emitHubEvent(event.kind, event.payload);
      } catch {
        // not an event
      }
    };
    ws.onclose = () => {
      if (!disposed) retry = setTimeout(() => startSocket(true), 3_000);
    };
  };

  if (encryptedOnly) startSocket(false);
  else void startSse();

  return () => {
    disposed = true;
    sseAbort.abort();
    clearTimeout(retry);
    socket?.close();
    window.removeEventListener("message", onMessage);
    iframe.removeEventListener("load", onIframeLoad);
    sheetBridgeInstance?.dispose?.();
  };
}
