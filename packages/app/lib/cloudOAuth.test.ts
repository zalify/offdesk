import { describe, expect, it, vi } from "vitest";
import {
  buildCloudAuthorizeUrl,
  cloudApiResource,
  CLOUD_OAUTH_CLIENT_ID,
  CLOUD_OAUTH_DESKTOP_REDIRECT,
  exchangeCloudOAuthCode,
  parseCloudOAuthCallback,
  parseCloudOAuthCallbackError,
  refreshCloudAccessToken,
} from "./cloudOAuth";

describe("cloudOAuth", () => {
  it("asks Offdesk's own Cloud for the API address it issues tokens for, not the one it is reached at", async () => {
    expect(cloudApiResource("https://app.offdesk.so/")).toBe("https://offdesk.so/api");
    expect(cloudApiResource("https://cloud.example.com")).toBe("https://cloud.example.com/api");
    const built = await buildCloudAuthorizeUrl({ baseUrl: "https://app.offdesk.so" });
    const page = new URL(built.url);
    expect(page.origin).toBe("https://app.offdesk.so");
    expect(page.searchParams.get("resource")).toBe("https://offdesk.so/api");
  });

  it("builds a valid PKCE S256 authorize URL bound to the Offdesk API resource", async () => {
    const built = await buildCloudAuthorizeUrl({
      baseUrl: "https://cloud.offdesk.dev/",
      verifier: "test-verifier-1234567890",
      state: "state-abc",
    });
    const parsed = new URL(built.url);
    expect(parsed.origin).toBe("https://cloud.offdesk.dev");
    expect(parsed.pathname).toBe("/api/auth/oauth2/authorize");
    expect(parsed.searchParams.get("client_id")).toBe(CLOUD_OAUTH_CLIENT_ID);
    expect(parsed.searchParams.get("redirect_uri")).toBe(CLOUD_OAUTH_DESKTOP_REDIRECT);
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("code_challenge")).toBeTruthy();
    expect(parsed.searchParams.get("state")).toBe("state-abc");
    expect(parsed.searchParams.get("resource")).toBe("https://cloud.offdesk.dev/api");
  });

  it("parses deep-link OAuth callback URLs", () => {
    expect(CLOUD_OAUTH_DESKTOP_REDIRECT).toBe("dev.offdesk.odk:/oauth/callback");
    expect(
      parseCloudOAuthCallback("dev.offdesk.odk:/oauth/callback?code=abc123&state=xyz"),
    ).toEqual({ code: "abc123", state: "xyz" });
    expect(parseCloudOAuthCallback("dev.offdesk.odk:/oauth/callback?error=denied")).toBeNull();
  });

  it("exchanges authorization code and refreshes tokens against /api/auth/oauth2/token", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          access_token: "jwt-access-1",
          refresh_token: "jwt-refresh-1",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    const exchanged = await exchangeCloudOAuthCode({
      baseUrl: "https://cloud.offdesk.dev",
      code: "code-1",
      verifier: "ver-1",
      redirectUri: CLOUD_OAUTH_DESKTOP_REDIRECT,
      fetchImpl,
    });
    expect(exchanged.accessToken).toBe("jwt-access-1");
    expect(exchanged.refreshToken).toBe("jwt-refresh-1");
    expect(exchanged.expiresAt).toBeGreaterThan(Date.now());

    const refreshed = await refreshCloudAccessToken({
      baseUrl: "https://cloud.offdesk.dev",
      refreshToken: "jwt-refresh-1",
      fetchImpl,
    });
    expect(refreshed.accessToken).toBe("jwt-access-1");
  });

  it("reads why Cloud sent the sign-in back without a code", () => {
    expect(
      parseCloudOAuthCallbackError(
        "dev.offdesk.odk:/oauth/callback?error=invalid_target&error_description=client+offdesk-app+is+not+linked&state=abc",
      ),
    ).toEqual({ error: "invalid_target", description: "client offdesk-app is not linked", state: "abc" });
    expect(parseCloudOAuthCallbackError("dev.offdesk.odk:/oauth/callback?error=access_denied")).toEqual({
      error: "access_denied",
      description: null,
      state: null,
    });
    expect(parseCloudOAuthCallbackError("dev.offdesk.odk:/oauth/callback?code=abc&state=x")).toBeNull();
    expect(parseCloudOAuthCallbackError("not a url")).toBeNull();
  });
});
