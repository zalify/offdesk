import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, Code2, Copy, Eye, Maximize2, Minimize2, PanelRight, X } from "lucide-react";
import { listMachines, readFile as apiReadFile } from "@/lib/api";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { useTheme } from "@/lib/theme";
import { previewMime } from "@/lib/htmlPreview";
import { describeFetchError } from "@/lib/fetchRemoteFile";
import {
  IMAGE_EXT_RE,
  parseArtifactSegments,
  parseRemoteFileHref,
  preprocessMarkdownMediaUrls,
} from "@/lib/artifactSegments";
import { linkifyInlineTagsInHtml } from "@/lib/draftTags";
import { isExternalNavigableUrl, openExternalUrl } from "@/lib/openExternalUrl";
import { useOpenDirectory } from "./OpenDirectoryContext";
import { DatabaseEmbed } from "./draftdb/DatabaseEmbed.web";

const remoteImageCache = new Map<string, string>();
const MACHINE_CACHE_TTL_MS = 30_000;

interface MachineLookupCache {
  fetchedAt: number;
  byKey: Map<string, string>;
  fallbackId: string | null;
}

let machineCache: MachineLookupCache | null = null;
let machineInflight: Promise<MachineLookupCache> | null = null;

function stripLocalSuffix(name: string): string {
  return name.toLowerCase().replace(/\.local$/i, "");
}

async function fetchMachineLookup(forceRefresh = false): Promise<MachineLookupCache> {
  const now = Date.now();
  if (!forceRefresh && machineCache && now - machineCache.fetchedAt < MACHINE_CACHE_TTL_MS && machineCache.byKey.size > 0) {
    return machineCache;
  }
  if (!machineInflight) {
    machineInflight = listMachines()
      .then((machines) => {
        const byKey = new Map<string, string>();
        for (const m of machines) {
          const idLow = m.id.toLowerCase();
          byKey.set(idLow, m.id);
          byKey.set(idLow.slice(0, 8), m.id);
          if (m.name) {
            const nameLow = m.name.toLowerCase();
            byKey.set(nameLow, m.id);
            byKey.set(stripLocalSuffix(nameLow), m.id);
          }
        }
        const fallbackId = machines[0]?.id ?? null;
        const entry: MachineLookupCache = { fetchedAt: Date.now(), byKey, fallbackId };
        if (machines.length > 0) machineCache = entry;
        return entry;
      })
      .catch(() => ({ fetchedAt: 0, byKey: new Map<string, string>(), fallbackId: null }))
      .finally(() => {
        machineInflight = null;
      });
  }
  return machineInflight;
}

function lookupHostInMap(map: Map<string, string>, host: string): string | null {
  const key = host.toLowerCase();
  if (map.has(key)) return map.get(key)!;
  const stripped = stripLocalSuffix(key);
  if (map.has(stripped)) return map.get(stripped)!;
  for (const [k, id] of map.entries()) {
    if (k.startsWith(key) || k.startsWith(stripped)) return id;
  }
  return null;
}

async function resolveMachineId(
  host: string | null,
  fallbackMachineId?: string | null,
): Promise<string | null> {
  if (!host) {
    if (fallbackMachineId) return fallbackMachineId;
    const cache = await fetchMachineLookup(false);
    return cache.fallbackId;
  }
  let cache = await fetchMachineLookup(false);
  let found = lookupHostInMap(cache.byKey, host);
  if (!found) {
    // Retry once with a fresh fetch in case a machine connected after initial load.
    cache = await fetchMachineLookup(true);
    found = lookupHostInMap(cache.byKey, host);
  }
  return found ?? fallbackMachineId ?? null;
}

function baseFileName(path: string): string {
  const clean = path.replace(/\/+$/, "");
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) || clean : clean;
}

type ImageLoadResult = { ok: true; dataUrl: string } | { ok: false; reason: string };

