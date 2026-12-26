import React from "react";
import { stripOffdeskSystemTitlePrefix } from "@/lib/threadTitleAndRecap";

export type ConversationAgentBrand =
  | "claude"
  | "antigravity"
  | "codex"
  | "gemini"
  | "terminal";

const RUNTIME_NAMES: Record<ConversationAgentBrand, string | null> = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini",
  antigravity: "Antigravity",
  terminal: null,
};

/** What a conversation runs on: Claude Code. */
export function runtimeName(brand: ConversationAgentBrand, isZh: boolean): string {
  return RUNTIME_NAMES[brand] ?? (isZh ? "终端" : "Terminal");
}

const RAW_ENV_LAUNCH_RE = /^env(?:\s+[A-Z0-9_]+=\S+)+(?:\s+(.*))?$/i;
const RAW_CLI_LAUNCH_RE =
  /^(agy|claude|codex|gemini|antigravity|fish|zsh|bash|sh|node|python3?)(\s+|$)/i;
const RAW_CLI_FLAG_RE =
  /--conversation\b|--resume\b|--dangerously-skip-permissions\b/i;
const RAW_PATH_TITLE_RE =
  /^(~\/|\/[a-zA-Z0-9_.-]+\/|\.{1,2}\/|[A-Za-z]:\\)/;

/**
 * Returns true when a terminal title is just a raw CLI command launch,
 * CLI session flag, or bare filesystem path (e.g. `agy --conversation 4 ~/p/webmux`,
 * `~/p/webmux`, `/Users/me/repo`) rather than a human-meaningful conversation title.
 */
export function isRawCliOrPathTitle(raw?: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return (
    RAW_CLI_LAUNCH_RE.test(trimmed) ||
    RAW_CLI_FLAG_RE.test(trimmed) ||
    RAW_PATH_TITLE_RE.test(trimmed)
  );
}

/**
 * Strip leading Claude Code status/brand glyphs (e.g. `✳ `, `✴ `, `* `,
 * braille spinners `⠋ `) and raw `env OFFDESK_RUN_ID=...` launch wrappers
 * from a conversation title now that the colorful agent logo carries identity.
 */
export function cleanConversationTitle(title: string, fallback = ""): string {
  if (!title) return fallback;
  const trimmed = title.trim();
  const envMatch = RAW_ENV_LAUNCH_RE.exec(trimmed);
  if (envMatch) {
    const cmd = (envMatch[1] ?? "").trim();
    if (!cmd || /^(claude|codex|gemini|agy|antigravity)(\s+--.*)?$/i.test(cmd)) {
      return fallback;
    }
    if (fallback && isRawCliOrPathTitle(cmd)) {
      return fallback;
    }
    return cmd;
  }
  const cleaned = trimmed
    .replace(/^[\s✳✴✶✻✽✦✧*•\u2800-\u28FF]+/, "")
    .trim();
  if (!cleaned) return fallback || trimmed;
  const unwrapped = stripOffdeskSystemTitlePrefix(cleaned);
  if (!unwrapped) {
    // Pure system boilerplate (e.g. truncated "[Offdesk] 你是 Bot「...").
    // Never leak the raw system prefix back into the sidebar title.
    return fallback;
  }
  if (fallback && isRawCliOrPathTitle(unwrapped)) {
    return fallback;
  }
  return unwrapped;
}

/**
 * Infer which AI agent / CLI owns a conversation from its explicit `agentKind`
 * or its live terminal title prefix.
 */
export function resolveConversationAgent(input: {
  agentKind?: string | null;
  title?: string | null;
}): ConversationAgentBrand {
  const kind = (input.agentKind ?? "").trim().toLowerCase();
  const rawTitle = (input.title ?? "").trim();
  const envMatch = RAW_ENV_LAUNCH_RE.exec(rawTitle);
  const title = (envMatch?.[1] ?? rawTitle).trim();
  const lowerTitle = title.toLowerCase();

  if (kind.includes("claude")) return "claude";
  if (kind.includes("antigravity") || kind === "agy") return "antigravity";
  if (kind.includes("codex") || kind.includes("openai")) return "codex";
  if (kind.includes("gemini")) return "gemini";

  // Infer from live terminal title conventions when agentKind is generic ("terminal")
  if (/^agy(\b|\s|·|-)/i.test(title)) return "antigravity";
  if (/^codex(\b|\s|·|-)/i.test(title)) return "codex";
  if (/^gemini(\b|\s|·|-)/i.test(title)) return "gemini";
  if (
    /^claude(\b|\s|·|-)/i.test(title) ||
    /^[✳✴✶✻✽\u2800-\u28FF]/.test(title) ||
    /^\*\s+/.test(title)
  ) {
    return "claude";
  }

  if (lowerTitle.includes("antigravity")) return "antigravity";
  return "terminal";
}

