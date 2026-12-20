// The hub machine's services as the desktop shell found them at launch
// (src-tauri/src/bundled_services.rs): whether they run the copy the app
// manages (which follows Hub releases on its own), the app's own version and
// the copy's, what it seeded, moved and restarted, and what went wrong.
// The check runs in the background after launch, so this asks until it has
// finished.

import { useEffect, useSyncExternalStore } from "react";

import type { ManagedUpdateOutcome } from "./api";
import { isDesktopShell } from "./desktopHub";

export interface BundledServices {
  done: boolean;
  /** The hub service runs the managed copy, so it follows Hub releases. */
  bundled: boolean;
  /** The app (native shell) itself; absent from shells before 0.57. */
  app_version?: string | null;
  /** The managed copy's versions: what the services run. */
  hub_version: string | null;
  node_version: string | null;
  /** What this app ships, which seeds the copy. */
  bundled_hub_version?: string | null;
  bundled_node_version?: string | null;
  auto_follow?: boolean;
  last_update?: ManagedUpdateOutcome | null;
  /** This machine's node id, to find its row among the hub's machines. */
  machine_id: string | null;
  seeded?: string[];
  moved?: string[];
  restarted: string[];
  /** "couldn't restart the hub: …" */
  error: string | null;
}

let state: BundledServices | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;
let polling = false;

async function poll() {
  if (polling || !isDesktopShell()) return;
  polling = true;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    for (let tries = 0; tries < 60; tries++) {
      const next = await invoke<BundledServices>("bundled_services").catch(() => null);
      if (!next) return;
      if (next.done) {
        state = next;
        listeners.forEach((listener) => listener());
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  } finally {
    polling = false;
  }
}

/** null until the shell has finished looking (and outside the desktop app). */
export function useBundledServices(): BundledServices | null {
  useEffect(() => {
    if (!state) void poll();
  }, []);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
