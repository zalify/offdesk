import { hubPrefsStorage, subscribeHubPrefs } from "./hubPrefs";
import { create } from "zustand";
import { normalizeCompactAgentHandle } from "./agentHandle";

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
  /** Optional compact <=6-char ASCII handle override (synced immediately via OTA). */
  handle?: string | null;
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

// In the Hub's settings (lib/hubPrefs.ts): the same avatars on every device
function readInitialStorage(): Record<string, AgentAvatarPref> {
  try {
    const raw = hubPrefsStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, AgentAvatarPref>;
    }
  } catch {
    // Ignore storage read errors
  }
  return {};
}

interface AgentAvatarStoreState {
  prefs: Record<string, AgentAvatarPref>;
  setPref: (agentId: string, pref: AgentAvatarPref | null) => void;
}

export const useAgentAvatarStore = create<AgentAvatarStoreState>((set) => ({
  prefs: readInitialStorage(),
  setPref: (agentId, pref) =>
    set((state) => {
      const next: Record<string, AgentAvatarPref> = { ...state.prefs };
      const cleanEmoji = pref?.emoji?.trim() || null;
      const cleanColor =
        pref?.color && pref.color !== "default" ? pref.color : null;
      const cleanHandle = pref?.handle
        ? normalizeCompactAgentHandle(pref.handle) || null
        : null;
      if (!cleanEmoji && !cleanColor && !cleanHandle) {
        delete next[agentId];
      } else {
        next[agentId] = {
          ...(cleanEmoji ? { emoji: cleanEmoji } : {}),
          ...(cleanColor ? { color: cleanColor } : {}),
          ...(cleanHandle ? { handle: cleanHandle } : {}),
        };
      }
      hubPrefsStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return { prefs: next };
    }),
}));

// The Hub's copy can arrive after this store is made
subscribeHubPrefs((key) => {
  if (key === STORAGE_KEY) useAgentAvatarStore.setState({ prefs: readInitialStorage() });
});

export function subscribeAgentAvatars(listener: () => void): () => void {
  return useAgentAvatarStore.subscribe(listener);
}

export function getAgentAvatarsSnapshot(): Record<string, AgentAvatarPref> {
  return useAgentAvatarStore.getState().prefs;
}

export function getAgentAvatarPref(agentId: string): AgentAvatarPref | null {
  return useAgentAvatarStore.getState().prefs[agentId] ?? null;
}

export function setAgentAvatarPref(
  agentId: string,
  pref: AgentAvatarPref | null,
): void {
  useAgentAvatarStore.getState().setPref(agentId, pref);
}

export function useAgentAvatarPref(agentId: string): AgentAvatarPref | null {
  const subscribed = useAgentAvatarStore((state) => state.prefs[agentId] ?? null);
  return typeof window === "undefined"
    ? (useAgentAvatarStore.getState().prefs[agentId] ?? null)
    : subscribed;
}

export function resolveAgentAvatarColorClass(
  colorId?: AgentAvatarColorId | null,
): string {
  const found = AGENT_AVATAR_COLOR_PRESETS.find((c) => c.id === colorId);
  return found?.badgeClass ?? AGENT_AVATAR_COLOR_PRESETS[0].badgeClass;
}
