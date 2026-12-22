/**
 * Host-side Open Artifacts Shell capability broker (`postMessage`) for Offdesk.
 *
 * Bridges any framed Open Artifacts editor (`slides`, `design`, `design-system`,
 * `whiteboard`, `sheets`, `data`, `docs`, `motion`) over `cap_want` / `cap_grant`
 * / `cap` / `cap_r` / `cap_ev` directly to Offdesk Hub's `/api/open-artifacts/*`
 * REST + SSE endpoints, browser downloads, Offdesk Chat/Agent delivery, and the
 * lazy-loaded browser engine bridge (`/oa-assets/offdesk-bridge.mjs`) for Docs
 * and Sheets.
 */

import { getAuthToken, getBaseUrl } from "./api";
import {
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
  saved?: "saved" | "saving" | "dirty" | "error";
  title?: string;
  comments?: { count?: number; open?: number };
  agent?: { available?: boolean; listening?: boolean; busy?: boolean };
  [key: string]: unknown;
}

export interface AttachOpenArtifactBrokerOptions {
  iframe: HTMLIFrameElement;
  artifact: OpenArtifactInfo;
  actor: { id: string; name: string };
  /** Target origin of the iframe (usually `window.location.origin` or Hub origin). */
  targetOrigin: string;
  /** Optional callback to send comments/Ask directly into the active Offdesk chat. */
  onSendToAgent?: (text: string) => Promise<void> | void;
  /** Optional callback when the editor reports chrome state (save indicator, comments, etc.). */
  onChromeReport?: (report: OpenArtifactChromeReport) => void;
  /** Optional callback when the editor requests a title change. */
  onTitleChange?: (title: string) => void;
}

interface BridgeModule {
  createDocBridge(opts: {
    artifactId: string;
    title: string;
    actor: { id: string; name: string };
    store: {
      readText(path: string): Promise<string | null>;
      publish(writes: Record<string, string>, deletes?: string[]): Promise<void>;
    };
    emitFrame: (frame: unknown) => void;
  }): Record<string, (req: unknown) => Promise<unknown>>;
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
  }): Record<string, (req: unknown) => Promise<unknown>> & { dispose?: () => void };
}

let cachedBridgeModule: Promise<BridgeModule> | null = null;

