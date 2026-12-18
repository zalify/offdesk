import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { getSettings, updateSettings, updateSpace } from "./api";
import { CloudApiError, type CloudWorkspaceState } from "./cloudClient";
import { odkQueryKeys, setSharedQueryData } from "./queryClient";
import {
  isImageLogoRef,
  type ActiveOrgMeta,
  type UnifiedSpace,
} from "./unifiedSpaces";

export const ORG_LOGO_SETTING_PREFIX = "workspace_logo:org:";
export const SPACE_LOGO_SETTING_PREFIX = "workspace_logo:space:";
export const DEFAULT_ORG_LOGO_KEY = "default";
export const MAX_SQUARE_LOGO_BYTES = 450 * 1024;

export interface WorkspaceLogoBackupEntry {
  /** Local data URL backup stored in Hub SQLite so logos work even offline. */
  dataUrl: string;
  /** Canonical Cloud URL if uploaded to / synced from Offdesk Cloud. */
  cloudUrl?: string | null;
  updatedAt: number;
}

export interface WorkspaceLogoBackupMap {
  orgs: Record<string, WorkspaceLogoBackupEntry>;
  spaces: Record<string, WorkspaceLogoBackupEntry>;
}

const EMPTY_BACKUP_MAP: WorkspaceLogoBackupMap = { orgs: {}, spaces: {} };

export interface PreparedSquareLogo {
  blob: Blob;
  contentType: "image/webp" | "image/png";
  dataUrl: string;
}

export function orgLogoSettingKey(orgId?: string | null): string {
  const clean = orgId?.trim() || DEFAULT_ORG_LOGO_KEY;
  return `${ORG_LOGO_SETTING_PREFIX}${clean}`;
}

export function spaceLogoSettingKey(space: {
  cloudListId?: string | null;
  localSpaceId?: string | null;
  id: string;
}): string {
  const key = space.cloudListId?.trim() || space.localSpaceId?.trim() || space.id;
  return `${SPACE_LOGO_SETTING_PREFIX}${key}`;
}

export function parseWorkspaceLogoBackupEntry(
  raw: string | undefined,
): WorkspaceLogoBackupEntry | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:image/")) {
    return { dataUrl: trimmed, cloudUrl: null, updatedAt: 0 };
  }
  try {
    const parsed = JSON.parse(trimmed) as Partial<WorkspaceLogoBackupEntry>;
    if (
      parsed &&
      typeof parsed.dataUrl === "string" &&
      isImageLogoRef(parsed.dataUrl)
    ) {
      return {
        dataUrl: parsed.dataUrl,
        cloudUrl:
          typeof parsed.cloudUrl === "string" && isImageLogoRef(parsed.cloudUrl)
            ? parsed.cloudUrl
            : null,
        updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
      };
    }
  } catch {
    // ignore malformed entry
  }
  return null;
}

export function parseWorkspaceLogosFromSettings(
  settings: Record<string, string> | undefined,
): WorkspaceLogoBackupMap {
  if (!settings) return EMPTY_BACKUP_MAP;
  const orgs: Record<string, WorkspaceLogoBackupEntry> = {};
  const spaces: Record<string, WorkspaceLogoBackupEntry> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (key.startsWith(ORG_LOGO_SETTING_PREFIX)) {
      const id = key.slice(ORG_LOGO_SETTING_PREFIX.length);
      const parsed = parseWorkspaceLogoBackupEntry(value);
      if (id && parsed) orgs[id] = parsed;
    } else if (key.startsWith(SPACE_LOGO_SETTING_PREFIX)) {
      const id = key.slice(SPACE_LOGO_SETTING_PREFIX.length);
      const parsed = parseWorkspaceLogoBackupEntry(value);
      if (id && parsed) spaces[id] = parsed;
    }
  }
  return { orgs, spaces };
}

/**
 * Resolves the best display `src` for an Org logo:
 * - If Cloud has a URL that matches our local Hub backup, returns the local `dataUrl`
 *   for instant offline-ready display.
 * - If Cloud has a newer URL that differs from local backup, returns the Cloud URL
 *   (and the background sync effect mirrors it into local Hub SQLite).
 * - If offline or local-only, falls back cleanly to the local Hub backup.
 */
export function resolveOrgLogoSrc(params: {
  orgId?: string | null;
  cloudLogo?: string | null;
  backups: WorkspaceLogoBackupMap;
}): string | null {
  const cloudUrl = isImageLogoRef(params.cloudLogo)
    ? params.cloudLogo!.trim()
    : null;
  const localEntry =
    (params.orgId ? params.backups.orgs[params.orgId] : undefined) ??
    params.backups.orgs[DEFAULT_ORG_LOGO_KEY] ??
    null;

  if (cloudUrl) {
    if (localEntry && localEntry.cloudUrl === cloudUrl) {
      return localEntry.dataUrl;
    }
    return cloudUrl;
  }
  return localEntry?.dataUrl ?? null;
}

