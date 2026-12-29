// Signing in to an Offdesk account from the phone app, without leaving the app.
//
// The sign-in page (Cloud's own: password, Google, GitHub, sign-up, reset) opens in a
// browser sheet over the app: ASWebAuthenticationSession on iOS, which hands the
// address it came back to straight to us; a Custom Tab on Android, whose way back is
// the app's `dev.offdesk.odk:` link (the `cloud-oauth-callback` event). Never the
// system browser: that would put the app in the background mid sign-in.

import {
  buildCloudAuthorizeUrl,
  CLOUD_OAUTH_IOS_REDIRECT,
  exchangeCloudOAuthCode,
  parseCloudOAuthCallback,
  parseCloudOAuthCallbackError,
  type CloudOAuthTokenResponse,
} from "./cloudOAuth";
import { isTauriAndroid, isTauriIos } from "./platform";

/** The scheme of CLOUD_OAUTH_IOS_REDIRECT: what the sheet waits to be sent to. */
const CALLBACK_SCHEME = "dev.offdesk.odk";

export class CloudSignInCancelled extends Error {
  constructor() {
    super("Sign-in cancelled");
    this.name = "CloudSignInCancelled";
  }
}

/** Opens the page in a sheet over the app; the address it came back to, or null if closed. */
export type AuthSheet = (url: string, signal?: AbortSignal) => Promise<string | null>;

async function iosAuthSheet(url: string): Promise<string | null> {
  const { invoke } = await import("@tauri-apps/api/core");
  const result = await invoke<{ callbackUrl?: string | null; cancelled?: boolean }>(
    "plugin:offdesk-ios-tabbar|open_auth_session",
    { payload: { url, callbackScheme: CALLBACK_SCHEME } },
  );
  return result?.callbackUrl || null;
}

async function androidAuthSheet(url: string, signal?: AbortSignal): Promise<string | null> {
  const [{ listen }, { openUrl }] = await Promise.all([
    import("@tauri-apps/api/event"),
    import("@tauri-apps/plugin-opener"),
  ]);
  let done!: (value: string | null) => void;
  const came = new Promise<string | null>((resolve) => {
    done = resolve;
  });
  const unlisten = await listen<string>("cloud-oauth-callback", (event) => {
    if (typeof event.payload === "string") done(event.payload);
  });
  // A Custom Tab says nothing when it is closed: the screen's Cancel ends the wait
  const onAbort = () => done(null);
  signal?.addEventListener("abort", onAbort);
  try {
    await openUrl(url, "inAppBrowser");
    return await came;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    unlisten();
  }
}

/** The sheet this device has, or null where there is none (a browser, a desktop). */
export function platformAuthSheet(): AuthSheet | null {
  if (isTauriIos()) return iosAuthSheet;
  if (isTauriAndroid()) return androidAuthSheet;
  return null;
}

/**
 * Opens a sign-in page someone else is waiting on (Settings, on a paired phone) in the
 * sheet. Resolves to the address it came back to when the sheet hands it over (iOS), to
 * null when it arrives as the `cloud-oauth-callback` event (Android) or the sheet was
 * closed, and to false where there is no sheet, so the caller opens it its own way.
 */
export async function openCloudAuthPageInApp(url: string): Promise<string | null | false> {
  if (isTauriIos()) return iosAuthSheet(url);
  if (isTauriAndroid()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url, "inAppBrowser");
    return null;
  }
  return false;
}

/** True where `signInToCloudInApp` can run. */
export function canSignInToCloudInApp(): boolean {
  return platformAuthSheet() !== null;
}

/**
 * Runs the whole sign-in and resolves to the tokens. Rejects with CloudSignInCancelled
 * when the person closes the sheet, and with an Error when what came back isn't ours.
 */
export async function signInToCloudInApp(options: {
  baseUrl: string;
  sheet?: AuthSheet | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<CloudOAuthTokenResponse> {
  const sheet = options.sheet ?? platformAuthSheet();
  if (!sheet) throw new Error("In-app sign-in is not available on this device");
  const built = await buildCloudAuthorizeUrl({
    baseUrl: options.baseUrl,
    redirectUri: CLOUD_OAUTH_IOS_REDIRECT,
  });
  const cameBackTo = await sheet(built.url, options.signal);
  if (!cameBackTo) throw new CloudSignInCancelled();
  const callback = parseCloudOAuthCallback(cameBackTo);
  if (!callback) {
    const refused = parseCloudOAuthCallbackError(cameBackTo);
    throw new Error(
      refused ? `Cloud refused the sign-in: ${refused.description ?? refused.error}` : "Sign-in did not finish",
    );
  }
  if (callback.state !== built.state) throw new Error("Sign-in answer does not match this request");
  return exchangeCloudOAuthCode({
    baseUrl: options.baseUrl,
    code: callback.code,
    verifier: built.verifier,
    redirectUri: built.redirectUri,
    fetchImpl: options.fetchImpl,
  });
}
