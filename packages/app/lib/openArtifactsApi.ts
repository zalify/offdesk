import { getAuthToken, getBaseUrl } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type OpenArtifactType =
  | "slides"
  | "design"
  | "design-system"
  | "whiteboard"
  | "sheets"
  | "data"
  | "docs"
  | "motion"
  | "page";

export interface OpenArtifactTypeMeta {
  id: OpenArtifactType;
  labelEn: string;
  labelZh: string;
  descEn: string;
  descZh: string;
}

export const OPEN_ARTIFACT_TYPES: readonly OpenArtifactTypeMeta[] = [
  {
    id: "slides",
    labelEn: "Slides",
    labelZh: "PPT 演示",
    descEn: "Presentation deck you can page through and export as PDF or PPTX",
    descZh: "演示文稿，可直接翻看并导出 PDF / PPTX",
  },
  {
    id: "design",
    labelEn: "UI Design",
    labelZh: "UI 设计稿",
    descEn: "Multi-artboard interactive UI screens & prototypes",
    descZh: "多画板交互式界面设计与原型",
  },
  {
    id: "whiteboard",
    labelEn: "Whiteboard",
    labelZh: "无限白板",
    descEn: "Sticky notes, diagrams, flows & collaborative canvas",
    descZh: "便签、流程图与协作白板画布",
  },
  {
    id: "sheets",
    labelEn: "Spreadsheet",
    labelZh: "电子表格",
    descEn: "Excel-style formula spreadsheet with WASM engine & charts",
    descZh: "类 Excel 公式引擎与图表的电子表格",
  },
  {
    id: "data",
    labelEn: "Data Dashboard",
    labelZh: "数据看板",
    descEn: "Interactive analytics dashboard with D3 charts & filters",
    descZh: "支持 D3 图表与交互筛选的数据看板",
  },
  {
    id: "docs",
    labelEn: "Rich Doc",
    labelZh: "富文本文档",
    descEn: "Multi-tab ProseMirror document with suggestions & comments",
    descZh: "多标签富文本文档，支持修订建议与批注",
  },
  {
    id: "design-system",
    labelEn: "Design System",
    labelZh: "设计系统",
    descEn: "Shared color tokens, typography & UI components",
    descZh: "可复用的色彩变量、排版与组件规范",
  },
  {
    id: "motion",
    labelEn: "Motion",
    labelZh: "动态视频",
    descEn: "Timeline-based animated video & launch motion film",
    descZh: "时间轴动态视频与产品发布动画",
  },
  {
    id: "page",
    labelEn: "Interactive Page",
    labelZh: "交互网页",
    descEn: "Standalone interactive HTML/CSS/JS micro-app",
    descZh: "独立交互式 HTML/CSS/JS 微应用",
  },
] as const;

/**
 * Interactive Studio types offered in "Create" menus.
 * Excludes `"docs"` so users have a single canonical Document type (native Markdown Docs
 * with CLI, version history, public sharing, Cloud sync, and PDF/Word export); existing
 * `"docs"` artifacts still open and render normally via `OPEN_ARTIFACT_TYPES`.
 */
export const CREATABLE_OPEN_ARTIFACT_TYPES: readonly OpenArtifactTypeMeta[] =
  OPEN_ARTIFACT_TYPES.filter((t) => t.id !== "docs");

export function getOpenArtifactTypeMeta(type: string): OpenArtifactTypeMeta {
  return (
    OPEN_ARTIFACT_TYPES.find((t) => t.id === type) ?? {
      id: "page",
      labelEn: type,
      labelZh: type,
      descEn: "",
      descZh: "",
    }
  );
}

export interface OpenArtifactInfo {
  id: string;
  user_id: string;
  space_id?: string | null;
  terminal_id?: string | null;
  bot_id?: string | null;
  artifact_type: OpenArtifactType;
  title: string;
  tags?: string[];
  project_group?: string;
  pinned?: boolean;
  excerpt?: string;
  search_text?: string;
  created_at: number;
  updated_at: number;
  archived_at?: number | null;
}

export interface OpenArtifactFileEntry {
  path: string;
  size: number;
  hash: string;
  updated_at: number;
}

export interface OpenArtifactCommentThread {
  id: string;
  anchor: unknown;
  resolved: boolean;
  messages: Array<Record<string, unknown>>;
  created_at: number;
  updated_at: number;
}

export interface OpenArtifactHistoryEntry {
  id: string;
  rev: number;
  actor_name: string;
  note?: string | null;
  created_at: number;
}

export interface OpenArtifactFrameSession {
  token: string;
  artifact: OpenArtifactInfo;
  actor: { id: string; name: string };
  editor_url: string;
}

