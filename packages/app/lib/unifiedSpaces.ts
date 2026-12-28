import type {
  CloudTaskList,
  LocalAgentTaskRecord,
  SpaceInfo,
} from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

/** Scope ID representing the top-level Org overview (replaces the old "All Spaces" concept). */
export const ORG_OVERVIEW_SCOPE_ID = "__all__";
export const UNASSIGNED_SPACE_SCOPE_ID = "__unassigned__";

const CUSTOM_ORG_NAME_KEY = "odk:custom-org-name:v1";

const DEFAULT_SPACE_COLORS = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0891b2",
] as const;

export interface UnifiedSpace {
  /** Stable identifier: Hub `space.id` when backed locally, or `cloud:<list.id>` for cloud-only teams. */
  id: string;
  name: string;
  kind: "local" | "cloud";
  color: string;
  /** Custom square logo (Cloud URL or local data URL backup). */
  logo?: string | null;
  localSpaceId: string | null;
  cloudListId: string | null;
  cloudListKey: string | null;
  orgId: string | null;
  orgName: string | null;
  orgSlug: string | null;
  orgLogo?: string | null;
  openTaskCount: number;
  /** `"owner"` for Spaces owned by caller; `"member"` for Spaces joined via invite. */
  role?: "owner" | "member" | string | null;
  /** Display name of the Space's owner (for joined Spaces). */
  ownerName?: string | null;
  /** Number of invited members in this Space. */
  memberCount?: number;
  /** Custom display order of Bot sidebar groups within this Space. */
  botGroupOrder?: string[];
}

export function isImageLogoRef(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  return (
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/api/logos/")
  );
}

function hashColor(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return DEFAULT_SPACE_COLORS[Math.abs(h) % DEFAULT_SPACE_COLORS.length];
}

function normalizeSpaceKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Unifies Hub local `SpaceInfo[]` with Offdesk Cloud Better Auth `organization`
 * teams (`CloudTaskList[]`). Local & Cloud spaces sharing the same name merge
 * into a single `UnifiedSpace` carrying both `localSpaceId` and `cloudListId`.
 */
export function deriveUnifiedSpaces(
  hubSpaces: readonly SpaceInfo[],
  cloudLists: readonly CloudTaskList[] = [],
): UnifiedSpace[] {
  const result: UnifiedSpace[] = [];
  const byCloudId = new Map<string, UnifiedSpace>();
  const byName = new Map<string, UnifiedSpace>();

  for (const space of hubSpaces) {
    const boundCloudId = space.cloud_list_id?.trim() || null;
    const localLogo = isImageLogoRef(space.icon) ? space.icon!.trim() : null;
    const item: UnifiedSpace = {
      id: space.id,
      name: space.name,
      kind: boundCloudId ? "cloud" : "local",
      color: space.color || hashColor(space.name),
      logo: localLogo,
      localSpaceId: space.id,
      cloudListId: boundCloudId,
      cloudListKey: space.cloud_key ?? null,
      orgId: space.cloud_org_id ?? null,
      orgName: space.cloud_org_name ?? null,
      orgSlug: null,
      orgLogo: null,
      openTaskCount: 0,
      role: space.role ?? "owner",
      ownerName: space.owner_name ?? null,
      memberCount: space.member_count ?? 0,
      botGroupOrder: space.bot_group_order ?? [],
    };
    result.push(item);
    if (boundCloudId) byCloudId.set(boundCloudId, item);
    byName.set(normalizeSpaceKey(space.name), item);
  }

  for (const list of cloudLists) {
    if (list.kind !== "team") continue;
    const key = normalizeSpaceKey(list.name);
    const existing = byCloudId.get(list.id) ?? byName.get(key);
    const cloudLogo = isImageLogoRef(list.logo) ? list.logo!.trim() : null;
    const cloudOrgLogo = isImageLogoRef(list.org?.logo) ? list.org!.logo!.trim() : null;
    if (existing) {
      // A linked Space is named on Cloud (renaming it there renames it everywhere)
      if (byCloudId.get(list.id) === existing) existing.name = list.name;
      existing.kind = "cloud";
      existing.cloudListId = list.id;
      existing.cloudListKey = list.key;
      existing.logo = cloudLogo ?? existing.logo ?? null;
      existing.orgId = list.org?.id ?? existing.orgId;
      existing.orgName = list.org?.name ?? existing.orgName;
      existing.orgSlug = list.org?.slug ?? list.orgSlug ?? existing.orgSlug;
      existing.orgLogo = cloudOrgLogo ?? existing.orgLogo ?? null;
      existing.openTaskCount = list.openCount;
    } else {
      const item: UnifiedSpace = {
        id: `cloud:${list.id}`,
        name: list.name,
        kind: "cloud",
        color: hashColor(list.name),
        logo: cloudLogo,
        localSpaceId: null,
        cloudListId: list.id,
        cloudListKey: list.key,
        orgId: list.org?.id ?? null,
        orgName: list.org?.name ?? null,
        orgSlug: list.org?.slug ?? list.orgSlug ?? null,
        orgLogo: cloudOrgLogo,
        openTaskCount: list.openCount,
      };
      result.push(item);
      byCloudId.set(list.id, item);
      byName.set(key, item);
    }
  }

  return result;
}

/**
 * The Cloud team a Hub Space belongs to: the one it is linked to, or else the team of the
 * same name that `deriveUnifiedSpaces` shows it as one project with.
 */
