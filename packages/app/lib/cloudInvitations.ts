import { useQuery } from "@tanstack/react-query";

import { CloudClient, loadCloudConfig, type CloudMyInvitation } from "./cloudClient";
import { odkQueryClient, odkQueryKeys } from "./queryClient";

const EMPTY: CloudMyInvitation[] = [];
/** How often a signed-in app looks for new invitations. */
const CHECK_EVERY_MS = 5 * 60_000;

function client(): CloudClient | null {
  const cfg = loadCloudConfig();
  return cfg?.token ? new CloudClient({ baseUrl: cfg.baseUrl, token: cfg.token }) : null;
}

/** Keeps the invitations to this person fresh while signed in to Cloud (call once). */
export function useCloudInvitationsSync(signedIn: boolean): void {
  useQuery<CloudMyInvitation[]>(
    {
      queryKey: odkQueryKeys.cloudInvitations(),
      queryFn: async () => (await client()?.listMyInvitations()) ?? EMPTY,
      enabled: signedIn,
      refetchInterval: CHECK_EVERY_MS,
      refetchOnWindowFocus: true,
      staleTime: 60_000,
    },
    odkQueryClient,
  );
}

/** The Space invitations waiting for this person (empty while signed out). */
export function useCloudInvitations(): CloudMyInvitation[] {
  const query = useQuery<CloudMyInvitation[]>(
    {
      queryKey: odkQueryKeys.cloudInvitations(),
      queryFn: () =>
        odkQueryClient.getQueryData<CloudMyInvitation[]>(odkQueryKeys.cloudInvitations()) ?? EMPTY,
      enabled: false,
      staleTime: Infinity,
    },
    odkQueryClient,
  );
  return query.data ?? EMPTY;
}

/** Accept or decline one; it leaves the list either way. Returns the Space joined. */
export async function answerCloudInvitation(
  invitation: CloudMyInvitation,
  accept: boolean,
): Promise<{ id: string; role: string } | null> {
  const c = client();
  if (!c) throw new Error("Not signed in to Offdesk Cloud");
  const result = await c.answerInvitation(invitation.id, accept);
  odkQueryClient.setQueryData<CloudMyInvitation[]>(odkQueryKeys.cloudInvitations(), (prev) =>
    (prev ?? EMPTY).filter((i) => i.id !== invitation.id),
  );
  return result.team ?? null;
}

/** Clear the list (signing out). */
export function clearCloudInvitations(): void {
  odkQueryClient.setQueryData<CloudMyInvitation[]>(odkQueryKeys.cloudInvitations(), EMPTY);
}
