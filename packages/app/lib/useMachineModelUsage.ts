import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MachineModelUsageSnapshot } from "@offdesk/shared";
import {
  listMachinesUsage,
  refreshAllMachinesUsage,
  refreshMachineUsage,
} from "./terminalBotsApi";

export const MACHINES_USAGE_QUERY_KEY = ["offdesk", "machines-model-usage"] as const;

export interface UseMachineModelUsageResult {
  snapshots: MachineModelUsageSnapshot[];
  byMachineId: Record<string, MachineModelUsageSnapshot>;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: (machineId?: string) => Promise<void>;
}

export function useMachineModelUsage(enabled = true): UseMachineModelUsageResult {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);

  const query = useQuery<MachineModelUsageSnapshot[], Error>({
    queryKey: MACHINES_USAGE_QUERY_KEY,
    queryFn: ({ signal }) => listMachinesUsage(signal),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: enabled ? 90_000 : false,
    retry: 1,
  });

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
        // Give nodes a brief moment to collect and push their fresh snapshot to Hub.
        await new Promise((resolve) => setTimeout(resolve, 2200));
        await queryClient.invalidateQueries({ queryKey: MACHINES_USAGE_QUERY_KEY });
      } catch {
        // Fallback: still re-read whatever Hub currently has cached.
        await queryClient.invalidateQueries({ queryKey: MACHINES_USAGE_QUERY_KEY });
      } finally {
        setRefreshing(false);
      }
    },
    [queryClient, refreshing],
  );

  const snapshots = query.data ?? [];
  const byMachineId: Record<string, MachineModelUsageSnapshot> = {};
  for (const snap of snapshots) {
    byMachineId[snap.machine_id] = snap;
  }

  return {
    snapshots,
    byMachineId,
    loading: query.isLoading,
    refreshing,
    error: query.error?.message ?? null,
    refresh,
  };
}
