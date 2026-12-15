import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { HubVersionInfo, MachineModelUsageSnapshot } from "@offdesk/shared";
import {
  getHubVersion,
  listMachinesUsage,
  refreshAllMachinesUsage,
  refreshMachineUsage,
  upgradeHub as upgradeHubApi,
  upgradeMachineNode,
} from "./terminalBotsApi";

export const MACHINES_USAGE_QUERY_KEY = ["offdesk", "machines-model-usage"] as const;
export const HUB_VERSION_QUERY_KEY = ["offdesk", "hub-version"] as const;
/** Remote one-click Hub/Node upgrade routes were introduced in Hub v0.49.6. */
export const REMOTE_UPGRADE_MIN_HUB_VERSION = "0.49.6";
export const HUB_REMOTE_UPGRADE_UNSUPPORTED = "HUB_REMOTE_UPGRADE_UNSUPPORTED";

function isBareNotFoundUpgradeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /^(404|405):\s*$/i.test(msg.trim()) || /method not allowed/i.test(msg);
}

export interface MachineUpgradeState {
  status: "upgrading" | "error";
  targetVersion: string;
  message?: string;
}

export interface UseMachineModelUsageResult {
  snapshots: MachineModelUsageSnapshot[];
  byMachineId: Record<string, MachineModelUsageSnapshot>;
  hubVersion: HubVersionInfo | null;
  /** Highest known target version (`latest` release, falling back to Hub's own version). */
  latestVersion: string | null;
  /** True when the connected Hub is >= v0.49.6 and exposes remote upgrade endpoints. */
  hubSupportsRemoteUpgrade: boolean;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  upgradingMachines: Record<string, MachineUpgradeState>;
  hubUpgradeState: MachineUpgradeState | null;
  refresh: (machineId?: string) => Promise<void>;
  upgradeMachine: (machineId: string, targetVersion?: string) => Promise<void>;
  upgradeHub: (targetVersion?: string) => Promise<void>;
}

export function isVersionBehind(
  current: string | undefined | null,
  target: string | undefined | null,
): boolean {
  if (!target) return false;
  if (!current) return true;
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, "")
      .split(".")
      .slice(0, 3)
      .map((n) => Number.parseInt(n, 10) || 0);
  const [cMaj = 0, cMin = 0, cPat = 0] = parse(current);
  const [tMaj = 0, tMin = 0, tPat = 0] = parse(target);
  if (tMaj !== cMaj) return tMaj > cMaj;
  if (tMin !== cMin) return tMin > cMin;
  return tPat > cPat;
}