async function loadRemoteImageDataUrl(
  host: string | null,
  path: string,
  fallbackMachineId?: string | null,
): Promise<ImageLoadResult> {
  const machineId = await resolveMachineId(host, fallbackMachineId);
  if (!machineId) {
    return {
      ok: false,
      reason: host ? `machine "${host}" not found` : "no machine available",
    };
  }
  const cacheKey = `${machineId}:${path}`;
  const cached = remoteImageCache.get(cacheKey);
  if (cached) return { ok: true, dataUrl: cached };
  try {
    const file = await apiReadFile(machineId, path);
    const mime = previewMime(path, file.mime || "image/png");
    const dataUrl = `data:${mime};base64,${file.data_base64}`;
    if (remoteImageCache.size >= 48) {
      const oldest = remoteImageCache.keys().next().value;
      if (oldest !== undefined) remoteImageCache.delete(oldest);
    }
    remoteImageCache.set(cacheKey, dataUrl);
    return { ok: true, dataUrl };
  } catch (err) {
    return { ok: false, reason: describeFetchError(err, path) };
  }
}

export { parseArtifactSegments, parseRemoteFileHref, preprocessMarkdownMediaUrls } from "@/lib/artifactSegments";
export type { ArtifactSegment, ParsedFileHref } from "@/lib/artifactSegments";

const MARKDOWN_CSS = `
.odk-md { color: var(--odk-fg0); font-size: 13.5px; line-height: 1.65; word-break: break-word; }
.odk-md h1, .odk-md h2, .odk-md h3, .odk-md h4 {
  color: var(--odk-fg0); margin: 1.1em 0 0.5em; font-weight: 650; line-height: 1.3;
}
.odk-md h1 { font-size: 1.35em; border-bottom: 1px solid var(--odk-line); padding-bottom: 0.3em; }
.odk-md h2 { font-size: 1.18em; }
.odk-md h3 { font-size: 1.05em; }
.odk-md p { margin: 0.55em 0; }
.odk-md ul, .odk-md ol { margin: 0.5em 0; padding-left: 1.4em; }
.odk-md li { margin: 0.2em 0; }
.odk-md blockquote {
  margin: 0.7em 0; padding: 0.5em 0.85em;
  border-left: 3px solid var(--odk-accent);
  background: var(--odk-bg1); color: var(--odk-fg2); border-radius: 0 6px 6px 0;
  max-width: 100%; overflow-wrap: anywhere; box-sizing: border-box;
}
.odk-md blockquote p:first-child { margin-top: 0; }
.odk-md blockquote p:last-child { margin-bottom: 0; }
.odk-md code {
  font-family: var(--font-mono); font-size: 0.88em;
  padding: 0.12em 0.36em; border-radius: 4px;
  background: var(--odk-bg2); color: var(--odk-fg0);
  word-break: break-word; overflow-wrap: anywhere;
  box-decoration-break: clone; -webkit-box-decoration-break: clone;
}
.odk-md pre {
  margin: 0.7em 0; padding: 10px 12px; border-radius: 8px;
  background: var(--odk-bg0); border: 1px solid var(--odk-line);
  overflow-x: auto;
}
.odk-md pre code {
  padding: 0; background: transparent; font-size: 12.5px; line-height: 1.5;
  word-break: normal; overflow-wrap: normal;
}
.odk-md .odk-table-wrap { overflow-x: auto; margin: 0.75em 0; border-radius: 8px; border: 1px solid var(--odk-line); }
.odk-md table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.odk-md th, .odk-md td {
  padding: 7px 10px; text-align: left;
  border-bottom: 1px solid var(--odk-line); border-right: 1px solid var(--odk-line);
}
.odk-md th:last-child, .odk-md td:last-child { border-right: none; }
.odk-md tr:last-child td { border-bottom: none; }
.odk-md th { background: var(--odk-bg2); font-weight: 600; color: var(--odk-fg0); white-space: nowrap; }
.odk-md tr:nth-child(even) td { background: rgba(128, 128, 128, 0.04); }
.odk-md a { color: var(--odk-accent); text-decoration: underline; cursor: pointer; }
.odk-md img {
  display: block; max-width: 100%; max-height: 420px; width: auto; height: auto;
  margin: 8px 0; border-radius: 8px; border: 1px solid var(--odk-line);
  background: repeating-conic-gradient(rgba(128,128,128,0.12) 0% 25%, rgba(128,128,128,0.22) 0% 50%) 50% / 16px 16px;
  cursor: zoom-in;
}
.odk-md svg { max-width: 100%; height: auto; display: inline-block; vertical-align: middle; }
.odk-md .odk-inline-img-wrap { margin: 6px 0 10px; }
.odk-md .odk-inline-img-loading,
.odk-md .odk-inline-img-error {
  display: inline-flex; align-items: center; gap: 6px;
  font-family: var(--font-display); font-size: 11.5px;
  padding: 5px 9px; border-radius: 6px; margin: 4px 0;
  border: 1px dashed var(--odk-line); color: var(--odk-fg2);
  background: var(--odk-bg1);
}
.odk-md .odk-inline-img-error {
  border-color: var(--odk-err); color: var(--odk-err);
}
.odk-md hr { border: none; border-top: 1px solid var(--odk-line); margin: 1em 0; }
.odk-md .odk-inline-tag {
  display: inline-block;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--odk-accent-soft);
  color: var(--odk-accent);
  font-family: var(--font-display);
  font-size: 0.88em;
  line-height: 1.45;
  cursor: pointer;
  transition: filter 100ms ease;
}
.odk-md .odk-inline-tag:hover { filter: brightness(1.15); }
.odk-md--compact { font-size: 13px; line-height: 1.55; }
.odk-md--compact p { margin: 0.28em 0; }
.odk-md--compact p:first-child { margin-top: 0; }
.odk-md--compact p:last-child { margin-bottom: 0; }
.odk-md--compact ul, .odk-md--compact ol { margin: 0.25em 0; padding-left: 1.25em; }
.odk-md--compact li { margin: 0.1em 0; }
.odk-md--compact h1, .odk-md--compact h2, .odk-md--compact h3, .odk-md--compact h4 {
  margin: 0.4em 0 0.2em; font-size: 1.05em; border-bottom: none; padding-bottom: 0;
}
.odk-md--compact pre { margin: 0.35em 0; padding: 6px 8px; }
.odk-md--compact blockquote { margin: 0.35em 0; padding: 0.25em 0.65em; }
.odk-md--compact img { max-height: 160px; margin: 4px 0; }
.odk-mmd-svg svg { max-width: 100%; height: auto; display: block; }
`;

