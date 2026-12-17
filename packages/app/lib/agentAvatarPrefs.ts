import { useSyncExternalStore } from "react";

export type AgentAvatarColorId =
  | "default"
  | "blue"
  | "emerald"
  | "violet"
  | "amber"
  | "rose"
  | "cyan"
  | "slate";

export interface AgentAvatarPref {
  emoji?: string | null;
  color?: AgentAvatarColorId | null;
}

export const AGENT_AVATAR_EMOJI_PRESETS = [
  "🤖",
  "🧑‍💻",
  "🎨",
  "📈",
  "✍️",
  "🔍",
  "🚀",
  "🛡️",
  "🧠",
  "⚡",
  "🎯",
  "💼",
] as const;

export const AGENT_AVATAR_COLOR_PRESETS: ReadonlyArray<{
  id: AgentAvatarColorId;
  labelZh: string;
  labelEn: string;
  swatchClass: string;
  badgeClass: string;
}> = [
  {
    id: "default",
    labelZh: "默认",
    labelEn: "Default",
    swatchClass: "bg-foreground",
    badgeClass: "border-border-outline bg-background-secondary text-foreground",
  },
  {
    id: "blue",
    labelZh: "蓝色",
    labelEn: "Blue",
    swatchClass: "bg-blue-600",
    badgeClass:
      "border-blue-500/30 bg-blue-500/12 text-blue-700 dark:text-blue-300",
  },
  {
    id: "emerald",
    labelZh: "翠绿",
    labelEn: "Emerald",
    swatchClass: "bg-emerald-600",
    badgeClass:
      "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
  {
    id: "violet",
    labelZh: "紫罗兰",
    labelEn: "Violet",
    swatchClass: "bg-violet-600",
    badgeClass:
      "border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300",
  },
  {
    id: "amber",
    labelZh: "琥珀",
    labelEn: "Amber",
    swatchClass: "bg-amber-500",
    badgeClass:
      "border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
  },
  {
    id: "rose",
    labelZh: "玫瑰红",
    labelEn: "Rose",
    swatchClass: "bg-rose-600",
    badgeClass:
      "border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300",
  },
  {
    id: "cyan",
    labelZh: "青色",
    labelEn: "Cyan",
    swatchClass: "bg-cyan-600",
    badgeClass:
      "border-cyan-500/30 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
  },
  {
    id: "slate",
    labelZh: "石墨灰",
    labelEn: "Slate",
    swatchClass: "bg-slate-600",
    badgeClass:
      "border-slate-500/30 bg-slate-500/12 text-slate-700 dark:text-slate-300",
  },
];

const STORAGE_KEY = "odk:agent-avatars:v1";
const EMPTY_MAP: Record<string, AgentAvatarPref> = {};

let cachedMap: Record<string, AgentAvatarPref> | null = null;
const listeners = new Set<() => void>();

function readStorage(): Record<string, AgentAvatarPref> {
  if (cachedMap !== null) return cachedMap;
  if (typeof window === "undefined") return EMPTY_MAP;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedMap = {};
      return cachedMap;
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      cachedMap = parsed as Record<string, AgentAvatarPref>;
      return cachedMap;
    }
  } catch {
    // Ignore storage read errors
  }
  cachedMap = {};
  return cachedMap;
}

function emit(): void {
  for (const fn of listeners) fn();
}

export function subscribeAgentAvatars(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAgentAvatarsSnapshot(): Record<string, AgentAvatarPref> {
  return readStorage();
}

export function getAgentAvatarPref(agentId: string): AgentAvatarPref | null {
  return readStorage()[agentId] ?? null;
}

export function setAgentAvatarPref(
  agentId: string,
  pref: AgentAvatarPref | null,
): void {
  const prev = readStorage();
  const next: Record<string, AgentAvatarPref> = { ...prev };
  const cleanEmoji = pref?.emoji?.trim() || null;
  const cleanColor =
    pref?.color && pref.color !== "default" ? pref.color : null;
  if (!cleanEmoji && !cleanColor) {
    delete next[agentId];
  } else {
    next[agentId] = {
      ...(cleanEmoji ? { emoji: cleanEmoji } : {}),
      ...(cleanColor ? { color: cleanColor } : {}),
    };
  }
  cachedMap = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota/storage errors
    }
  }
  emit();
}

export function useAgentAvatarPref(agentId: string): AgentAvatarPref | null {
  const map = useSyncExternalStore(
    subscribeAgentAvatars,
    getAgentAvatarsSnapshot,
    getAgentAvatarsSnapshot,
  );
  return map[agentId] ?? null;
}

export function resolveAgentAvatarColorClass(
  colorId?: AgentAvatarColorId | null,
): string {
  const found = AGENT_AVATAR_COLOR_PRESETS.find((c) => c.id === colorId);
  return found?.badgeClass ?? AGENT_AVATAR_COLOR_PRESETS[0].badgeClass;
}