async function oaJson<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const token = getAuthToken();
  const baseUrl = getBaseUrl();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = isSecureConnection()
    ? await secureFetch(method, path, body !== undefined ? JSON.stringify(body) : undefined)
    : await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`${res.status}: ${errText || res.statusText}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export async function listOpenArtifacts(params?: {
  spaceId?: string | null;
  artifactType?: OpenArtifactType;
  terminalId?: string | null;
}): Promise<OpenArtifactInfo[]> {
  const qs = new URLSearchParams();
  if (params?.spaceId) qs.set("space_id", params.spaceId);
  if (params?.artifactType) qs.set("artifact_type", params.artifactType);
  if (params?.terminalId) qs.set("terminal_id", params.terminalId);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const resp = await oaJson<{ artifacts: OpenArtifactInfo[] }>(
    "GET",
    `/api/open-artifacts${suffix}`,
  );
  return resp.artifacts ?? [];
}

export async function createOpenArtifact(input: {
  artifact_type: OpenArtifactType;
  title: string;
  space_id?: string | null;
  terminal_id?: string | null;
  bot_id?: string | null;
  tags?: string[];
  project_group?: string;
  pinned?: boolean;
  files?: Record<string, string>;
}): Promise<OpenArtifactInfo> {
  const resp = await oaJson<{ artifact: OpenArtifactInfo }>(
    "POST",
    "/api/open-artifacts",
    input,
  );
  return resp.artifact;
}

export async function getOpenArtifact(id: string): Promise<{
  artifact: OpenArtifactInfo;
  files: OpenArtifactFileEntry[];
}> {
  return oaJson("GET", `/api/open-artifacts/${encodeURIComponent(id)}`);
}

export async function updateOpenArtifact(
  id: string,
  patch: {
    title?: string;
    space_id?: string | null;
    terminal_id?: string | null;
    bot_id?: string | null;
    archived?: boolean;
    tags?: string[];
    project_group?: string;
    pinned?: boolean;
  },
): Promise<OpenArtifactInfo> {
  const resp = await oaJson<{ artifact: OpenArtifactInfo }>(
    "PATCH",
    `/api/open-artifacts/${encodeURIComponent(id)}`,
    patch,
  );
  return resp.artifact;
}

export async function deleteOpenArtifact(id: string): Promise<void> {
  await oaJson("DELETE", `/api/open-artifacts/${encodeURIComponent(id)}`);
}

export async function issueOpenArtifactFrameToken(
  id: string,
): Promise<OpenArtifactFrameSession> {
  return oaJson(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/frame-token`,
    {},
  );
}

export async function listOpenArtifactFiles(
  id: string,
): Promise<OpenArtifactFileEntry[]> {
  const resp = await oaJson<{ files: OpenArtifactFileEntry[] }>(
    "GET",
    `/api/open-artifacts/${encodeURIComponent(id)}/files`,
  );
  return resp.files ?? [];
}

export async function readOpenArtifactFileBytes(
  id: string,
  relPath: string,
): Promise<{ bytes: Uint8Array; hash: string } | null> {
  const token = getAuthToken();
  const baseUrl = getBaseUrl();
  const path = `/api/open-artifacts/${encodeURIComponent(id)}/file?path=${encodeURIComponent(relPath)}`;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = isSecureConnection()
    ? await secureFetch("GET", path)
    : await fetch(`${baseUrl}${path}`, { method: "GET", headers });

  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  const buf = await res.arrayBuffer();
  const hash =
    res.headers.get("x-oa-hash") ??
    (res.headers.get("etag") ?? "").replace(/^"|"$/g, "");
  return { bytes: new Uint8Array(buf), hash };
}