export function cloudTeamIdOfSpace(
  space: SpaceInfo,
  cloudLists: readonly CloudTaskList[] = [],
): string | null {
  const bound = space.cloud_list_id?.trim();
  if (bound) return bound;
  return (
    deriveUnifiedSpaces([space], cloudLists).find((item) => item.localSpaceId === space.id)
      ?.cloudListId ?? null
  );
}

/**
 * Resolves the top-level Org display name:
 * 1. User's custom name (persisted locally)
 * 2. Connected Offdesk Cloud Better Auth `org.name` (e.g. "Zalify")
 * 3. Default localized HQ name ("我的总部" / "My HQ")
 */
export function deriveActiveOrgName(params: {
  customOrgName?: string | null;
  cloudLists?: readonly CloudTaskList[];
  isZh: boolean;
}): string {
  // A Cloud org's name is the Cloud's (renaming it renames it there); the name saved in
  // the Hub is for an org that isn't on Cloud
  for (const list of params.cloudLists ?? []) {
    const name = list.org?.name?.trim();
    if (name) return name;
  }
  const custom = params.customOrgName?.trim();
  if (custom) return custom;
  return params.isZh ? "我的总部" : "My HQ";
}

export interface ActiveOrgMeta {
  id: string | null;
  name: string;
  slug: string | null;
  cloudLogo: string | null;
}

export function deriveActiveOrgMeta(params: {
  customOrgName?: string | null;
  cloudLists?: readonly CloudTaskList[];
  isZh: boolean;
}): ActiveOrgMeta {
  const name = deriveActiveOrgName(params);
  for (const list of params.cloudLists ?? []) {
    if (list.org?.id) {
      return {
        id: list.org.id,
        name,
        slug: list.org.slug ?? null,
        cloudLogo: isImageLogoRef(list.org.logo) ? list.org.logo!.trim() : null,
      };
    }
  }
  return { id: null, name, slug: null, cloudLogo: null };
}

/** Hub setting with the org's name when it isn't on Cloud. */
export const ORG_NAME_SETTING = "org.name";

/**
 * The org name older versions kept in this browser's storage: returned once and
 * removed, so the app can hand it to the Hub.
 */
export function takeLegacyCustomOrgName(): string | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const val = window.localStorage.getItem(CUSTOM_ORG_NAME_KEY)?.trim();
    window.localStorage.removeItem(CUSTOM_ORG_NAME_KEY);
    return val || null;
  } catch {
    return null;
  }
}

export function filterAgentsByUnifiedScope(
  agents: readonly PrecisionAgentMember[],
  scopeId: string,
  unifiedSpaces: readonly UnifiedSpace[],
): PrecisionAgentMember[] {
  if (!scopeId || scopeId === ORG_OVERVIEW_SCOPE_ID) {
    return [...agents];
  }
  if (scopeId === UNASSIGNED_SPACE_SCOPE_ID) {
    return agents.filter((a) => !a.spaceId);
  }
  const space = unifiedSpaces.find(
    (s) => s.id === scopeId || s.localSpaceId === scopeId || s.cloudListId === scopeId,
  );
  if (!space) {
    return agents.filter((a) => a.spaceId === scopeId);
  }
  return agents.filter(
    (a) =>
      (space.localSpaceId && a.spaceId === space.localSpaceId) ||
      (space.cloudListId && a.spaceId === space.cloudListId) ||
      a.spaceId === space.id,
  );
}

export function filterThreadsByUnifiedScope(
  threads: readonly LocalAgentTaskRecord[],
  scopeId: string,
  agents: readonly PrecisionAgentMember[],
  unifiedSpaces: readonly UnifiedSpace[],
): LocalAgentTaskRecord[] {
  if (!scopeId || scopeId === ORG_OVERVIEW_SCOPE_ID) {
    return [...threads];
  }
  const scopedAgents = filterAgentsByUnifiedScope(agents, scopeId, unifiedSpaces);
  const scopedTermIds = new Set<string>();
  for (const agent of scopedAgents) {
    if (agent.structuredSessionId) scopedTermIds.add(agent.structuredSessionId);
    if (agent.terminalId) scopedTermIds.add(agent.terminalId);
    for (const sid of agent.sessionIds ?? []) {
      if (sid) scopedTermIds.add(sid);
    }
  }
  const space = unifiedSpaces.find(
    (s) => s.id === scopeId || s.localSpaceId === scopeId || s.cloudListId === scopeId,
  );
  const cloudKey = space?.cloudListKey?.toUpperCase() ?? null;
  const matchingSpaceIds = new Set<string>([scopeId]);
  if (space?.id) matchingSpaceIds.add(space.id);
  if (space?.localSpaceId) matchingSpaceIds.add(space.localSpaceId);
  if (space?.cloudListId) matchingSpaceIds.add(space.cloudListId);

  const cloudRefRegex = cloudKey
    ? new RegExp(`\\b${cloudKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d+\\b`, "i")
    : null;

  return threads.filter((t) => {
    if (scopedTermIds.has(t.id)) return true;
    if (t.spaceId && matchingSpaceIds.has(t.spaceId)) return true;
    if (cloudKey && t.cloudBinding?.listKey?.toUpperCase() === cloudKey) {
      return true;
    }
    if (cloudRefRegex && cloudRefRegex.test(t.title)) {
      return true;
    }
    return false;
  });
}
