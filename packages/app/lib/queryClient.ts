import { QueryClient } from "@tanstack/react-query";

/**
 * Shared TanStack Query client for ODK client-side SWR caching.
 * - Defaults to instant cache hits (`staleTime: 15s`, `gcTime: 10m`)
 * - Automatically revalidates from the network on window focus & reconnect
 * - Live mutations arrive via Hub WebSocket `/ws/events` push (`transcript_delta` & state events)
 */
export const odkQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: false,
    },
  },
});

export const odkQueryKeys = {
  transcript: (machineId: string, terminalId: string) =>
    ["odk", "transcript", machineId, terminalId] as const,
  hubBootstrap: () => ["odk", "hub-bootstrap"] as const,
  cloudListTasks: (baseUrl: string, listKey: string) =>
    ["odk", "cloud-list-tasks", baseUrl, listKey] as const,
  cloudCanvas: (baseUrl: string, canvasId: string) =>
    ["odk", "cloud-canvas", baseUrl, canvasId] as const,
} as const;