const MarkdownSegmentView = memo(function MarkdownSegmentView({
  text,
  compact = false,
  fallbackMachineId = null,
  onZoomImage,
  onSelectTag,
  noTags = false,
}: {
  text: string;
  compact?: boolean;
  noTags?: boolean;
  fallbackMachineId?: string | null;
  onZoomImage?: (src: string, alt: string) => void;
  onSelectTag?: (tag: string) => void;
}) {
  const [html, setHtml] = useState<string>("");
  const containerRef = useRef<HTMLDivElement>(null);
  const openDirectory = useOpenDirectory();
  // Keep a stable object identity across parent re-renders so React 19 does not
  // reset DOM nodes, scroll positions, or hydrated remote images.
  const htmlMarkup = useMemo(() => ({ __html: html }), [html]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { marked } = await import("marked");
      const prepared = preprocessMarkdownMediaUrls(text);
      const raw = marked.parse(prepared, { async: false, gfm: true, breaks: true }) as string;
      const wrapped = raw
        .replace(/<table/g, '<div class="odk-table-wrap"><table')
        .replace(/<\/table>/g, "</table></div>");
      const tagged = noTags ? wrapped : linkifyInlineTagsInHtml(wrapped);
      if (!cancelled) setHtml(tagged);
    })();
    return () => {
      cancelled = true;
    };
  }, [text, noTags]);

  // Hydrate local/remote machine <img> tags (`file://`, `file:///`, `/abs`, `~/`)
  // AND auto-preview image links inline, plus set no-referrer on external images.
  useEffect(() => {
    const root = containerRef.current;
    if (!root || !html) return;
    let cancelled = false;

    const showImageError = (anchorEl: HTMLElement, filename: string, reason: string) => {
      const badge = document.createElement("span");
      badge.className = "odk-inline-img-error";
      badge.dataset.testid = "note-image-error";
      badge.textContent = `Image unavailable (${filename}): ${reason}`;
      anchorEl.replaceWith(badge);
    };

    // 1. Direct Markdown / HTML images: ![alt](file://...), ![alt](/abs/path.png), ![alt](https://...)
    const imgs = Array.from(root.querySelectorAll<HTMLImageElement>("img"));
    for (const img of imgs) {
      if (img.dataset.odkHydrated) continue;
      const rawSrc = img.getAttribute("src") ?? "";
      const parsed = parseRemoteFileHref(rawSrc, { allowBarePath: true });
      if (parsed) {
        img.dataset.odkHydrated = "1";
        const filename = baseFileName(parsed.path);
        const placeholder = document.createElement("span");
        placeholder.className = "odk-inline-img-loading";
        placeholder.textContent = `Loading ${filename}…`;
        img.style.display = "none";
        img.removeAttribute("src");
        img.insertAdjacentElement("afterend", placeholder);

        void loadRemoteImageDataUrl(parsed.host, parsed.path, fallbackMachineId).then((res) => {
          if (cancelled) return;
          if (res.ok) {
            img.src = res.dataUrl;
            img.style.display = "";
            placeholder.remove();
          } else {
            img.remove();
            showImageError(placeholder, filename, res.reason);
          }
        });
      } else if (/^https?:\/\//i.test(rawSrc)) {
        img.dataset.odkHydrated = "1";
        img.referrerPolicy = "no-referrer";
        img.addEventListener(
          "error",
          () => {
            if (cancelled) return;
            showImageError(img, img.alt || baseFileName(rawSrc), "failed to load external image");
          },
          { once: true },
        );
      }
    }

    // 2. Markdown links pointing to local/remote image files: [name.png](file://...) or [name.png](/abs/name.png)
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]"));
    for (const link of links) {
      const href = link.getAttribute("href") ?? "";
      const parsed = parseRemoteFileHref(href, { allowBarePath: true });
      if (!parsed || !IMAGE_EXT_RE.test(parsed.path)) continue;
      if (link.dataset.odkPreviewAttached) continue;
      link.dataset.odkPreviewAttached = "1";

      const filename = baseFileName(parsed.path);
      const wrap = document.createElement("div");
      wrap.className = "odk-inline-img-wrap";
      const status = document.createElement("span");
      status.className = "odk-inline-img-loading";
      status.textContent = `Loading ${filename}…`;
      wrap.appendChild(status);
      link.insertAdjacentElement("afterend", wrap);

      void loadRemoteImageDataUrl(parsed.host, parsed.path, fallbackMachineId).then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          showImageError(status, filename, res.reason);
          return;
        }
        const img = document.createElement("img");
        img.src = res.dataUrl;
        img.alt = link.textContent || filename;
        wrap.innerHTML = "";
        wrap.appendChild(img);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [html, fallbackMachineId]);

  return (
    <div
      ref={containerRef}
      className={compact ? "odk-md odk-md--compact" : "odk-md"}
      onClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const inlineTag = target.closest(".odk-inline-tag") as HTMLElement | null;
        if (inlineTag && onSelectTag) {
          const tag = inlineTag.dataset.tag;
          if (tag) {
            e.preventDefault();
            e.stopPropagation();
            onSelectTag(tag);
            return;
          }
        }
        const img = target.closest("img") as HTMLImageElement | null;
        if (img && img.src && onZoomImage) {
          e.preventDefault();
          e.stopPropagation();
          onZoomImage(img.src, img.alt || "image");
          return;
        }
        const link = target.closest("a") as HTMLAnchorElement | null;
        if (!link) return;
        const href = link.getAttribute("href") ?? "";
        const parsed = parseRemoteFileHref(href, { allowBarePath: true });
        if (parsed) {
          e.preventDefault();
          e.stopPropagation();
          if (openDirectory) {
            void resolveMachineId(parsed.host, fallbackMachineId).then((machineId) => {
              if (machineId) openDirectory(machineId, parsed.path);
            });
          }
          return;
        }
        if (isExternalNavigableUrl(href)) {
          e.preventDefault();
          e.stopPropagation();
          openExternalUrl(href);
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const target = e.target as HTMLElement | null;
        const inlineTag = target?.closest(".odk-inline-tag") as HTMLElement | null;
        if (inlineTag && onSelectTag && inlineTag.dataset.tag) {
          e.preventDefault();
          e.stopPropagation();
          onSelectTag(inlineTag.dataset.tag);
        }
      }}
      style={
        {
          "--odk-fg0": colors.fg0,
          "--odk-fg2": colors.fg2,
          "--odk-bg0": colors.bg0,
          "--odk-bg1": colors.bg1,
          "--odk-bg2": colors.bg2,
          "--odk-line": colors.lineSoft,
          "--odk-err": colors.err,
          "--odk-accent": colors.accent,
          "--odk-accent-soft": colorAlpha.accentSoft,
        } as React.CSSProperties
      }
      dangerouslySetInnerHTML={htmlMarkup}
    />
  );
});

