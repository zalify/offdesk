import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { odkQueryKeys } from "./queryClient";
import type {
  HubVersionInfo,
  InstalledAgent,
  MachineModelUsageSnapshot,
} from "@offdesk/shared";
import {
  getHubVersion,
  listMachineAgents,
  listMachinesUsage,
  refreshAllMachinesUsage,
  refreshMachineUsage,
  upgradeHub as upgradeHubApi,
  upgradeMachineAgentCli,
  upgradeMachineNode,
} from "./terminalBotsApi";
import {
  extractCliSemver,
  parseCliUpgradeCompletedMessage,
  parseCliUpgradeTarget,
  subscribeMachineUpgradeProgress,
  type CliUpgradeAgent,
} from "./upgradeProgressEvents";

export const MACHINES_USAGE_QUERY_KEY = ["offdesk", "machines-model-usage"] as const;
export const HUB_VERSION_QUERY_KEY = odkQueryKeys.hubVersion();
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

export interface CliUpgradeState {
  status: "updating" | "upgraded" | "already_latest" | "completed" | "error";
  fromVersion?: string;
  toVersion?: string;
  message?: string;
  updatedAtMs: number;
}

export function cliUpgradeKey(machineId: string, agent: string): string {
  return `${machineId}:${agent}`;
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
  cliUpgradeStates: Record<string, CliUpgradeState>;
  hubUpgradeState: MachineUpgradeState | null;
  refresh: (machineId?: string) => Promise<void>;
  upgradeMachine: (machineId: string, targetVersion?: string) => Promise<void>;
  upgradeAgentCli: (machineId: string, agent: CliUpgradeAgent) => Promise<void>;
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

function buildVersionMapFromAgents(
  machineId: string,
  agents: readonly InstalledAgent[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of agents) {
    const ver = extractCliSemver(item.version);
    if (ver) {
      out[cliUpgradeKey(machineId, item.agent)] = ver;
    }
  }
  return out;
}

export function useMachineModelUsage(enabled = true): UseMachineModelUsageResult {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [upgradingMachines, setUpgradingMachines] = useState<
    Record<string, MachineUpgradeState>
  >({});
  const [cliUpgradeStates, setCliUpgradeStates] = useState<
    Record<string, CliUpgradeState>
  >({});
  const [fallbackCliVersions, setFallbackCliVersions] = useState<
    Record<string, string>
  >({});
  const [hubUpgradeState, setHubUpgradeState] =
    useState<MachineUpgradeState | null>(null);

  const cliUpgradeStatesRef = useRef(cliUpgradeStates);
  cliUpgradeStatesRef.current = cliUpgradeStates;
  const cliFallbackTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const fetchedMachinesRef = useRef<Set<string>>(new Set());

  const hasActiveCliUpgrades = Object.values(cliUpgradeStates).some(
    (s) => s.status === "updating",
  );
  const hasActiveUpgrades =
    hubUpgradeState?.status === "upgrading" ||
    hasActiveCliUpgrades ||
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

  const rawSnapshots = query.data ?? [];
  const hubVersion = versionQuery.data ?? null;
  const latestVersion = hubVersion?.latest || hubVersion?.hub || null;

  // Backward-compatible CLI version enrichment for Hubs that don't yet populate
  // `ProviderModelUsage.cli_version` directly on `/api/machines/usage`.
  useEffect(() => {
    if (!enabled || rawSnapshots.length === 0) return;
    const toFetch = rawSnapshots.filter((snap) => {
      if (!snap.online) return false;
      const providers = snap.usage?.providers ?? [];
      const needsVersion = providers.some((p) => !p.cli_version);
      return needsVersion && !fetchedMachinesRef.current.has(snap.machine_id);
    });
    if (toFetch.length === 0) return;

    let cancelled = false;
    for (const snap of toFetch) {
      fetchedMachinesRef.current.add(snap.machine_id);
      void listMachineAgents(snap.machine_id)
        .then((agents) => {
          if (cancelled || agents.length === 0) return;
          const mapped = buildVersionMapFromAgents(snap.machine_id, agents);
          if (Object.keys(mapped).length > 0) {
            setFallbackCliVersions((prev) => ({ ...prev, ...mapped }));
          }
        })
        .catch(() => {
          fetchedMachinesRef.current.delete(snap.machine_id);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [enabled, rawSnapshots]);

  const snapshots = useMemo<MachineModelUsageSnapshot[]>(() => {
    if (Object.keys(fallbackCliVersions).length === 0) return rawSnapshots;
    return rawSnapshots.map((snap) => {
      if (!snap.usage) return snap;
      let changed = false;
      const providers = snap.usage.providers.map((p) => {
        if (p.cli_version) return p;
        const fallback = fallbackCliVersions[cliUpgradeKey(snap.machine_id, p.agent)];
        if (!fallback) return p;
        changed = true;
        return { ...p, cli_version: fallback };
      });
      return changed ? { ...snap, usage: { ...snap.usage, providers } } : snap;
    });
  }, [fallbackCliVersions, rawSnapshots]);

  const snapshotsRef = useRef(snapshots);
  snapshotsRef.current = snapshots;

  const clearCliFallbackTimer = useCallback((key: string) => {
    const existing = cliFallbackTimersRef.current[key];
    if (existing) {
      clearTimeout(existing);
      delete cliFallbackTimersRef.current[key];
    }
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of Object.values(cliFallbackTimersRef.current)) {
        clearTimeout(timer);
      }
      cliFallbackTimersRef.current = {};
    };
  }, []);

  // Listen for live `machine_upgrade_progress` WS events for agent CLIs.
  useEffect(() => {
    if (!enabled) return;
    return subscribeMachineUpgradeProgress((ev) => {
      const agent = parseCliUpgradeTarget(ev.target_version);
      if (!agent) return;
      const key = cliUpgradeKey(ev.machine_id, agent);

      if (ev.stage === "failed") {
        clearCliFallbackTimer(key);
        setCliUpgradeStates((prev) => ({
          ...prev,
          [key]: {
            status: "error",
            fromVersion: prev[key]?.fromVersion,
            message: ev.message || undefined,
            updatedAtMs: Date.now(),
          },
        }));
        return;
      }

      if (ev.stage === "completed") {
        clearCliFallbackTimer(key);
        const beforeVersion = cliUpgradeStatesRef.current[key]?.fromVersion;
        void listMachineAgents(ev.machine_id)
          .then((agents) => {
            const mapped = buildVersionMapFromAgents(ev.machine_id, agents);
            if (Object.keys(mapped).length > 0) {
              setFallbackCliVersions((prev) => ({ ...prev, ...mapped }));
            }
            const afterVersion = mapped[key];
            const parsed = parseCliUpgradeCompletedMessage(
              ev.message,
              beforeVersion,
              afterVersion,
            );
            setCliUpgradeStates((prev) => ({
              ...prev,
              [key]: {
                status: parsed.kind,
                fromVersion:
                  parsed.kind === "upgraded"
                    ? parsed.fromVersion ?? beforeVersion
                    : beforeVersion,
                toVersion:
                  parsed.kind === "upgraded"
                    ? parsed.toVersion ?? afterVersion
                    : parsed.version ?? afterVersion,
                message: ev.message || undefined,
                updatedAtMs: Date.now(),
              },
            }));
            void queryClient.invalidateQueries({ queryKey: MACHINES_USAGE_QUERY_KEY });
          })
          .catch(() => {
            const parsed = parseCliUpgradeCompletedMessage(ev.message, beforeVersion);
            setCliUpgradeStates((prev) => ({
              ...prev,
              [key]: {
                status: parsed.kind,
                fromVersion:
                  parsed.kind === "upgraded"
                    ? parsed.fromVersion ?? beforeVersion
                    : beforeVersion,
                toVersion:
                  parsed.kind === "upgraded" ? parsed.toVersion : parsed.version,
                message: ev.message || undefined,
                updatedAtMs: Date.now(),
              },
            }));
            void queryClient.invalidateQueries({ queryKey: MACHINES_USAGE_QUERY_KEY });
          });
        return;
      }

      setCliUpgradeStates((prev) => ({
        ...prev,
        [key]: {
          status: "updating",
          fromVersion: prev[key]?.fromVersion,
          message: ev.message || undefined,
          updatedAtMs: Date.now(),
        },
      }));
    });
  }, [clearCliFallbackTimer, enabled, queryClient]);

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
      // Look for a new release now too, instead of the Hub's hourly check
      const versionNow = queryClient
        .fetchQuery({
          queryKey: HUB_VERSION_QUERY_KEY,
          queryFn: ({ signal }) => getHubVersion(signal, true),
          staleTime: 0,
        })
        .catch(() => undefined);
      try {
        if (machineId) {
          fetchedMachinesRef.current.delete(machineId);
          await refreshMachineUsage(machineId);
        } else {
          fetchedMachinesRef.current.clear();
          await refreshAllMachinesUsage();
        }
        await new Promise((resolve) => setTimeout(resolve, 2200));
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: MACHINES_USAGE_QUERY_KEY }),
          versionNow,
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

  const upgradeAgentCli = useCallback(
    async (machineId: string, agent: CliUpgradeAgent) => {
      const key = cliUpgradeKey(machineId, agent);
      const snap = snapshotsRef.current.find((s) => s.machine_id === machineId);
      const beforeVersion = snap?.usage?.providers.find(
        (p) => p.agent === agent,
      )?.cli_version;

      clearCliFallbackTimer(key);
      setCliUpgradeStates((prev) => ({
        ...prev,
        [key]: {
          status: "updating",
          fromVersion: beforeVersion,
          updatedAtMs: Date.now(),
        },
      }));

      try {
        await upgradeMachineAgentCli(machineId, agent);
        // Fallback reconciliation in case WS progress events are unavailable
        // (e.g., older node or transient WS drop).
        cliFallbackTimersRef.current[key] = setTimeout(() => {
          delete cliFallbackTimersRef.current[key];
          if (cliUpgradeStatesRef.current[key]?.status !== "updating") return;
          void listMachineAgents(machineId)
            .then((agents) => {
              const mapped = buildVersionMapFromAgents(machineId, agents);
              if (Object.keys(mapped).length > 0) {
                setFallbackCliVersions((prev) => ({ ...prev, ...mapped }));
              }
              const afterVersion = mapped[key];
              const outcome = parseCliUpgradeCompletedMessage(
                null,
                beforeVersion,
                afterVersion,
              );
              setCliUpgradeStates((prev) => {
                if (prev[key]?.status !== "updating") return prev;
                return {
                  ...prev,
                  [key]: {
                    status: outcome.kind,
                    fromVersion:
                      outcome.kind === "upgraded"
                        ? outcome.fromVersion ?? beforeVersion
                        : beforeVersion,
                    toVersion:
                      outcome.kind === "upgraded"
                        ? outcome.toVersion ?? afterVersion
                        : outcome.version ?? afterVersion,
                    updatedAtMs: Date.now(),
                  },
                };
              });
              void queryClient.invalidateQueries({
                queryKey: MACHINES_USAGE_QUERY_KEY,
              });
            })
            .catch(() => {
              setCliUpgradeStates((prev) => {
                if (prev[key]?.status !== "updating") return prev;
                return {
                  ...prev,
                  [key]: {
                    status: "completed",
                    fromVersion: beforeVersion,
                    toVersion: beforeVersion,
                    updatedAtMs: Date.now(),
                  },
                };
              });
            });
        }, 35_000);
      } catch (err) {
        clearCliFallbackTimer(key);
        setCliUpgradeStates((prev) => ({
          ...prev,
          [key]: {
            status: "error",
            fromVersion: beforeVersion,
            message:
              err instanceof Error
                ? err.message
                : "Update failed",
            updatedAtMs: Date.now(),
          },
        }));
      }
    },
    [clearCliFallbackTimer, queryClient],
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
    cliUpgradeStates,
    hubUpgradeState,
    refresh,
    upgradeMachine,
    upgradeAgentCli,
    upgradeHub,
  };
}
