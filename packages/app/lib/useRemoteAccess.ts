// Remote access on the computer that is the Hub (lib/remoteAccess.ts): turned on once
// the person is signed in to Offdesk, kept as server state under `odkQueryKeys.remoteAccess`
// so the settings card and the phone panel read the same answer.

import { useMutation, useQuery } from "@tanstack/react-query";
import { loadCloudConfig, type CloudWorkspaceState } from "./cloudClient";
import { USES_OFFDESK_CLOUD } from "./cloudEndpoints";
import { createCloudWebClient } from "./cloudWebApi";
import { desktopRole, isDesktopShell } from "./desktopHub";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";
import {
  ensureRemoteAccess,
  remoteAccessRetryMs,
  type RemoteAccess,
  type RemoteAccessDeps,
  type RemoteAction,
  type RemoteStatus,
} from "./remoteAccess";
import { isSecureConnection } from "./secureTransport";

type CloudSession = Pick<CloudWorkspaceState, "status" | "isSelfHosted" | "baseUrl" | "me">;

async function runCloudAction(action: RemoteAction): Promise<RemoteStatus> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<RemoteStatus>("cloud_action", { action });
  } catch (cause) {
    // The shell rejects with the Hub CLI's message as a string
    throw cause instanceof Error ? cause : new Error(String(cause));
  }
}

function remoteAccessDeps(apiOrigin: string): RemoteAccessDeps {
  const client = createCloudWebClient({
    apiOrigin,
    getToken: () => loadCloudConfig()?.token ?? null,
  });
  return {
    run: runCloudAction,
    hasAccess: async () => Boolean((await client.getMe())?.account?.enabled),
    approve: async (code) => {
      await client.approveConnect(code);
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/**
 * Where remote access can be managed: the desktop app that is the Hub, looking at its
 * own Hub. `signedIn` adds an Offdesk account on Offdesk's own Cloud (the relay is its).
 */
export function useRemoteAccess(cloud: CloudSession | undefined) {
  const shell = isDesktopShell();
  const role = useQuery(
    { queryKey: odkQueryKeys.desktopRole(), enabled: shell, queryFn: desktopRole },
    odkQueryClient,
  );
  const onHub = shell && role.data === "hub" && !isSecureConnection();
  const userId = cloud?.me?.id ?? "";
  // The relay is Offdesk's own: a private Cloud deployment has none to turn on
  const offdeskCloud = USES_OFFDESK_CLOUD && !cloud?.isSelfHosted;
  const signedIn = offdeskCloud && cloud?.status === "connected" && userId !== "";
  const queryKey = odkQueryKeys.remoteAccess(userId);
  const deps = () => remoteAccessDeps(cloud?.baseUrl ?? "");

  const query = useQuery<RemoteAccess>(
    {
      queryKey,
      enabled: onHub && signedIn,
      queryFn: () => ensureRemoteAccess(deps()),
      // One run settles it; only a connection still being checked, or a failure, runs again
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: (current) =>
        remoteAccessRetryMs(current.state.data, current.state.dataUpdateCount),
    },
    odkQueryClient,
  );

  const turnOn = useMutation(
    {
      mutationFn: () => ensureRemoteAccess(deps(), { force: true }),
      onSuccess: (next) => setSharedQueryData<RemoteAccess>(queryKey, next, next),
    },
    odkQueryClient,
  );
  const turnOff = useMutation(
    {
      mutationFn: async (): Promise<RemoteAccess> => {
        await runCloudAction("disable");
        return { state: "off" };
      },
      onSuccess: (next) => setSharedQueryData<RemoteAccess>(queryKey, next, next),
    },
    odkQueryClient,
  );

  return {
    /** This app manages remote access for the Hub it shows, through Offdesk's relay. */
    onHub: onHub && offdeskCloud,
    signedIn,
    access: onHub && signedIn ? query.data : undefined,
    /** The first run, or one asked for by hand, is under way. */
    working: (onHub && signedIn && query.isPending) || turnOn.isPending || turnOff.isPending,
    error: turnOff.error ? String(turnOff.error.message) : null,
    turnOn: () => turnOn.mutate(),
    turnOff: () => turnOff.mutate(),
  };
}
