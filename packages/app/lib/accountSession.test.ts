import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACCOUNT_SESSION_STORAGE_KEY,
  accountTokenNeedsRefresh,
  clearAccountSession,
  createAccountFetch,
  loadAccountSession,
  parseAccountSession,
  resetAccountSessionCache,
  saveAccountSession,
} from "./accountSession";

const BASE = "https://app.offdesk.so";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const tokenAnswer = (access: string) =>
  new Response(JSON.stringify({ access_token: access, refresh_token: "r2", expires_in: 3600 }), { status: 200 });

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: memoryStorage() });
  resetAccountSessionCache();
});

describe("the phone's own account sign-in", () => {
  it("is kept in the app's storage and forgotten on sign-out", () => {
    expect(loadAccountSession()).toBeNull();
    saveAccountSession(`${BASE}/`, { accessToken: "a1", refreshToken: "r1", expiresAt: 5 });
    resetAccountSessionCache();
    expect(loadAccountSession()).toEqual({ baseUrl: BASE, token: "a1", refreshToken: "r1", expiresAt: 5 });
    clearAccountSession();
    resetAccountSessionCache();
    expect(loadAccountSession()).toBeNull();
  });

  it("ignores a stored value that is not a sign-in", () => {
    expect(parseAccountSession("{")).toBeNull();
    expect(parseAccountSession(JSON.stringify({ baseUrl: BASE }))).toBeNull();
    expect(parseAccountSession(JSON.stringify({ baseUrl: "javascript:1", token: "a" }))).toBeNull();
  });

  it("renews only a token that is about to run out and can be renewed", () => {
    expect(accountTokenNeedsRefresh({ baseUrl: BASE, token: "a", refreshToken: "r", expiresAt: 1_030_000 }, 1_000_000)).toBe(true);
    expect(accountTokenNeedsRefresh({ baseUrl: BASE, token: "a", refreshToken: "r", expiresAt: 2_000_000 }, 1_000_000)).toBe(false);
    expect(accountTokenNeedsRefresh({ baseUrl: BASE, token: "a", expiresAt: 1 }, 1_000_000)).toBe(false);
  });

  it("sends the token, without cookies", async () => {
    saveAccountSession(BASE, { accessToken: "a1" });
    const seen: RequestInit[] = [];
    const accountFetch = createAccountFetch(async (_input, init) => {
      seen.push(init ?? {});
      return new Response("{}", { status: 200 });
    });
    await accountFetch(`${BASE}/api/shared-bots`, { credentials: "include" });
    expect(new Headers(seen[0].headers).get("authorization")).toBe("Bearer a1");
    expect(seen[0].credentials).toBe("omit");
  });

  it("renews a refused token once and asks again with the new one", async () => {
    saveAccountSession(BASE, { accessToken: "old", refreshToken: "r1" });
    const asked: string[] = [];
    const accountFetch = createAccountFetch(async (input, init) => {
      if (String(input).endsWith("/api/auth/oauth2/token")) return tokenAnswer("new");
      const token = new Headers(init?.headers).get("authorization") ?? "";
      asked.push(token);
      return new Response("{}", { status: token === "Bearer new" ? 200 : 401 });
    });
    const res = await accountFetch(`${BASE}/api/shared-bots`);
    expect(res.status).toBe(200);
    expect(asked).toEqual(["Bearer old", "Bearer new"]);
    expect(loadAccountSession()).toMatchObject({ token: "new", refreshToken: "r2" });
    expect(JSON.parse(window.localStorage.getItem(ACCOUNT_SESSION_STORAGE_KEY) ?? "{}").token).toBe("new");
  });

  it("signs out when Cloud refuses the sign-in and it cannot be renewed", async () => {
    saveAccountSession(BASE, { accessToken: "old", refreshToken: "r1" });
    const accountFetch = createAccountFetch(async () => new Response("{}", { status: 401 }));
    const res = await accountFetch(`${BASE}/api/shared-bots`);
    expect(res.status).toBe(401);
    expect(loadAccountSession()).toBeNull();
  });
});