/** An upload of the artifact (`/_blob/<id>` in its files). */
export async function readOpenArtifactBlob(
  id: string,
  blobId: string,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const token = getAuthToken();
  const path = `/api/open-artifacts/${encodeURIComponent(id)}/blobs/${encodeURIComponent(blobId)}`;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = isSecureConnection()
    ? await secureFetch("GET", path)
    : await fetch(`${getBaseUrl()}${path}`, { method: "GET", headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return {
    bytes: new Uint8Array(await res.arrayBuffer()),
    mime: res.headers.get("content-type") ?? "application/octet-stream",
  };
}

/**
 * Whether this Hub carries the editors: the one installed on a computer doesn't, and
 * answers their address with an empty 404. Only a file that is there may be read from here.
 */
export async function hubHasEditors(): Promise<boolean> {
  try {
    return (await fetch(`${getBaseUrl()}/oa-assets/support.js`, { method: "HEAD" })).ok;
  } catch {
    return false;
  }
}

export async function readOpenArtifactFileText(
  id: string,
  relPath: string,
): Promise<{ text: string; hash: string } | null> {
  const res = await readOpenArtifactFileBytes(id, relPath);
  if (!res) return null;
  return {
    text: new TextDecoder().decode(res.bytes),
    hash: res.hash,
  };
}

export async function publishOpenArtifactFiles(
  id: string,
  writes: Record<string, string>,
  deletes: string[] = [],
  note?: string,
  recordHistory = true,
): Promise<Record<string, string | null>> {
  const resp = await oaJson<{ hashes: Record<string, string | null> }>(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/publish`,
    {
      writes,
      deletes,
      note,
      record_history: recordHistory,
    },
  );
  return resp.hashes ?? {};
}

function toBase64(bytes: Uint8Array): string {
  let chars = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    chars += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(chars);
}

export async function uploadOpenArtifactBlob(
  id: string,
  bytes: Uint8Array,
  mimeType: string,
  frameToken?: string,
  /** Send it over the encrypted connection, which only carries text. */
  encrypted = false,
): Promise<{ id: string; url: string; size: number; mime: string }> {
  if (encrypted) {
    const mime = encodeURIComponent(mimeType || "application/octet-stream");
    const sent = await secureFetch(
      "POST",
      `/api/open-artifacts/${encodeURIComponent(id)}/blobs?base64_mime=${mime}`,
      toBase64(bytes),
    );
    if (!sent.ok) throw new Error(`${sent.status}: ${sent.statusText}`);
    return (await sent.json()) as { id: string; url: string; size: number; mime: string };
  }
  const token = getAuthToken();
  const baseUrl = getBaseUrl();
  const qs = frameToken ? `?oa_t=${encodeURIComponent(frameToken)}` : "";
  const path = `/api/open-artifacts/${encodeURIComponent(id)}/blobs${qs}`;
  const headers: Record<string, string> = {
    "Content-Type": mimeType || "application/octet-stream",
  };
  if (token && !isSecureConnection()) headers.Authorization = `Bearer ${token}`;

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: new Blob([copy.buffer], { type: mimeType || "application/octet-stream" }),
  });
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return (await res.json()) as { id: string; url: string; size: number; mime: string };
}

export async function oaDbGet(
  id: string,
  path: string,
): Promise<unknown> {
  const resp = await oaJson<{ data: unknown }>(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/db/get`,
    { path },
  );
  return resp.data ?? null;
}

export async function oaDbList(
  id: string,
  prefix?: string,
): Promise<Array<{ path: string; data: unknown }>> {
  const resp = await oaJson<{ documents: Array<{ path: string; data: unknown }> }>(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/db/list`,
    { prefix: prefix ?? null },
  );
  return resp.documents ?? [];
}

export async function oaDbWrite(
  id: string,
  writes: Array<{ op: string; path: string; data?: unknown }>,
): Promise<string[]> {
  const resp = await oaJson<{ paths: string[] }>(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/db/write`,
    { writes },
  );
  return resp.paths ?? [];
}

export async function listOpenArtifactComments(
  id: string,
): Promise<OpenArtifactCommentThread[]> {
  const resp = await oaJson<{ threads: OpenArtifactCommentThread[] }>(
    "GET",
    `/api/open-artifacts/${encodeURIComponent(id)}/comments`,
  );
  return resp.threads ?? [];
}

export async function createOpenArtifactComment(
  id: string,
  anchor: unknown,
  text: string,
): Promise<OpenArtifactCommentThread> {
  const resp = await oaJson<{ thread: OpenArtifactCommentThread }>(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/comments`,
    { anchor, text },
  );
  return resp.thread;
}

export async function replyOpenArtifactComment(
  id: string,
  cid: string,
  text: string,
): Promise<OpenArtifactCommentThread> {
  const resp = await oaJson<{ thread: OpenArtifactCommentThread }>(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/comments/${encodeURIComponent(cid)}/reply`,
    { text },
  );
  return resp.thread;
}

export async function updateOpenArtifactComment(
  id: string,
  cid: string,
  patch: { resolved?: boolean; anchor?: unknown; message_id?: string; text?: string },
): Promise<OpenArtifactCommentThread> {
  const resp = await oaJson<{ thread: OpenArtifactCommentThread }>(
    "PATCH",
    `/api/open-artifacts/${encodeURIComponent(id)}/comments/${encodeURIComponent(cid)}`,
    patch,
  );
  return resp.thread;
}

export async function deleteOpenArtifactComment(
  id: string,
  cid: string,
): Promise<void> {
  await oaJson(
    "DELETE",
    `/api/open-artifacts/${encodeURIComponent(id)}/comments/${encodeURIComponent(cid)}`,
  );
}

export async function sendOpenArtifactToAgent(
  id: string,
  text: string,
  terminalId?: string | null,
): Promise<{ ok: boolean; delivered: boolean; terminal_id: string }> {
  return oaJson(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/send-to-agent`,
    {
      text,
      terminal_id: terminalId ?? undefined,
    },
  );
}

export async function listOpenArtifactHistory(
  id: string,
): Promise<OpenArtifactHistoryEntry[]> {
  const resp = await oaJson<{ entries: OpenArtifactHistoryEntry[] }>(
    "GET",
    `/api/open-artifacts/${encodeURIComponent(id)}/history`,
  );
  return resp.entries ?? [];
}

export async function getOpenArtifactHistoryRev(
  id: string,
  rev: number,
): Promise<Record<string, string>> {
  const resp = await oaJson<{ files: Record<string, string> }>(
    "GET",
    `/api/open-artifacts/${encodeURIComponent(id)}/history/${rev}`,
  );
  return resp.files ?? {};
}

export async function restoreOpenArtifactHistoryRev(
  id: string,
  rev: number,
): Promise<void> {
  await oaJson(
    "POST",
    `/api/open-artifacts/${encodeURIComponent(id)}/history/${rev}/restore`,
    {},
  );
}
