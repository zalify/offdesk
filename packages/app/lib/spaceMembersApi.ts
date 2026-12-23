import { orchRequest } from "./orchestrationApi";
import { getServerUrl } from "./serverUrl";
import { storage } from "./storage";

export interface SpaceMemberInfo {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  role: "owner" | "member" | string;
  joined_at: number;
}

export interface SpaceMembersResponse {
  space_id: string;
  is_owner: boolean;
  owner: SpaceMemberInfo;
  members: SpaceMemberInfo[];
}

export interface SpaceInviteSummary {
  id: string;
  space_id: string;
  created_at: number;
  expires_at: number | null;
}

export interface CreatedSpaceInvite extends SpaceInviteSummary {
  token: string;
  url: string;
}

export interface SpaceInvitePreview {
  valid: boolean;
  expired: boolean;
  revoked: boolean;
  space_id: string;
  space_name: string;
  owner_user_id: string;
  owner_name: string;
}

export interface AcceptSpaceInviteResponse {
  token: string;
  user: {
    id: string;
    display_name: string;
    avatar_url: string | null;
    role: string;
    provider: string;
  };
  space_id: string;
  space_name: string;
  role: string;
}

export async function listSpaceMembers(
  spaceId: string,
): Promise<SpaceMembersResponse> {
  return orchRequest<SpaceMembersResponse>(
    "GET",
    `/api/spaces/${encodeURIComponent(spaceId)}/members`,
  );
}

export async function removeSpaceMember(
  spaceId: string,
  userId: string,
): Promise<void> {
  await orchRequest(
    "DELETE",
    `/api/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`,
  );
}

export async function listSpaceInvites(
  spaceId: string,
): Promise<SpaceInviteSummary[]> {
  return orchRequest<SpaceInviteSummary[]>(
    "GET",
    `/api/spaces/${encodeURIComponent(spaceId)}/invites`,
  );
}

export async function createSpaceInvite(
  spaceId: string,
  expiresInHours?: number,
): Promise<CreatedSpaceInvite> {
  return orchRequest<CreatedSpaceInvite>(
    "POST",
    `/api/spaces/${encodeURIComponent(spaceId)}/invites`,
    expiresInHours !== undefined ? { expires_in_hours: expiresInHours } : {},
  );
}

export async function revokeSpaceInvite(
  spaceId: string,
  inviteId: string,
): Promise<void> {
  await orchRequest(
    "DELETE",
    `/api/spaces/${encodeURIComponent(spaceId)}/invites/${encodeURIComponent(inviteId)}`,
  );
}

function normalizeOrigin(origin?: string | null): string {
  const base =
    origin?.trim() ||
    getServerUrl()?.trim() ||
    (typeof window !== "undefined" ? window.location.origin : "");
  return base.replace(/\/+$/, "");
}

/** Public preview — works before sign-in and against an explicit Hub origin (Desktop/Mobile). */
export async function previewSpaceInvite(
  token: string,
  origin?: string | null,
): Promise<SpaceInvitePreview> {
  const base = normalizeOrigin(origin);
  const res = await fetch(
    `${base}/api/space-invites/${encodeURIComponent(token.trim())}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string }).error || `邀请链接不可用 (${res.status})`,
    );
  }
  return data as SpaceInvitePreview;
}

/** Accept a Space invite (authenticated or brand-new colleague with displayName). */
export async function acceptSpaceInvite(
  token: string,
  displayName?: string,
  origin?: string | null,
): Promise<AcceptSpaceInviteResponse> {
  const base = normalizeOrigin(origin);
  const existingJwt = await storage.get("token").catch(() => null);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (existingJwt) {
    headers.Authorization = `Bearer ${existingJwt}`;
  }
  const res = await fetch(`${base}/api/space-invites/accept`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      token: token.trim(),
      ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string }).error || `加入 Space 失败 (${res.status})`,
    );
  }
  return data as AcceptSpaceInviteResponse;
}