export interface ConversationAgentLogoProps {
  agent: ConversationAgentBrand;
  size?: number;
  className?: string;
}

/**
 * Crisp 14px colorful brand icon for each supported agent / CLI.
 */
export function ConversationAgentLogo({
  agent,
  size = 14,
  className,
}: ConversationAgentLogoProps) {
  switch (agent) {
    case "claude":
      // Anthropic / Claude warm terracotta starburst (#D97757)
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
          style={{ flexShrink: 0 }}
        >
          <g stroke="#D97757" strokeWidth="1.55" strokeLinecap="round">
            <line x1="8" y1="1.8" x2="8" y2="14.2" />
            <line x1="1.8" y1="8" x2="14.2" y2="8" />
            <line x1="3.6" y1="3.6" x2="12.4" y2="12.4" />
            <line x1="12.4" y1="3.6" x2="3.6" y2="12.4" />
          </g>
          <circle cx="8" cy="8" r="2.1" fill="#D97757" />
        </svg>
      );

    case "antigravity":
      // Antigravity (agy) vibrant blue-violet-pink orbital spark
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
          style={{ flexShrink: 0 }}
        >
          <defs>
            <linearGradient
              id="odk-agy-grad"
              x1="2"
              y1="2"
              x2="14"
              y2="14"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#4285F4" />
              <stop offset="55%" stopColor="#8B5CF6" />
              <stop offset="100%" stopColor="#EC4899" />
            </linearGradient>
          </defs>
          <path
            d="M8 1.5C8.55 5.05 10.95 7.45 14.5 8C10.95 8.55 8.55 10.95 8 14.5C7.45 10.95 5.05 8.55 1.5 8C5.05 7.45 7.45 5.05 8 1.5Z"
            fill="url(#odk-agy-grad)"
          />
        </svg>
      );

    case "codex":
      // OpenAI / Codex emerald geometric hexagon knot (#10A37F)
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
          style={{ flexShrink: 0 }}
        >
          <rect
            x="2"
            y="2"
            width="12"
            height="12"
            rx="3.5"
            fill="#10A37F"
            fillOpacity="0.14"
            stroke="#10A37F"
            strokeWidth="1.4"
          />
          <path
            d="M6.2 6L4.5 8L6.2 10M9.8 6L11.5 8L9.8 10M8.6 5.2L7.4 10.8"
            stroke="#10A37F"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "gemini":
      // Gemini blue-to-indigo four-point star
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
          style={{ flexShrink: 0 }}
        >
          <defs>
            <linearGradient
              id="odk-gemini-grad"
              x1="2"
              y1="2"
              x2="14"
              y2="14"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#1A73E8" />
              <stop offset="100%" stopColor="#9B72CB" />
            </linearGradient>
          </defs>
          <path
            d="M8 1.8C8.4 5.2 10.8 7.6 14.2 8C10.8 8.4 8.4 10.8 8 14.2C7.6 10.8 5.2 8.4 1.8 8C5.2 7.6 7.6 5.2 8 1.8Z"
            fill="url(#odk-gemini-grad)"
          />
        </svg>
      );

    case "terminal":
    default:
      // Neutral slate terminal badge with crisp emerald prompt chevron
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
          style={{ flexShrink: 0 }}
        >
          <rect
            x="1.75"
            y="2.75"
            width="12.5"
            height="10.5"
            rx="2.5"
            fill="#64748B"
            fillOpacity="0.14"
            stroke="#64748B"
            strokeWidth="1.25"
          />
          <path
            d="M4.75 6.25L6.85 8L4.75 9.75"
            stroke="#10B981"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1="8.2"
            y1="9.75"
            x2="11.25"
            y2="9.75"
            stroke="#64748B"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}