interface MermaidRuntime {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
}

const MERMAID_CDN_URLS = [
  "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs",
  "https://unpkg.com/mermaid@11/dist/mermaid.esm.min.mjs",
] as const;

let mermaidLoadPromise: Promise<MermaidRuntime> | null = null;
let lastMermaidScheme: "light" | "dark" | null = null;

/**
 * Load Mermaid on demand from an external ESM CDN instead of bundling its
 * ~6.3 MB dependency graph (cytoscape, katex, d3, elkjs, etc.) into the OTA
 * Web UI bundle. Falls back gracefully to source view when offline.
 */
function loadExternalMermaid(): Promise<MermaidRuntime> {
  if (mermaidLoadPromise) return mermaidLoadPromise;
  const runtimeImport = new Function("u", "return import(u)") as (
    url: string,
  ) => Promise<{ default?: MermaidRuntime } & Partial<MermaidRuntime>>;

  mermaidLoadPromise = (async () => {
    let lastErr: unknown = null;
    for (const url of MERMAID_CDN_URLS) {
      try {
        const mod = await runtimeImport(url);
        const api = (mod.default ?? mod) as MermaidRuntime | undefined;
        if (api && typeof api.initialize === "function" && typeof api.render === "function") {
          return api;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    mermaidLoadPromise = null;
    throw lastErr instanceof Error
      ? lastErr
      : new Error("Failed to load Mermaid runtime");
  })();

  return mermaidLoadPromise;
}

const MermaidArtifactCard = memo(function MermaidArtifactCard({
  code,
  onZoomSvg,
  onOpenStage,
}: {
  code: string;
  onZoomSvg?: (svg: string) => void;
  onOpenStage?: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const svgMarkup = useMemo(() => (svg ? { __html: svg } : undefined), [svg]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = await loadExternalMermaid();
        if (lastMermaidScheme !== resolvedTheme) {
          mermaid.initialize({
            startOnLoad: false,
            theme: resolvedTheme === "light" ? "default" : "dark",
            securityLevel: "strict",
            fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          });
          lastMermaidScheme = resolvedTheme;
        }
        const rendered = await mermaid.render(`odk_mmd_${rawId}_${Date.now()}`, code);
        if (!cancelled) {
          setSvg(rendered.svg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setSvg(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, rawId, resolvedTheme]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      data-testid="draft-artifact-mermaid"
      data-mermaid-theme={resolvedTheme}
      style={{
        borderRadius: 8,
        border: `1px solid ${colors.line}`,
        background: colors.bg0,
        overflow: "hidden",
        margin: "8px 0",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 10px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          background: colors.bg2,
          fontSize: rem(11.5),
          color: colors.fg2,
        }}
      >
        <span style={{ fontWeight: 600, color: colors.accent }}>mermaid</span>
        <div style={{ flex: 1 }} />
        {onOpenStage && (
          <button
            type="button"
            data-testid="draft-artifact-stage-btn"
            title="Open in Artifact Stage"
            aria-label="Open in Artifact Stage"
            onClick={onOpenStage}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "2px 7px",
              borderRadius: 4,
              border: `1px solid ${colorAlpha.accentLine}`,
              background: colorAlpha.accentSoft,
              color: colors.accent,
              fontSize: rem(11),
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            <PanelRight size={11} />
            Stage
          </button>
        )}
        {svg && onZoomSvg && (
          <button
            type="button"
            title="Zoom diagram"
            aria-label="Zoom diagram"
            onClick={() => onZoomSvg(svg)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "2px 7px",
              borderRadius: 4,
              border: `1px solid ${colors.lineSoft}`,
              background: colors.bg1,
              color: colors.fg1,
              fontSize: rem(11),
              cursor: "pointer",
            }}
          >
            <Maximize2 size={11} />
            Zoom
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowSource((v) => !v)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "2px 7px",
            borderRadius: 4,
            border: `1px solid ${colors.lineSoft}`,
            background: colors.bg1,
            color: colors.fg1,
            fontSize: rem(11),
            cursor: "pointer",
          }}
        >
          {showSource ? <Eye size={11} /> : <Code2 size={11} />}
          {showSource ? "Diagram" : "Code"}
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "2px 7px",
            borderRadius: 4,
            border: `1px solid ${colors.lineSoft}`,
            background: colors.bg1,
            color: copied ? colors.ok : colors.fg1,
            fontSize: rem(11),
            cursor: "pointer",
          }}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {showSource || error ? (
        <div style={{ padding: 10 }}>
          {error && (
            <div style={{ color: colors.err, fontSize: rem(11.5), marginBottom: 6 }}>
              Diagram error: {error}
            </div>
          )}
          <pre
            style={{
              margin: 0,
              fontFamily: "var(--font-mono)",
              fontSize: rem(12),
              color: colors.fg1,
              overflowX: "auto",
              whiteSpace: "pre",
            }}
          >
            {code}
          </pre>
        </div>
      ) : svgMarkup ? (
        <div
          className="odk-mmd-svg"
          onClick={() => {
            if (svg && onZoomSvg) onZoomSvg(svg);
          }}
          style={{
            padding: 12,
            overflowX: "auto",
            display: "flex",
            justifyContent: "center",
            cursor: onZoomSvg ? "zoom-in" : undefined,
          }}
          dangerouslySetInnerHTML={svgMarkup}
        />
      ) : (
        <div style={{ padding: 14, color: colors.fg2, fontSize: rem(12) }}>
          Rendering diagram…
        </div>
      )}
    </div>
  );
});

const SandboxedArtifactCard = memo(function SandboxedArtifactCard({
  kind,
  code,
  onOpenStage,
}: {
  kind: "svg" | "html";
  code: string;
  onOpenStage?: () => void;
}) {
  const { definition } = useTheme();
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const bg = definition.ui.bg0;
  const fg = definition.ui.fg0;

  const srcDoc = useMemo(() => {
    if (kind === "svg") {
      // `svg:not([width]) { width: 100%; }` prevents viewBox-only SVGs from
      // collapsing to 0x0 inside a flexbox container, while keeping small icons
      // with explicit `width` attributes at their intended crisp size.
      return `<!doctype html><html><head><meta charset="utf-8"><style>
        html, body { margin: 0; padding: 12px; background: ${bg}; color: ${fg}; display: flex; justify-content: center; align-items: center; min-height: calc(100vh - 24px); box-sizing: border-box; }
        svg { max-width: 100%; max-height: calc(100vh - 24px); height: auto; display: block; }
        svg:not([width]) { width: 100%; }
      </style></head><body>${code}</body></html>`;
    }
    if (/^<!doctype\s+html|^<html[\s>]/i.test(code)) {
      return code;
    }
    return `<!doctype html><html><head><meta charset="utf-8"><style>
      body { margin: 12px; background: ${bg}; color: ${fg}; font-family: system-ui, -apple-system, sans-serif; }
    </style></head><body>${code}</body></html>`;
  }, [kind, code, bg, fg]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      data-testid={`draft-artifact-${kind}`}
      style={{
        borderRadius: 8,
        border: `1px solid ${colors.line}`,
        background: colors.bg0,
        overflow: "hidden",
        margin: "8px 0",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 10px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          background: colors.bg2,
          fontSize: rem(11.5),
          color: colors.fg2,
        }}
      >
        <span
          style={{
            fontWeight: 600,
            color: colors.accent,
            padding: "1px 6px",
            borderRadius: 4,
            background: colorAlpha.accentSoft,
          }}
        >
          {kind.toUpperCase()}
        </span>
        <div style={{ flex: 1 }} />
        {onOpenStage && (
          <button
            type="button"
            data-testid="draft-artifact-stage-btn"
            title="Open in Artifact Stage"
            aria-label="Open in Artifact Stage"
            onClick={onOpenStage}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "2px 7px",
              borderRadius: 4,
              border: `1px solid ${colorAlpha.accentLine}`,
              background: colorAlpha.accentSoft,
              color: colors.accent,
              fontSize: rem(11),
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            <PanelRight size={11} />
            Stage
          </button>
        )}
        {!showSource && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "2px 7px",
              borderRadius: 4,
              border: `1px solid ${colors.lineSoft}`,
              background: colors.bg1,
              color: colors.fg1,
              fontSize: rem(11),
              cursor: "pointer",
            }}
          >
            {expanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
            {expanded ? "Compact" : "Tall"}
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowSource((v) => !v)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "2px 7px",
            borderRadius: 4,
            border: `1px solid ${colors.lineSoft}`,
            background: colors.bg1,
            color: colors.fg1,
            fontSize: rem(11),
            cursor: "pointer",
          }}
        >
          {showSource ? <Eye size={11} /> : <Code2 size={11} />}
          {showSource ? "Preview" : "Source"}
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "2px 7px",
            borderRadius: 4,
            border: `1px solid ${colors.lineSoft}`,
            background: colors.bg1,
            color: copied ? colors.ok : colors.fg1,
            fontSize: rem(11),
            cursor: "pointer",
          }}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {showSource ? (
        <pre
          style={{
            margin: 0,
            padding: 10,
            fontFamily: "var(--font-mono)",
            fontSize: rem(12),
            color: colors.fg1,
            overflowX: "auto",
            whiteSpace: "pre",
          }}
        >
          {code}
        </pre>
      ) : (
        <iframe
          title={`${kind} artifact preview`}
          sandbox={kind === "html" ? "allow-scripts" : ""}
          srcDoc={srcDoc}
          style={{
            width: "100%",
            height: expanded ? 560 : kind === "html" ? 360 : 260,
            border: "none",
            display: "block",
            background: bg,
          }}
        />
      )}
    </div>
  );
});