export function useMachineModelUsage(enabled = true): UseMachineModelUsageResult {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [upgradingMachines, setUpgradingMachines] = useState<
    Record<string, MachineUpgradeState>
  >({});
  const [hubUpgradeState, setHubUpgradeState] =
    useState<MachineUpgradeState | null>(null);

  const hasActiveUpgrades =
    hubUpgradeState?.status === "upgrading" ||
    Object.values(upgradingMachines).some((s) => s.status === "upgrading");

  const query = useQuery<MachineModelUsageSnapshot[], Error>({
    queryKey: MACHINES_USAGE_QUERY_KEY,
    queryFn: ({ signal }) => listMachinesUsage(signal),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: enabled ? (hasActiveUpgrades ? 4_000 : 90_000) : false,
    retry: 1,
  });

  const versionQuery = useQuery<HubVersionInfo, Error>({
    queryKey: HUB_VERSION_QUERY_KEY,
    queryFn: ({ signal }) => getHubVersion(signal),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: enabled && hubUpgradeState?.status === "upgrading" ? 4_000 : false,
    retry: 1,
  });

  const snapshots = query.data ?? [];
  const hubVersion = versionQuery.data ?? null;
  const latestVersion = hubVersion?.latest || hubVersion?.hub || null;

  // Auto-clear machine upgrade state once its reported node_version catches up.
  useEffect(() => {
    setUpgradingMachines((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [machineId, state] of Object.entries(prev)) {
        if (state.status !== "upgrading") continue;
        const snap = snapshots.find((s) => s.machine_id === machineId);
        if (snap?.online && !isVersionBehind(snap.node_version, state.targetVersion)) {
          delete next[machineId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [snapshots]);

  // Auto-clear hub upgrade state once hub version catches up.
  useEffect(() => {
    if (
      hubUpgradeState?.status === "upgrading" &&
      hubVersion &&
      !isVersionBehind(hubVersion.hub, hubUpgradeState.targetVersion)
    ) {
      setHubUpgradeState(null);
    }
  }, [hubUpgradeState, hubVersion]);

  const refresh = useCallback(
    async (machineId?: string) => {
      if (refreshing) return;
      setRefreshing(true);
      try {
        if (machineId) {
          await refreshMachineUsage(machineId);
        } else {
          await refreshAllMachinesUsage();
        }
        await new Promise((resolve) => setTimeout(resolve, 2200));
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: MACHINES_USAGE_QUERY_KEY }),
          queryClient.invalidateQueries({ queryKey: HUB_VERSION_QUERY_KEY }),
        ]);
      } catch {
        await queryClient.invalidateQueries({ queryKey: MACHINES_USAGE_QUERY_KEY });
      } finally {
        setRefreshing(false);
      }
    },
    [queryClient, refreshing],
  );

  const hubSupportsRemoteUpgrade =
    !hubVersion?.hub || !isVersionBehind(hubVersion.hub, REMOTE_UPGRADE_MIN_HUB_VERSION);

  const upgradeMachine = useCallback(
    async (machineId: string, targetVersion?: string) => {
      const target = targetVersion || latestVersion || "";
      if (!hubSupportsRemoteUpgrade) {
        setUpgradingMachines((prev) => ({
          ...prev,
          [machineId]: {
            status: "error",
            targetVersion: target,
            message: HUB_REMOTE_UPGRADE_UNSUPPORTED,
          },
        }));
        return;
      }
      setUpgradingMachines((prev) => ({
        ...prev,
        [machineId]: {
          status: "upgrading",
          targetVersion: target,
        },
      }));
      try {
        const res = await upgradeMachineNode(machineId, target || undefined);
        setUpgradingMachines((prev) => ({
          ...prev,
          [machineId]: {
            status: "upgrading",
            targetVersion: res.target_version,
          },
        }));
      } catch (err) {
        setUpgradingMachines((prev) => ({
          ...prev,
          [machineId]: {
            status: "error",
            targetVersion: target,
            message: isBareNotFoundUpgradeError(err)
              ? HUB_REMOTE_UPGRADE_UNSUPPORTED
              : err instanceof Error
                ? err.message
                : String(err),
          },
        }));
      }
    },
    [hubSupportsRemoteUpgrade, latestVersion],
  );

  const upgradeHub = useCallback(
    async (targetVersion?: string) => {
      const target = targetVersion || hubVersion?.latest || "";
      if (!hubSupportsRemoteUpgrade) {
        setHubUpgradeState({
          status: "error",
          targetVersion: target,
          message: HUB_REMOTE_UPGRADE_UNSUPPORTED,
        });
        return;
      }
      setHubUpgradeState({
        status: "upgrading",
        targetVersion: target,
      });
      try {
        const res = await upgradeHubApi(target || undefined);
        setHubUpgradeState({
          status: "upgrading",
          targetVersion: res.target_version,
        });
      } catch (err) {
        setHubUpgradeState({
          status: "error",
          targetVersion: target,
          message: isBareNotFoundUpgradeError(err)
            ? HUB_REMOTE_UPGRADE_UNSUPPORTED
            : err instanceof Error
              ? err.message
              : String(err),
        });
      }
    },
    [hubSupportsRemoteUpgrade, hubVersion?.latest],
  );

  const byMachineId: Record<string, MachineModelUsageSnapshot> = {};
  for (const snap of snapshots) {
    byMachineId[snap.machine_id] = snap;
  }

  return {
    snapshots,
    byMachineId,
    hubVersion,
    latestVersion,
    hubSupportsRemoteUpgrade,
    loading: query.isLoading,
    refreshing,
    error: query.error?.message ?? null,
    upgradingMachines,
    hubUpgradeState,
    refresh,
    upgradeMachine,
    upgradeHub,
  };
}