async function loadEngineBridge(origin: string): Promise<BridgeModule> {
  if (!cachedBridgeModule) {
    const url = `${origin.replace(/\/$/, "")}/oa-assets/offdesk-bridge.mjs`;
    // Dynamic ESM import from Hub-served bridge bundle (kept out of Vite static graph)
    const dynamicImport = new Function("u", "return import(u)") as (
      u: string,
    ) => Promise<BridgeModule>;
    cachedBridgeModule = dynamicImport(url);
  }
  return cachedBridgeModule;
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

function envelope(msg: Record<string, unknown>): Record<string, unknown> {
  return { openArtifacts: true, openArtifact: true, ...msg };
}

export function attachOpenArtifactBroker(
  opts: AttachOpenArtifactBrokerOptions,
): () => void {
  const { iframe, artifact, actor, targetOrigin } = opts;
  const gen = 1;
  let disposed = false;
  let currentTitle = artifact.title;
  let presenceState: Record<string, unknown> = {};
  let docBridgePromise: Promise<Record<string, (req: unknown) => Promise<unknown>>> | null =
    null;
  let sheetBridgePromise: Promise<
    Record<string, (req: unknown) => Promise<unknown>> & { dispose?: () => void }
  > | null = null;
  let sheetBridgeInstance: { dispose?: () => void } | null = null;

  const post = (msg: Record<string, unknown>) => {
    if (disposed) return;
    try {
      iframe.contentWindow?.postMessage(envelope(msg), targetOrigin);
    } catch {
      // iframe detached
    }
  };

  const emitEvent = (cap: string, event: string, data: unknown) => {
    post({ type: "cap_ev", cap, event, data, gen });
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
      docBridgePromise = loadEngineBridge(targetOrigin).then((mod) =>
        mod.createDocBridge({
          artifactId: artifact.id,
          title: currentTitle,
          actor,
          store: fileStore,
          emitFrame: (frame) => emitEvent("doc", "frame", frame),
        }),
      );
    }
    return docBridgePromise;
  };

  const getSheetBridge = () => {
    if (!sheetBridgePromise) {
      sheetBridgePromise = loadEngineBridge(targetOrigin).then((mod) => {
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
          return {
            files: files.map((f) => ({
              path: f.path,
              size: f.size,
              hash: f.hash,
              sha256: f.hash,
              modifiedAt: f.updated_at,
            })),
          };
        }
        if (method === "readText") {
          const rel = String(args[0] ?? "");
          const res = await readOpenArtifactFileText(artifact.id, rel);
          if (!res) {
            throw Object.assign(new Error(`File not found: ${rel}`), {
              code: "not_found",
            });
          }
          return { text: res.text, hash: res.hash };
        }
        if (method === "readBytes") {
          const rel = String(args[0] ?? "");
          const res = await readOpenArtifactFileBytes(artifact.id, rel);
          if (!res) {
            throw Object.assign(new Error(`File not found: ${rel}`), {
              code: "not_found",
            });
          }
          return { bytes: res.bytes, hash: res.hash };
        }
        if (method === "publish") {
          const batch = (args[0] ?? {}) as {
            writes?: Record<string, string>;
            files?: Record<string, string>;
            deletes?: string[];
            remove?: string[];
            note?: string;
          };
          const writes = batch.writes ?? batch.files ?? {};
          const deletes = batch.deletes ?? batch.remove ?? [];
          const hashes = await publishOpenArtifactFiles(
            artifact.id,
            writes,
            deletes,
            batch.note,
            true,
          );
          return { hashes, conflicts: [] };
        }
        if (method === "info") return { artifacts: [] };
        if (method === "systemCopy") return { status: "none" };
        throw new Error(`Unsupported artifact.${method}`);
      }

      case "assets": {
        if (method === "upload") {
          const input = (args[0] ?? {}) as {
            bytes?: Uint8Array | ArrayBuffer;
            data?: Blob | Uint8Array | ArrayBuffer;
            mime?: string;
            mimeType?: string;
            type?: string;
          };
          let raw: Uint8Array;
          let mime = input.mime ?? input.mimeType ?? input.type ?? "application/octet-stream";
          if (input.data instanceof Blob) {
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
          } else if (args[0] instanceof Blob) {
            mime = args[0].type || mime;
            raw = new Uint8Array(await args[0].arrayBuffer());
          } else {
            throw new Error("Missing upload payload");
          }
          return await uploadOpenArtifactBlob(artifact.id, raw, mime);
        }
        throw new Error(`Unsupported assets.${method}`);
      }

      case "user": {
        if (method === "me") {
          return {
            id: actor.id,
            name: actor.name,
            role: "owner",
            isOwner: true,
          };
        }
        return null;
      }

      case "agent": {
        const available = Boolean(opts.onSendToAgent || artifact.terminal_id);
        if (method === "status") {
          return { available, listening: available, busy: false };
        }
        if (method === "send") {
          const req = args[0] as { text?: string; prompt?: string } | string;
          const text =
            typeof req === "string"
              ? req
              : String(req?.text ?? req?.prompt ?? "");
          if (!text.trim()) return { delivered: false };
          if (opts.onSendToAgent) {
            await opts.onSendToAgent(
              `[Open Artifact: ${currentTitle} (${artifact.artifact_type}) odk://open-artifact/${artifact.id}] ${text.trim()}`,
            );
            return { delivered: true };
          }
          await sendOpenArtifactToAgent(artifact.id, text.trim(), artifact.terminal_id);
          return { delivered: true };
        }
        throw new Error(`Unsupported agent.${method}`);
      }

      case "room": {
        if (method === "self") {
          return {
            peer: `peer_${actor.id}`,
            by: actor.id,
            name: actor.name,
            kind: "viewer",
            presence: presenceState,
          };
        }
        if (method === "presence") {
          const patch = (args[0] ?? {}) as Record<string, unknown>;
          presenceState = { ...presenceState, ...patch };
          return { ok: true };
        }
        if (method === "peers") return { peers: [] };
        if (method === "participants") {
          return {
            participants: [{ id: actor.id, name: actor.name, role: "owner" }],
          };
        }
        if (method === "emit") return { ok: true };
        return null;
      }

      case "downloads": {
        if (method === "check") return { allowed: true };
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
          const data = await oaDbGet(artifact.id, path);
          return data === null ? null : { path, data };
        }
        if (method === "list" || method === "listing") {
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
          }>;
          const paths = await oaDbWrite(artifact.id, writes);
          return { ok: true, paths };
        }
        throw new Error(`Unsupported db.${method}`);
      }

      case "comments": {
        if (method === "list") {
          const threads = await listOpenArtifactComments(artifact.id);
          return { threads };
        }
        if (method === "create") {
          const input = (args[0] ?? {}) as { anchor?: unknown; text?: string };
          const thread = await createOpenArtifactComment(
            artifact.id,
            input.anchor ?? {},
            String(input.text ?? ""),
          );
          return { thread };
        }
        if (method === "reply") {
          const input = (args[0] ?? {}) as { threadId?: string; id?: string; text?: string };
          const cid = String(input.threadId ?? input.id ?? args[0] ?? "");
          const text = String(input.text ?? args[1] ?? "");
          const thread = await replyOpenArtifactComment(artifact.id, cid, text);
          return { thread };
        }
        if (method === "edit") {
          const input = (args[0] ?? {}) as {
            threadId?: string;
            messageId?: string;
            text?: string;
          };
          const thread = await updateOpenArtifactComment(
            artifact.id,
            String(input.threadId ?? ""),
            { message_id: input.messageId, text: input.text },
          );
          return { thread };
        }
        if (method === "setResolved") {
          const input = (args[0] ?? {}) as { threadId?: string; resolved?: boolean };
          const thread = await updateOpenArtifactComment(
            artifact.id,
            String(input.threadId ?? args[0] ?? ""),
            { resolved: Boolean(input.resolved ?? args[1]) },
          );
          return { thread };
        }
        if (method === "move") {
          const input = (args[0] ?? {}) as { threadId?: string; anchor?: unknown };
          const thread = await updateOpenArtifactComment(
            artifact.id,
            String(input.threadId ?? args[0] ?? ""),
            { anchor: input.anchor ?? args[1] },
          );
          return { thread };
        }
        if (method === "remove") {
          const cid =
            typeof args[0] === "string"
              ? args[0]
              : String((args[0] as { threadId?: string })?.threadId ?? "");
          await deleteOpenArtifactComment(artifact.id, cid);
          return { ok: true };
        }
        if (method === "sendToAgent") {
          const threads = await listOpenArtifactComments(artifact.id);
          const openTexts = threads
            .filter((t) => !t.resolved)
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
            return { delivered: true };
          }
          await sendOpenArtifactToAgent(artifact.id, summary, artifact.terminal_id);
          return { delivered: true };
        }
        if (method === "react") return { ok: true };
        if (method === "asset") return null;
        throw new Error(`Unsupported comments.${method}`);
      }

      case "history": {
        if (method === "list") {
          const entries = await listOpenArtifactHistory(artifact.id);
          return { entries };
        }
        if (method === "files") {
          const rev = Number(args[0] ?? 0);
          const files = await getOpenArtifactHistoryRev(artifact.id, rev);
          return { files: Object.keys(files) };
        }
        if (method === "read") {
          const rev = Number(args[0] ?? 0);
          const path = String(args[1] ?? "");
          const files = await getOpenArtifactHistoryRev(artifact.id, rev);
          return { text: files[path] ?? "" };
        }
        if (method === "restore") {
          const rev = Number(args[0] ?? 0);
          await restoreOpenArtifactHistoryRev(artifact.id, rev);
          return { ok: true };
        }
        return { ok: true };
      }

      case "doc": {
        const bridge = await getDocBridge();
        const fn = bridge[method];
        if (!fn) throw new Error(`Unsupported doc.${method}`);
        return await fn(args[0] ?? {});
      }

      case "sheet": {
        const bridge = await getSheetBridge();
        const fn = bridge[method];
        if (!fn) throw new Error(`Unsupported sheet.${method}`);
        return await fn(args[0] ?? {});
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
    if (!msg.openArtifacts && !msg.openArtifact) return;

    const type = String(msg.type ?? "");
    if (type === "chrome_ready" || type === "chrome_hello") {
      post({
        type: "chrome_hello",
        protocol: 1,
        draws: ["saved", "title"],
        writesClipboard: Boolean(navigator.clipboard?.write),
        hostSidebar: null,
      });
      return;
    }

    if (type === "chrome_report") {
      const report = (msg.report ?? msg) as OpenArtifactChromeReport;
      if (typeof report.title === "string" && report.title.trim() && report.title !== currentTitle) {
        currentTitle = report.title.trim();
        opts.onTitleChange?.(currentTitle);
      }
      opts.onChromeReport?.(report);
      return;
    }

    if (type === "cap_want") {
      const cap = String(msg.cap ?? "");
      const ok = SUPPORTED_CAPS.has(cap);
      post({
        type: "cap_grant",
        cap,
        ok,
        gen,
        ...(cap === "downloads" ? { config: { browser: true } } : {}),
      });
      // For Sheets, proactively load and push the initial snapshot frame
      if (ok && cap === "sheet") {
        void getSheetBridge().then((b) => b.read({ kind: "loadPage", from: 0, limit: 1 })).catch(() => {});
      }
      return;
    }

    if (type === "cap") {
      const id = msg.id;
      const cap = String(msg.cap ?? "");
      const method = String(msg.method ?? "");
      const args = Array.isArray(msg.args) ? msg.args : [];
      void dispatchCap(cap, method, args)
        .then((result) => {
          post({ type: "cap_r", id, result });
        })
        .catch((err: unknown) => {
          const code =
            err && typeof err === "object" && "code" in err
              ? String((err as { code?: unknown }).code)
              : "internal";
          const message = err instanceof Error ? err.message : String(err);
          post({ type: "cap_r", id, error: { code, message } });
        });
    }
  };

  window.addEventListener("message", onMessage);

  // Live SSE subscription so agent edits (`offdesk artifact oa push`) update open editors instantly
  const sseAbort = new AbortController();
  const startSse = async () => {
    const token = getAuthToken();
    const baseUrl = getBaseUrl();
    const url = `${baseUrl}/api/open-artifacts/${encodeURIComponent(artifact.id)}/events`;
    try {
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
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
              const parsed = JSON.parse(dataLine);
              if (eventName === "files") emitEvent("artifact", "files", parsed);
              else if (eventName === "db") emitEvent("db", "change", parsed);
              else if (eventName === "comments") emitEvent("comments", "threads", parsed);
              else if (eventName === "history") emitEvent("history", "change", parsed);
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
  void startSse();

  return () => {
    disposed = true;
    sseAbort.abort();
    window.removeEventListener("message", onMessage);
    sheetBridgeInstance?.dispose?.();
  };
}
