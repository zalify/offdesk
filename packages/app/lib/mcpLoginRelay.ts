// Bringing an MCP sign-in back from this device to the machine that started it.
//
// Claude Code, signing in on a computer, sends the browser back to
// http://localhost:<port>/callback. The browser runs here, so that is this device: the
// Offdesk app listens on the same port for a few minutes (src-tauri mcp_relay.rs) and
// hands the address over, which the page sends to the machine (finishMcpLogin). On
// iOS the page opens in an in-app Safari sheet, so the app stays in the foreground
// while listening; the listener then sends the sheet to MCP_LOGIN_DONE_URL and it
// closes. Without the app (a browser) or with an older one, the person pastes the
// address instead.

import { openExternalUrl } from "./openExternalUrl";
import { isTauri } from "./platform";
import { isTauriIos } from "./iosTabBar";

/** Where the iOS sheet goes when done: the scheme its session waits for. */
const MCP_LOGIN_SCHEME = "offdesk-mcp-login";
const MCP_LOGIN_DONE_URL = `${MCP_LOGIN_SCHEME}://done`;

export interface McpLoginRelay {
  /** The address the browser came back to. */
  callback: Promise<string>;
  stop: () => void;
}

/**
 * Listens for the browser on this device, when the app can; `null` in a browser, in
 * an app from before this, or when the port is taken here (then: paste).
 */
export async function startMcpLoginRelay(port: number): Promise<McpLoginRelay | null> {
  if (!isTauri()) return null;
  try {
    const [{ invoke }, { listen }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/api/event"),
    ]);
    let resolve!: (url: string) => void;
    const callback = new Promise<string>((r) => {
      resolve = r;
    });
    const unlisten = await listen<{ port: number; url: string }>("mcp-login-callback", (event) => {
      if (event.payload?.port === port && typeof event.payload.url === "string") {
        resolve(event.payload.url);
      }
    });
    try {
      await invoke("mcp_login_relay", {
        port,
        doneUrl: isTauriIos() ? MCP_LOGIN_DONE_URL : null,
      });
    } catch (err) {
      unlisten();
      throw err;
    }
    return {
      callback,
      stop: () => {
        try {
          unlisten();
        } catch {
          /* already gone */
        }
      },
    };
  } catch {
    return null;
  }
}

/**
 * Opens the authorization page: an in-app Safari sheet on iOS (so the app keeps
 * listening), else the system browser.
 */
export async function openMcpAuthPage(url: string): Promise<void> {
  if (isTauriIos()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      // Resolves when the sheet closes; the callback itself arrives from the relay
      void invoke("plugin:offdesk-ios-tabbar|open_auth_session", {
        payload: { url, callbackScheme: MCP_LOGIN_SCHEME },
      }).catch(() => openExternalUrl(url));
      return;
    } catch {
      /* an older shell: the system browser */
    }
  }
  openExternalUrl(url);
}
