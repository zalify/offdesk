/**
 * The organization layer (组织) only shows for someone in two or more Offdesk Cloud
 * orgs. With one org (or none: Spaces only on this computer) there is nothing to switch
 * between, so the app names no org: Spaces sit under the person's own name and no copy
 * mentions 组织.
 */
export const ORG_LAYER_MIN_ORGS = 2;

export interface OrgRefLike {
  id: string;
  name: string;
  slug?: string | null;
}

/** Whether the org layer (name, switcher, org settings) shows for this many orgs. */
export function showsOrgLayer(orgCount: number): boolean {
  return orgCount >= ORG_LAYER_MIN_ORGS;
}

/** The orgs these Spaces belong to, each once, in first-seen order. */
export function distinctOrgs<T extends OrgRefLike>(
  items: readonly { org?: T | null }[],
): T[] {
  const seen = new Map<string, T>();
  for (const item of items) {
    const org = item.org;
    if (org?.id && !seen.has(org.id)) seen.set(org.id, org);
  }
  return Array.from(seen.values());
}

/** How many Cloud orgs this person's Space lists come from (personal lists have none). */
export function countCloudOrgs(
  lists: readonly { kind?: string; org?: OrgRefLike | null }[],
): number {
  return distinctOrgs(lists.filter((l) => l.kind !== "personal")).length;
}

/**
 * The top-level name over the Spaces. With the org layer it is the org's; without it
 * the person's own name (signed in), else a plain "My Spaces".
 */
export function topLevelName(params: {
  orgLayer: boolean;
  orgName: string;
  userName?: string | null;
  isZh: boolean;
}): string {
  if (params.orgLayer) return params.orgName;
  const user = params.userName?.trim();
  if (user) return user;
  return params.isZh ? "我的 Space" : "My Spaces";
}

export interface SpaceSwitcherCopy {
  /** Heading over the top-level row; null without the org layer (no 组织 heading). */
  orgHeading: string | null;
  /** Caption over the name in the trigger when every Space is shown. */
  overviewCaption: string;
  /** Badge on the top-level row. */
  overviewBadge: string;
  /** Heading over the Space list. */
  spacesHeading: string;
}

/** The Org → Space switcher's words: no mention of 组织 / Org without the org layer. */
export function spaceSwitcherCopy(orgLayer: boolean, isZh: boolean): SpaceSwitcherCopy {
  if (orgLayer) {
    return {
      orgHeading: isZh ? "组织（Org）" : "Organization (Org)",
      overviewCaption: isZh ? "Org · 总览" : "Org · Overview",
      overviewBadge: isZh ? "Org 总览" : "Overview",
      spacesHeading: isZh ? "旗下空间（Spaces）" : "Spaces",
    };
  }
  return {
    orgHeading: null,
    overviewCaption: isZh ? "全部 Space" : "All Spaces",
    overviewBadge: isZh ? "全部" : "All",
    spacesHeading: isZh ? "空间（Spaces）" : "Spaces",
  };
}

/** Caption over a Space's name in the trigger: "<org> · 云端空间" only with the org layer. */
export function spaceTriggerCaption(params: {
  orgLayer: boolean;
  topName: string;
  kind: "local" | "cloud";
  isZh: boolean;
}): string {
  const kind =
    params.kind === "local"
      ? params.isZh
        ? "本地空间"
        : "Local Space"
      : params.isZh
        ? "云端空间"
        : "Cloud Space";
  return params.orgLayer ? `${params.topName} · ${kind}` : kind;
}