/**
 * Resolves the best display `src` for a Space logo (same Cloud-first + local-backup
 * strategy as Org logos, plus fallback to `space.logo` / `spaces.icon`).
 */
export function resolveSpaceLogoSrc(params: {
  space: Pick<UnifiedSpace, "id" | "localSpaceId" | "cloudListId" | "logo">;
  backups: WorkspaceLogoBackupMap;
}): string | null {
  const { space, backups } = params;
  const cloudUrl =
    space.cloudListId &&
    space.logo &&
    !space.logo.startsWith("data:image/") &&
    isImageLogoRef(space.logo)
      ? space.logo.trim()
      : null;
  const localEntry =
    (space.cloudListId ? backups.spaces[space.cloudListId] : undefined) ??
    (space.localSpaceId ? backups.spaces[space.localSpaceId] : undefined) ??
    backups.spaces[space.id] ??
    null;

  if (cloudUrl) {
    if (localEntry && localEntry.cloudUrl === cloudUrl) {
      return localEntry.dataUrl;
    }
    return cloudUrl;
  }
  if (localEntry?.dataUrl) return localEntry.dataUrl;
  if (isImageLogoRef(space.logo)) return space.logo!.trim();
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Failed to read image data URL"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read blob"));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Unable to decode image"));
    img.src = src;
  });
}

async function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: "image/webp" | "image/png",
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Center-crops any uploaded image into a crisp 1:1 square logo (256×256 Retina),
 * encoded as WebP (or PNG fallback) under `MAX_SQUARE_LOGO_BYTES`.
 */
export async function prepareSquareLogo(
  file: Blob,
  targetSize = 256,
): Promise<PreparedSquareLogo> {
  if (typeof document === "undefined") {
    throw new Error("Square logo cropping requires a browser environment");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) {
      throw new Error("Image has zero dimensions");
    }
    const side = Math.min(sw, sh);
    const sx = Math.floor((sw - side) / 2);
    const sy = Math.floor((sh - side) / 2);

    const attempts: Array<{ size: number; type: "image/webp" | "image/png"; quality?: number }> = [
      { size: targetSize, type: "image/webp", quality: 0.88 },
      { size: targetSize, type: "image/png" },
      { size: 192, type: "image/webp", quality: 0.8 },
      { size: 192, type: "image/png" },
    ];

    for (const attempt of attempts) {
      const canvas = document.createElement("canvas");
      canvas.width = attempt.size;
      canvas.height = attempt.size;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, attempt.size, attempt.size);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, attempt.size, attempt.size);

      const blob = await canvasToBlob(canvas, attempt.type, attempt.quality);
      if (!blob) continue;
      // Safari/older WebViews may ignore image/webp and emit image/png; verify actual mime.
      const actualType: "image/webp" | "image/png" =
        blob.type === "image/webp" ? "image/webp" : "image/png";
      if (blob.size <= MAX_SQUARE_LOGO_BYTES) {
        const dataUrl = await blobToDataUrl(blob);
        return { blob, contentType: actualType, dataUrl };
      }
    }
    throw new Error("Logo image is too large even after resizing");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface UseWorkspaceLogosResult {
  backups: WorkspaceLogoBackupMap;
  orgLogo: string | null;
  enrichSpacesWithLogos: (spaces: UnifiedSpace[]) => UnifiedSpace[];
  uploadOrgLogo: (file: File) => Promise<void>;
  removeOrgLogo: () => Promise<void>;
  uploadSpaceLogo: (space: UnifiedSpace, file: File) => Promise<void>;
  removeSpaceLogo: (space: UnifiedSpace) => Promise<void>;
}

/**
 * Dual-persistence Org & Space square logo manager:
 * - When Offdesk Cloud is connected: uploads to Cloud R2 (canonical) AND backs up the
 *   256×256 square dataUrl in local Hub SQLite (`/api/settings` + `spaces.icon`).
 * - When offline or local-only: stores directly in local Hub SQLite.
 * - Background Cloud→Local mirror keeps local backups fresh when logos are updated elsewhere.
 */
