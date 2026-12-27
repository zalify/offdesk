// Remote access to the Hub on this computer through Offdesk's relay: what
// `offdesk-hub cloud …` does (docs/managed-connections.md), run by the desktop app for the
// person. It is on by default for an Offdesk account with access to it: once they are
// signed in, the app registers this Hub with the account, moves it to the relay and checks
// the connection. Turning it off (`cloud disable`) is remembered by the Cloud, which keeps
// the Hub revoked, so the app doesn't turn it on again by itself.

import { CloudWebApiError } from "./cloudWebApi";

export type RemoteAction = "status" | "login" | "login-status" | "enable" | "check" | "disable";

/** What `offdesk-hub cloud <action>` prints (crates/hub/src/cloud.rs). */
export interface RemoteStatus {
  id?: string;
  state:
    | "unregistered"
    | "pending"
    | "approved"
    | "expired"
    | "provisioning"
    | "active"
    | "revoking"
    | "revoked";
  url?: string;
  local_enabled?: boolean;
  verified?: boolean;
  user_code?: string;
}

export type RemoteAccess =
  /** On, and a phone was shown to reach this Hub through it. */
  | { state: "ready"; url: string | null }
  /** On; the connection hasn't passed its check yet (the connector keeps trying). */
  | { state: "verifying" }
  /** Turned off by the person. */
  | { state: "off" }
  /** The account has no access to remote access (it is by invitation). */
  | { state: "no-access" }
  /** The account's Hub is another computer; an account has one. */
  | { state: "other-computer" }
  | { state: "failed"; message: string };

export interface RemoteAccessDeps {
  /** `offdesk-hub cloud <action>` on this computer; rejects with the CLI's own message. */
  run(action: RemoteAction): Promise<RemoteStatus>;
  /** Whether the signed-in account may have a Hub. */
  hasAccess(): Promise<boolean>;
  /** Approves this Hub's sign-in code for the signed-in account (POST /api/connect). */
  approve(code: string): Promise<void>;
  wait(ms: number): Promise<void>;
  /** How many times a connection just turned on is checked, five seconds apart. */
  checks?: number;
}

const CHECK_EVERY_MS = 5_000;

const isReady = (status: RemoteStatus) =>
  status.state === "active" && Boolean(status.local_enabled) && Boolean(status.verified);

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * Brings remote access to the state it should be in and says which that is. Safe to run
 * again: a ready connection is only read. `force` turns it on although the person turned
 * it off (they asked to turn it back on).
 */
export async function ensureRemoteAccess(
  deps: RemoteAccessDeps,
  options: { force?: boolean } = {},
): Promise<RemoteAccess> {
  try {
    // Fails for a Hub registered here that the Cloud doesn't know yet (a sign-in that
    // was never approved): signing in again picks that up.
    let status = await deps.run("status").catch(() => null);
    if (!status || status.state === "unregistered") {
      if (!(await deps.hasAccess())) return { state: "no-access" };
      const login = await deps.run("login");
      if (login.state === "pending") {
        if (!login.user_code) return { state: "failed", message: "The sign-in code is missing" };
        try {
          await deps.approve(login.user_code);
        } catch (cause) {
          if (cause instanceof CloudWebApiError && cause.code === "one_hub_per_account") {
            return { state: "other-computer" };
          }
          if (cause instanceof CloudWebApiError && cause.code === "invitation_required") {
            return { state: "no-access" };
          }
          throw cause;
        }
        const approved = await deps.run("login-status");
        if (approved.state !== "approved") {
          return { state: "failed", message: "Offdesk Cloud did not accept this computer" };
        }
      } else if (login.state !== "approved") {
        return { state: "failed", message: "Offdesk Cloud did not accept this computer" };
      }
      status = await deps.run("status");
    }
    if (isReady(status)) return { state: "ready", url: status.url ?? null };

    const turnedOff = status.state === "revoked" || status.state === "revoking";
    if (turnedOff && !options.force) return { state: "off" };

    let justTurnedOn = false;
    if (turnedOff || !status.local_enabled) {
      status = await deps.run("enable");
      justTurnedOn = true;
    }
    // Only a check that passes tells phones about the address. Right after turning it on
    // the relay needs a moment; later one look is enough, the next run looks again.
    const checks = justTurnedOn ? deps.checks ?? 12 : 1;
    for (let attempt = 0; attempt < checks; attempt++) {
      if (justTurnedOn) await deps.wait(CHECK_EVERY_MS);
      const checked = await deps.run("check").catch(() => null);
      if (checked && isReady(checked)) return { state: "ready", url: checked.url ?? null };
    }
    return { state: "verifying" };
  } catch (cause) {
    return { state: "failed", message: message(cause) };
  }
}

/**
 * When to run `ensureRemoteAccess` again by itself, or `false` to leave it: a connection
 * still being checked soon, a failure less and less often (the network may be away, or
 * this Hub can't have remote access at all).
 */
export function remoteAccessRetryMs(access: RemoteAccess | undefined, runs: number): number | false {
  if (!access) return false;
  if (access.state === "verifying") return 30_000;
  if (access.state === "failed") return Math.min(60_000 * 2 ** Math.max(0, runs - 1), 30 * 60_000);
  return false;
}