function ZoomModal({
  zoomed,
  onClose,
}: {
  zoomed: { kind: "img"; src: string; alt: string } | { kind: "svg"; svg: string };
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 200,
        background: "rgba(0,0,0,0.82)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        cursor: "zoom-out",
      }}
    >
      <button
        type="button"
        aria-label="Close preview"
        onClick={onClose}
        style={{
          position: "fixed",
          top: 16,
          right: 16,
          width: 32,
          height: 32,
          borderRadius: 999,
          border: `1px solid ${colors.line}`,
          background: colors.bg1,
          color: colors.fg0,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
        }}
      >
        <X size={16} />
      </button>
      {zoomed.kind === "img" ? (
        <>
          <img
            src={zoomed.src}
            alt={zoomed.alt}
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "94vw",
              maxHeight: "88vh",
              objectFit: "contain",
              borderRadius: 8,
              border: `1px solid ${colors.line}`,
              background:
                "repeating-conic-gradient(#1f2127 0% 25%, #2a2d36 0% 50%) 50% / 20px 20px",
              cursor: "default",
            }}
          />
          <div style={{ marginTop: 10, fontSize: rem(12), color: "#d1d5db" }}>
            {zoomed.alt}
          </div>
        </>
      ) : (
        <div
          className="odk-mmd-svg"
          onClick={(e) => e.stopPropagation()}
          style={{
            maxWidth: "94vw",
            maxHeight: "88vh",
            overflow: "auto",
            padding: 20,
            borderRadius: 10,
            background: colors.bg0,
            border: `1px solid ${colors.line}`,
            cursor: "default",
          }}
          dangerouslySetInnerHTML={{ __html: zoomed.svg }}
        />
      )}
    </div>
  );
}

