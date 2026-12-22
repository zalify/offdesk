// What Offdesk's agents call the person (OFF-185). One per Hub user, kept in the
// Hub's per-user settings so every device shows the same name; the Hub writes it
// into each Bot's dossier and the SessionStart context of every Offdesk terminal.

import { useQuery } from "@tanstack/react-query";
import {
  getOnboarding,
  getSettings,
  markOnboardingTipSeen,
  updateSettings,
  type HubOnboarding,
} from "./api";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

export const PREFERRED_NAME_SETTING = "preferred_name";
/** The Hub's limit, in characters. */
export const MAX_PREFERRED_NAME = 32;
/** The first-run question, once answered or skipped, is a seen onboarding tip. */
export const PREFERRED_NAME_TIP = "preferred-name";

/** One line, trimmed, inner whitespace collapsed, as the Hub stores it. */
export function cleanPreferredName(raw: string): string {
  return raw.split(/\s+/).filter(Boolean).join(" ");
}

/** The suggestion: the Cloud account's name, else the Hub user's. */
export function defaultPreferredName(
  cloudName: string | null | undefined,
  hubName: string | null | undefined,
): string {
  const name = cleanPreferredName(cloudName ?? "") || cleanPreferredName(hubName ?? "");
  return [...name].slice(0, MAX_PREFERRED_NAME).join("");
}

/** A line an agent might say, to show the name in use. */
export function preferredNamePreview(name: string, isZh: boolean): string {
  const clean = cleanPreferredName(name);
  if (isZh) return clean ? `好的，${clean}，我开始处理 OFF-183。` : "好的，我开始处理 OFF-183。";
  return clean ? `Sure, ${clean}, I'm starting on OFF-183.` : "Sure, I'm starting on OFF-183.";
}

/**
 * Ask once, on first run: a person who already used Offdesk (has started a session)
 * isn't asked; they can set it in Settings.
 */
export function shouldAskPreferredName(
  onboarding: HubOnboarding | undefined,
  preferredName: string | undefined,
): boolean {
  if (!onboarding || preferredName === undefined) return false;
  if (preferredName) return false;
  // An answer that isn't the Hub's onboarding (an older Hub, a proxy) never asks
  if (!Array.isArray(onboarding.tips_seen) || typeof onboarding.done?.session !== "boolean") {
    return false;
  }
  if (onboarding.tips_seen.includes(PREFERRED_NAME_TIP)) return false;
  return !onboarding.done.session;
}

export function usePreferredName(enabled: boolean) {
  return useQuery<string>({
    queryKey: odkQueryKeys.preferredName(),
    enabled,
    staleTime: 60_000,
    queryFn: async () =>
      cleanPreferredName((await getSettings()).settings?.[PREFERRED_NAME_SETTING] ?? ""),
  });
}

export function useHubOnboarding(enabled: boolean) {
  return useQuery<HubOnboarding>({
    queryKey: odkQueryKeys.onboarding(),
    enabled,
    staleTime: 60_000,
    queryFn: getOnboarding,
  }, odkQueryClient);
}

/** Save (an empty name clears it) and return what the Hub kept. */
export async function savePreferredName(raw: string): Promise<string> {
  const name = cleanPreferredName(raw);
  const res = await updateSettings({ [PREFERRED_NAME_SETTING]: name });
  const kept = cleanPreferredName(res.settings?.[PREFERRED_NAME_SETTING] ?? "");
  setSharedQueryData<string>(odkQueryKeys.preferredName(), kept, "");
  return kept;
}

/** The first-run question is done with (answered or skipped), on every device. */
export async function finishPreferredNameQuestion(): Promise<void> {
  const next = await markOnboardingTipSeen(PREFERRED_NAME_TIP);
  setSharedQueryData<HubOnboarding>(odkQueryKeys.onboarding(), next, next);
}
