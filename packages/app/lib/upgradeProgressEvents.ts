import type { BrowserEvent } from "@offdesk/shared";

export type CliUpgradeAgent = "claude" | "codex" | "antigravity";

export type MachineUpgradeProgressEvent = BrowserEvent.MachineUpgradeProgress;

type Listener = (event: MachineUpgradeProgressEvent) => void;

const listeners = new Set<Listener>();

export function emitMachineUpgradeProgress(
  event: MachineUpgradeProgressEvent,
): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Never let one subscriber break others.
    }
  }
}

export function subscribeMachineUpgradeProgress(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Maps a `MachineUpgradeProgress.target_version` string such as
 * `"claude-cli"`, `"codex-cli"`, or `"agy-cli"` to its `CliUpgradeAgent`.
 */
export function parseCliUpgradeTarget(
  targetVersion: string | undefined | null,
): CliUpgradeAgent | null {
  switch ((targetVersion ?? "").trim().toLowerCase()) {
    case "claude-cli":
      return "claude";
    case "codex-cli":
      return "codex";
    case "agy-cli":
    case "antigravity-cli":
      return "antigravity";
    default:
      return null;
  }
}

/**
 * Extracts the first `major.minor.patch` semver token from a CLI `--version` string
 * (e.g. `"2.1.307 (Claude Code)"` -> `"2.1.307"`, `"codex-cli 0.122.0"` -> `"0.122.0"`).
 */
export function extractCliSemver(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const m = /\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(raw);
  return m?.[1] ?? null;
}

export type ParsedCliUpgradeOutcome =
  | { kind: "upgraded"; fromVersion?: string; toVersion?: string }
  | { kind: "already_latest"; version?: string }
  | { kind: "completed"; version?: string };

/**
 * Parses the node's `UpgradeStage::Completed` message into a structured outcome
 * so the UI can clearly tell the user whether the CLI was already up to date or
 * actually upgraded (from -> to).
 */
export function parseCliUpgradeCompletedMessage(
  rawMessage: string | undefined | null,
  beforeVersion?: string | null,
  afterVersion?: string | null,
): ParsedCliUpgradeOutcome {
  const msg = (rawMessage ?? "").trim();

  const updatedRange = /Updated\s+v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)\s*->\s*v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/i.exec(
    msg,
  );
  if (updatedRange?.[1] && updatedRange?.[2]) {
    return {
      kind: "upgraded",
      fromVersion: updatedRange[1],
      toVersion: updatedRange[2],
    };
  }

  const already = /already up[- ]to[- ]date(?:\s*\(v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)\))?/i.exec(
    msg,
  );
  if (already) {
    return {
      kind: "already_latest",
      version: already[1] || afterVersion || beforeVersion || undefined,
    };
  }

  const updatedTo = /Updated to\s+v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/i.exec(
    msg,
  );
  if (updatedTo?.[1]) {
    if (beforeVersion && beforeVersion === updatedTo[1]) {
      return { kind: "already_latest", version: updatedTo[1] };
    }
    return {
      kind: "upgraded",
      fromVersion: beforeVersion || undefined,
      toVersion: updatedTo[1],
    };
  }

  if (beforeVersion && afterVersion) {
    if (beforeVersion === afterVersion) {
      return { kind: "already_latest", version: afterVersion };
    }
    return {
      kind: "upgraded",
      fromVersion: beforeVersion,
      toVersion: afterVersion,
    };
  }

  return {
    kind: "completed",
    version: afterVersion || beforeVersion || undefined,
  };
}