/** Compact formatted markdown renderer for flomo short note cards (with image hydration + zoom). */
export const CompactMemoMarkdown = memo(function CompactMemoMarkdown({
  content,
  sourceMachineId,
  activeMachineId,
  onSelectTag,
}: {
  content: string;
  sourceMachineId?: string | null;
  activeMachineId?: string | null;
  onSelectTag?: (tag: string) => void;
}) {
  const [zoomed, setZoomed] = useState<{ kind: "img"; src: string; alt: string } | null>(null);
  const handleZoomImage = useCallback((src: string, alt: string) => {
    setZoomed({ kind: "img", src, alt });
  }, []);
  const fallbackMachineId = sourceMachineId || activeMachineId || null;

  return (
    <div>
      <style>{MARKDOWN_CSS}</style>
      <MarkdownSegmentView
        text={content}
        compact
        fallbackMachineId={fallbackMachineId}
        onZoomImage={handleZoomImage}
        onSelectTag={onSelectTag}
      />
      {zoomed && <ZoomModal zoomed={zoomed} onClose={() => setZoomed(null)} />}
    </div>
  );
});

export function DraftArtifactPreview({
  content,
  projectGroup,
  sourceMachineId,
  activeMachineId,
  compact = false,
  onOpenDatabase,
  onOpenStage,
  onSelectTag,
  noTags = false,
}: {
  content: string;
  /** Leave `#12` and `#tag` as plain text (chat prose, where `#3` is a ledger number). */
  noTags?: boolean;
  /** The note's project group: database names resolve here first. */
  projectGroup?: string;
  /** Originating machine id of the note (used for `file:///path` & `/abs/path` images). */
  sourceMachineId?: string | null;
  /** Active machine fallback for hostless local image paths. */
  activeMachineId?: string | null;
  compact?: boolean;
  /** Opens a database (and optionally a view) in full view. */
  onOpenDatabase?: (databaseId: string, viewId?: string) => void;
  /** Opens this note's primary artifact in the live Artifact Stage. */
  onOpenStage?: () => void;
  /** Clicking an inline `#tag/subtag` pill in markdown filters the stream. */
  onSelectTag?: (tag: string) => void;
}) {
  const segments = useMemo(() => parseArtifactSegments(content), [content]);
  const [zoomed, setZoomed] = useState<
    { kind: "img"; src: string; alt: string } | { kind: "svg"; svg: string } | null
  >(null);
  const handleZoomImage = useCallback((src: string, alt: string) => {
    setZoomed({ kind: "img", src, alt });
  }, []);
  const handleZoomSvg = useCallback((svg: string) => {
    setZoomed({ kind: "svg", svg });
  }, []);

  const fallbackMachineId = sourceMachineId || activeMachineId || null;

  if (segments.length === 0) {
    return (
      <div style={{ color: colors.fg2, fontSize: rem(13), padding: 12 }}>
        (empty note)
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <style>{MARKDOWN_CSS}</style>
      {segments.map((seg, idx) => {
        switch (seg.kind) {
          case "markdown":
            return (
              <MarkdownSegmentView
                key={idx}
                text={seg.text}
                fallbackMachineId={fallbackMachineId}
                onZoomImage={handleZoomImage}
                onSelectTag={onSelectTag}
                noTags={noTags}
              />
            );
          case "mermaid":
            return (
              <MermaidArtifactCard
                key={idx}
                code={seg.code}
                onZoomSvg={handleZoomSvg}
                onOpenStage={onOpenStage}
              />
            );
          case "svg":
            return (
              <SandboxedArtifactCard
                key={idx}
                kind="svg"
                code={seg.code}
                onOpenStage={onOpenStage}
              />
            );
          case "html":
            return (
              <SandboxedArtifactCard
                key={idx}
                kind="html"
                code={seg.code}
                onOpenStage={onOpenStage}
              />
            );
          case "database":
            return (
              <DatabaseEmbed
                key={idx}
                database={seg.database}
                view={seg.view}
                projectGroup={projectGroup}
                compact={compact}
                onOpenDatabase={onOpenDatabase}
              />
            );
        }
      })}
      {zoomed && <ZoomModal zoomed={zoomed} onClose={() => setZoomed(null)} />}
    </div>
  );
}
