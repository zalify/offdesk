// Persisted UI state of the desktop Team home: the Team section's collapse state (per Space),
// the 「终端」 section's collapse state, and whether the ledger is docked on the right.

const TEAM_COLLAPSED_PREFIX = "offdesk:team-collapsed:";
const TERMINALS_COLLAPSED_KEY = "offdesk:sidebar-terminals-collapsed";
const LEDGER_DOCKED_KEY = "offdesk:ledger-docked";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked storage: the choice lasts this page only.
  }
}

export function teamCollapsedKey(spaceId: string | null): string {
  return `${TEAM_COLLAPSED_PREFIX}${spaceId ?? "default"}`;
}

/** The stored choice for a Space, or null when the user never made one. */
export function readTeamCollapsed(spaceId: string | null): boolean | null {
  const raw = read(teamCollapsedKey(spaceId));
  if (raw === "1") return true;
  if (raw === "0") return false;
  return null;
}

export function writeTeamCollapsed(spaceId: string | null, collapsed: boolean): void {
  write(teamCollapsedKey(spaceId), collapsed ? "1" : "0");
}

/** An explicit choice wins; otherwise a Space with Bots opens expanded and an empty one collapsed. */
export function resolveTeamCollapsed(stored: boolean | null, hasBots: boolean): boolean {
  return stored ?? !hasBots;
}

export function readTerminalsCollapsed(): boolean {
  return read(TERMINALS_COLLAPSED_KEY) === "1";
}

export function writeTerminalsCollapsed(collapsed: boolean): void {
  write(TERMINALS_COLLAPSED_KEY, collapsed ? "1" : "0");
}

export function readLedgerDocked(): boolean {
  return read(LEDGER_DOCKED_KEY) === "1";
}

export function writeLedgerDocked(docked: boolean): void {
  write(LEDGER_DOCKED_KEY, docked ? "1" : "0");
}
