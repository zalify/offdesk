import { showsOrgLayer } from "./orgLayer";

/** A page in Settings (see PrecisionSettingsView). */
export type SettingsSection =
  | "account"
  | "notifications"
  | "agents"
  | "api-keys"
  | "invites"
  | "space-invites"
  | "org"
  | "org-people"
  | "space"
  | "space-members"
  | "device"
  | "mcp-servers"
  | "feedback";

export interface SettingsGroup {
  key: "account" | "org" | "space" | "device" | "help";
  sections: SettingsSection[];
}

/**
 * The groups Settings shows. Signed out of Cloud: 账户 is only the sign-in, and there is
 * no 组织 or Space. 组织 shows only for someone in two or more orgs (see orgLayer.ts),
 * Space needs a Cloud team (a Space only on this computer has no members to manage yet).
 */
export function visibleSettingsGroups(state: {
  signedIn: boolean;
  /** How many Cloud orgs this person is in. */
  orgCount: number;
  hasTeam: boolean;
  /** Space invitations waiting for this person: their page leads the account group. */
  invitations?: number;
  /** The open Space is only on this computer: its pages show without Cloud. */
  localSpace?: boolean;
}): SettingsGroup[] {
  const groups: SettingsGroup[] = [
    {
      key: "account",
      sections: state.signedIn
        ? [
            ...((state.invitations ?? 0) > 0 ? (["space-invites"] as const) : []),
            "account",
            "notifications",
            "agents",
            "api-keys",
            "invites",
          ]
        : ["account"],
    },
  ];
  if (state.signedIn && showsOrgLayer(state.orgCount)) groups.push({ key: "org", sections: ["org", "org-people"] });
  if (state.localSpace || (state.signedIn && state.hasTeam)) {
    groups.push({ key: "space", sections: ["space-members", "space"] });
  }
  groups.push({ key: "device", sections: ["device", "mcp-servers"] });
  // 问题反馈 (OFF-176): always there, signed in or not, last in the list
  groups.push({ key: "help", sections: ["feedback"] });
  return groups;
}

/**
 * Where a Cloud page's link goes in the app's Settings (the website's views navigate by
 * path). `null` is the Settings list: "/" after leaving or deleting a Space, and any page
 * the app doesn't have.
 */
export function settingsSectionForCloudPath(path: string): SettingsSection | null {
  const clean = path.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
  if (clean === "/account") return "account";
  if (clean === "/feedback") return "feedback";
  if (clean === "/invites") return "invites";
  if (clean === "/settings/notifications") return "notifications";
  if (clean === "/settings/agents") return "agents";
  if (clean === "/settings/api-keys") return "api-keys";
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 2 && parts[1] === "settings") return "org";
  if (parts.length === 2 && parts[1] === "people") return "org-people";
  if (parts.length === 3 && parts[2] === "settings") return "space";
  if (parts.length === 3 && parts[2] === "members") return "space-members";
  return null;
}
