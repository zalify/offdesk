import { describe, expect, it } from "vitest";

import { CloudSignInCancelled, signInToCloudInApp } from "./cloudSignIn";

const BASE = "https://app.offdesk.so";
const tokens = async () =>
  new Response(JSON.stringify({ access_token: "a1", refresh_token: "r1", expires_in: 60 }), { status: 200 });

describe("signing in to an account inside the app", () => {
  it("opens Cloud's page in the sheet and trades what comes back for tokens", async () => {
    let opened = "";
    let traded = "";
    const result = await signInToCloudInApp({
      baseUrl: BASE,
      sheet: async (url) => {
        opened = url;
        const state = new URL(url).searchParams.get("state");
        return `dev.offdesk.odk:/oauth/callback?code=c1&state=${state}`;
      },
      fetchImpl: (async (_input: unknown, init?: RequestInit) => {
        traded = String(init?.body);
        return tokens();
      }) as typeof fetch,
    });
    const page = new URL(opened);
    expect(page.origin + page.pathname).toBe(`${BASE}/api/auth/oauth2/authorize`);
    expect(page.searchParams.get("redirect_uri")).toBe("dev.offdesk.odk:/oauth/callback");
    expect(page.searchParams.get("code_challenge_method")).toBe("S256");
    expect(new URLSearchParams(traded).get("code")).toBe("c1");
    expect(result.accessToken).toBe("a1");
  });

  it("is cancelled when the sheet is closed", async () => {
    await expect(signInToCloudInApp({ baseUrl: BASE, sheet: async () => null })).rejects.toBeInstanceOf(
      CloudSignInCancelled,
    );
  });

  it("refuses an answer to a different request", async () => {
    await expect(
      signInToCloudInApp({
        baseUrl: BASE,
        sheet: async () => "dev.offdesk.odk:/oauth/callback?code=c1&state=someone-else",
        fetchImpl: tokens as typeof fetch,
      }),
    ).rejects.toThrow(/does not match/);
  });

  it("does not fall back to the system browser where there is no sheet", async () => {
    await expect(signInToCloudInApp({ baseUrl: BASE })).rejects.toThrow(/not available/);
  });
});
