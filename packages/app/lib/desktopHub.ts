// The desktop app as the machine that stays on: what the Tauri side offers
// (packages/desktop/src-tauri/src/role.rs), typed, plus the two small
// parsers the screens need. Nothing here runs outside the desktop shell.

import { isTauri, isTauriMobile } from "./platform";
import { setupText, type SetupText } from "./setupText";

export type DesktopRole = "hub" | "client";

export interface HubStatus {
  supported: boolean;
  bundled: boolean;
  hub_installed: boolean;
  node_installed: boolean;
  listening: boolean;
  // Absent on shells released before a hub could move off 4317.
  port?: number;
  // Optional only for compatibility with shells released before diagnostics.
  setup?: {
    hub_running: boolean;
    machine_registered: boolean;
    node_online: boolean;
    tmux_available: boolean;
    error?: string | null;
  };
}

export interface HubCandidate {
  interface: string;
  address: string;
  /** What a person calls it: `Wi-Fi “Home-5G”`, `Ethernet`. */
  label?: string | null;
}

export interface HubPortCheck {
  port: number;
  conflict: boolean;
  holder: { name: string; pid: number } | null;
  next_free: number | null;
}

export interface HubLink {
  url: string;
  link: string | null;
  short: string | null;
  candidates: HubCandidate[];
  public_url?: string | null;
  local_url?: string | null;
  secure_url?: string | null;
}

/** The desktop app, as opposed to the phone app or a browser tab. */
export function isDesktopShell(): boolean {
  return isTauri() && !isTauriMobile();
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export const desktopRole = () => invoke<DesktopRole | null>("desktop_role");
export const setDesktopRole = (role: DesktopRole) => invoke<void>("set_desktop_role", { role });
export const hubStatus = () => invoke<HubStatus>("hub_status");
export const hubLink = (baseUrl?: string) => invoke<HubLink>("hub_link", { baseUrl: baseUrl ?? null });
export const hubInstall = (baseUrl?: string, port?: number) => invoke<HubLink>("hub_install", { baseUrl: baseUrl ?? null, port: port ?? null });
/** Null from a shell that can't check: setup then goes on as it did before. */
export const hubPortCheck = () => invoke<HubPortCheck | undefined>("hub_port_check").then((check) => check ?? null, () => null);
export const hubUninstall = () => invoke<void>("hub_uninstall");

/**
 * The shell turned the call away before running it: "Command x not allowed by
 * ACL" from a release build, "x not allowed on window …" from a debug one. Its
 * permissions don't cover this page, so the page's other calls to the shell
 * are refused the same way.
 */
export function isRefusedByShell(error: unknown): boolean {
  return /not allowed (by ACL|on window)/.test(String(error));
}

/**
 * One line to send us when the shell refuses a call: the refusal, where this
 * page was loaded from, the Web UI version and the WebView's user agent.
 * Nothing about the person or their machine's contents.
 */
export function shellRefusalDetails(error: unknown): string {
  const page = typeof window === "undefined" ? "unknown" : `${window.location.protocol}//${window.location.host}`;
  const ui = typeof window === "undefined"
    ? "unknown"
    : (window as Window & { __OFFDESK_UI_VERSION__?: string }).__OFFDESK_UI_VERSION__ ?? "bundled";
  const agent = typeof navigator === "undefined" ? null : navigator.userAgent;
  return [String(error), `page ${page}`, `UI ${ui}`, agent].filter(Boolean).join(" · ");
}

export interface FirstRunError {
  title: string;
  help?: string;
  /** One line for a bug report, when the shell refused the call. */
  details?: string;
}

/**
 * What the first-run question shows when an answer fails. A refusal by the
 * shell isn't something to retry: say what still works and give the line to
 * send us.
 */
export function firstRunError(
  error: unknown,
  tr: SetupText = setupText(false),
): FirstRunError {
  if (!isRefusedByShell(error)) return { title: String(error) };
  return {
    title: tr(
      "Offdesk couldn’t set up this Mac: the app refused the request.",
      "无法设置这台 Mac：App 拒绝了请求。",
    ),
    help: tr(
      "If you opened Offdesk from the disk image, drag it into Applications and open it from there. " +
        "Connect to a Hub still works. If this keeps happening, copy the details below and send them to us.",
      "如果你是从磁盘映像中直接打开的，请先把 Offdesk 拖进「应用程序」再打开。「连接到 Hub」仍然可用。如果问题持续出现，请复制下方详情发给我们。",
    ),
    details: shellRefusalDetails(error),
  };
}

/** Modern shells verify the registered node is live, not just a listening port. */
export function hubIsReady(status: HubStatus): boolean {
  const setup = status.setup;
  return status.hub_installed && status.node_installed && status.listening &&
    (!setup || (setup.hub_running && setup.machine_registered && setup.node_online && setup.tmux_available));
}

/** The `?token=` on a sign-in link, or null when the link has none. */
export function tokenFromLink(link: string | null | undefined): string | null {
  if (!link) return null;
  try {
    return new URL(link).searchParams.get("token");
  } catch {
    return null;
  }
}

/** The `?code=` a scanned or pasted short link carries. */
export function codeFromLink(link: string | null | undefined): string | null {
  if (!link) return null;
  try {
    return new URL(link).searchParams.get("code");
  } catch {
    return null;
  }
}

/** The hub's port, from the address it reports; 4317 when it says nothing. */
export function portOf(url: string): string {
  try {
    return new URL(url).port || "4317";
  } catch {
    return "4317";
  }
}

/** An address from the picker becomes the base URL the hub is asked for. */
export function baseUrlFor(address: string, port: string): string {
  const host = address.includes(":") && !address.startsWith("[") ? `[${address}]` : address;
  return `http://${host}:${port}`;
}

/** Preserve the public URL's scheme and port; LAN uses the local hub port. */
export function hubAddressOptions(link: HubLink): { url: string; label: string }[] {
  const options = new Map<string, string>();
  if (link.public_url) options.set(link.public_url, "Internet");
  const port = portOf(link.local_url ?? (link.public_url ? "" : link.url));
  for (const candidate of link.candidates) {
    options.set(baseUrlFor(candidate.address, port), candidate.label ? `${candidate.label} · ${candidate.interface}` : candidate.interface);
  }
  if (!options.has(link.url)) options.set(link.url, "Current address");
  return [...options].map(([url, label]) => ({ url, label }));
}