export function useWorkspaceLogos(params: {
  hubConnected: boolean;
  cloudWorkspace?: CloudWorkspaceState;
  orgMeta: ActiveOrgMeta;
  unifiedSpaces: readonly UnifiedSpace[];
  onRefreshSpaces?: () => void;
}): UseWorkspaceLogosResult {
  const { hubConnected, cloudWorkspace, orgMeta, unifiedSpaces, onRefreshSpaces } = params;
  const queryKey = odkQueryKeys.workspaceLogos();
  const mirroredUrlsRef = useRef<Set<string>>(new Set());

  const { data: backups = EMPTY_BACKUP_MAP } = useQuery<WorkspaceLogoBackupMap>({
    queryKey,
    enabled: hubConnected,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await getSettings();
      return parseWorkspaceLogosFromSettings(res.settings);
    },
  });

  const patchBackupCache = useCallback(
    (updater: (prev: WorkspaceLogoBackupMap) => WorkspaceLogoBackupMap) => {
      setSharedQueryData(queryKey, updater, EMPTY_BACKUP_MAP);
    },
    [queryKey],
  );

  // Background Cloud → Local Hub SQLite backup mirror
  useEffect(() => {
    if (!hubConnected || typeof fetch === "undefined") return;
    let cancelled = false;

    const mirrorAsset = async (
      settingKey: string,
      cloudUrl: string,
      kind: "org" | "space",
      id: string,
      localSpaceId?: string | null,
    ) => {
      const mirrorTag = `${settingKey}::${cloudUrl}`;
      if (mirroredUrlsRef.current.has(mirrorTag)) return;
      mirroredUrlsRef.current.add(mirrorTag);
      try {
        const resp = await fetch(cloudUrl);
        if (!resp.ok || cancelled) return;
        const blob = await resp.blob();
        if (blob.size === 0 || blob.size > MAX_SQUARE_LOGO_BYTES * 2 || cancelled) return;
        const dataUrl = await blobToDataUrl(blob);
        if (cancelled) return;
        const entry: WorkspaceLogoBackupEntry = {
          dataUrl,
          cloudUrl,
          updatedAt: Date.now(),
        };
        await updateSettings({ [settingKey]: JSON.stringify(entry) });
        if (localSpaceId) {
          await updateSpace(localSpaceId, { icon: dataUrl }).catch(() => {});
        }
        patchBackupCache((prev) =>
          kind === "org"
            ? { ...prev, orgs: { ...prev.orgs, [id]: entry } }
            : { ...prev, spaces: { ...prev.spaces, [id]: entry } },
        );
      } catch {
        // Best-effort offline backup; allow retry on next mount
        mirroredUrlsRef.current.delete(mirrorTag);
      }
    };

    if (orgMeta.cloudLogo) {
      const orgKey = orgMeta.id || DEFAULT_ORG_LOGO_KEY;
      const existing = backups.orgs[orgKey];
      if (!existing || existing.cloudUrl !== orgMeta.cloudLogo) {
        void mirrorAsset(
          orgLogoSettingKey(orgMeta.id),
          orgMeta.cloudLogo,
          "org",
          orgKey,
        );
      }
    }

    for (const sp of unifiedSpaces) {
      if (
        sp.cloudListId &&
        sp.logo &&
        !sp.logo.startsWith("data:image/") &&
        isImageLogoRef(sp.logo)
      ) {
        const spKey = sp.cloudListId;
        const existing = backups.spaces[spKey];
        if (!existing || existing.cloudUrl !== sp.logo) {
          void mirrorAsset(
            spaceLogoSettingKey(sp),
            sp.logo,
            "space",
            spKey,
            sp.localSpaceId,
          );
        }
      }
    }

    return () => {
      cancelled = true;
    };
  }, [backups, hubConnected, orgMeta.cloudLogo, orgMeta.id, patchBackupCache, unifiedSpaces]);

  const orgLogo = useMemo(
    () =>
      resolveOrgLogoSrc({
        orgId: orgMeta.id,
        cloudLogo: orgMeta.cloudLogo,
        backups,
      }),
    [backups, orgMeta.cloudLogo, orgMeta.id],
  );

  const enrichSpacesWithLogos = useCallback(
    (spaces: UnifiedSpace[]): UnifiedSpace[] =>
      spaces.map((sp) => ({
        ...sp,
        logo: resolveSpaceLogoSrc({ space: sp, backups }),
        orgLogo: orgLogo ?? sp.orgLogo ?? null,
      })),
    [backups, orgLogo],
  );

  const uploadOrgLogo = useCallback(
    async (file: File) => {
      const prepared = await prepareSquareLogo(file);
      let cloudUrl: string | null = null;
      const cloudTarget = orgMeta.id || orgMeta.slug;
      if (
        cloudWorkspace?.status === "connected" &&
        cloudWorkspace.uploadOrgLogo &&
        cloudTarget
      ) {
        try {
          cloudUrl = await cloudWorkspace.uploadOrgLogo(
            cloudTarget,
            prepared.blob,
            prepared.contentType,
          );
        } catch (err) {
          if (err instanceof CloudApiError && (err.status === 403 || err.status === 413 || err.status === 415)) {
            throw err;
          }
          // Network or rollout transient: keep local backup seamlessly
        }
      }

      const entry: WorkspaceLogoBackupEntry = {
        dataUrl: prepared.dataUrl,
        cloudUrl,
        updatedAt: Date.now(),
      };
      const orgKey = orgMeta.id || DEFAULT_ORG_LOGO_KEY;
      const settingKey = orgLogoSettingKey(orgMeta.id);
      if (hubConnected) {
        await updateSettings({ [settingKey]: JSON.stringify(entry) });
      }
      patchBackupCache((prev) => ({
        ...prev,
        orgs: { ...prev.orgs, [orgKey]: entry },
      }));
    },
    [cloudWorkspace, hubConnected, orgMeta.id, orgMeta.slug, patchBackupCache],
  );

  const removeOrgLogo = useCallback(async () => {
    const cloudTarget = orgMeta.id || orgMeta.slug;
    if (
      cloudWorkspace?.status === "connected" &&
      cloudWorkspace.deleteOrgLogo &&
      cloudTarget
    ) {
      try {
        await cloudWorkspace.deleteOrgLogo(cloudTarget);
      } catch (err) {
        if (err instanceof CloudApiError && err.status === 403) {
          throw err;
        }
      }
    }
    const orgKey = orgMeta.id || DEFAULT_ORG_LOGO_KEY;
    const keysToClear: Record<string, string> = {
      [orgLogoSettingKey(orgMeta.id)]: "",
    };
    if (orgKey !== DEFAULT_ORG_LOGO_KEY) {
      keysToClear[orgLogoSettingKey(null)] = "";
    }
    if (hubConnected) {
      await updateSettings(keysToClear);
    }
    patchBackupCache((prev) => {
      const nextOrgs = { ...prev.orgs };
      delete nextOrgs[orgKey];
      delete nextOrgs[DEFAULT_ORG_LOGO_KEY];
      return { ...prev, orgs: nextOrgs };
    });
  }, [cloudWorkspace, hubConnected, orgMeta.id, orgMeta.slug, patchBackupCache]);

  const uploadSpaceLogo = useCallback(
    async (space: UnifiedSpace, file: File) => {
      const prepared = await prepareSquareLogo(file);
      let cloudUrl: string | null = null;
      if (
        cloudWorkspace?.status === "connected" &&
        cloudWorkspace.uploadTeamLogo &&
        space.cloudListId
      ) {
        try {
          cloudUrl = await cloudWorkspace.uploadTeamLogo(
            space.cloudListId,
            prepared.blob,
            prepared.contentType,
          );
        } catch (err) {
          if (err instanceof CloudApiError && (err.status === 403 || err.status === 413 || err.status === 415)) {
            throw err;
          }
        }
      }

      const entry: WorkspaceLogoBackupEntry = {
        dataUrl: prepared.dataUrl,
        cloudUrl,
        updatedAt: Date.now(),
      };
      const spKey = space.cloudListId || space.localSpaceId || space.id;
      const settingKey = spaceLogoSettingKey(space);
      if (hubConnected) {
        await updateSettings({ [settingKey]: JSON.stringify(entry) });
        if (space.localSpaceId) {
          await updateSpace(space.localSpaceId, { icon: prepared.dataUrl }).catch(() => {});
          onRefreshSpaces?.();
        }
      }
      patchBackupCache((prev) => ({
        ...prev,
        spaces: { ...prev.spaces, [spKey]: entry },
      }));
    },
    [cloudWorkspace, hubConnected, onRefreshSpaces, patchBackupCache],
  );

  const removeSpaceLogo = useCallback(
    async (space: UnifiedSpace) => {
      if (
        cloudWorkspace?.status === "connected" &&
        cloudWorkspace.deleteTeamLogo &&
        space.cloudListId
      ) {
        try {
          await cloudWorkspace.deleteTeamLogo(space.cloudListId);
        } catch (err) {
          if (err instanceof CloudApiError && err.status === 403) {
            throw err;
          }
        }
      }

      const spKey = space.cloudListId || space.localSpaceId || space.id;
      const settingKey = spaceLogoSettingKey(space);
      if (hubConnected) {
        await updateSettings({ [settingKey]: "" });
        if (space.localSpaceId) {
          await updateSpace(space.localSpaceId, { icon: null }).catch(() => {});
          onRefreshSpaces?.();
        }
      }
      patchBackupCache((prev) => {
        const nextSpaces = { ...prev.spaces };
        delete nextSpaces[spKey];
        if (space.localSpaceId) delete nextSpaces[space.localSpaceId];
        delete nextSpaces[space.id];
        return { ...prev, spaces: nextSpaces };
      });
    },
    [cloudWorkspace, hubConnected, onRefreshSpaces, patchBackupCache],
  );

  return {
    backups,
    orgLogo,
    enrichSpacesWithLogos,
    uploadOrgLogo,
    removeOrgLogo,
    uploadSpaceLogo,
    removeSpaceLogo,
  };
}
