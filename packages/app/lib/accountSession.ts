// The Offdesk account a phone is signed in to when it has no computer of its own.
//
// A paired computer keeps the Cloud sign-in for every device (cloudClient.ts,
// `cloud.config`). Someone who was only invited to use another person's AI employees has
// no computer to keep it, so the phone app holds it here, in the app's own storage.

import { useSyncExternalStore } from "react";

import { refreshCloudAccessToken, type CloudOAuthTokenResponse } from "./cloudOAuth";

export const ACCOUNT_SESSION_STORAGE_KEY = "offdesk:account:session";

/** Refresh when the access token has less than this left. */
const REFRESH_BEFORE_MS = 60_000;

export interface AccountSession {
  baseUrl: string;
  token: string;
  refreshToken?: string;
  expiresAt?: number;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStore(): Store | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function parseAccountSession(raw: string | null | undefined): AccountSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AccountSession> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const baseUrl = typeof parsed.baseUrl === "string" ? parsed.baseUrl.trim().replace(/\/+$/, "") : "";
    const token = typeof parsed.token === "string" ? parsed.token.trim() : "";
    if (!/^https?:\/\//i.test(baseUrl) || !token) return null;
    return {
      baseUrl,
      token,
      ...(typeof parsed.refreshToken === "string" && parsed.refreshToken.trim()
        ? { refreshToken: parsed.refreshToken.trim() }
        : {}),
      ...(typeof parsed.expiresAt === "number" && Number.isFinite(parsed.expiresAt)
        ? { expiresAt: parsed.expiresAt }
        : {}),
    };
  } catch {
    return null;
  }
}

let current: AccountSession | null | undefined;
const listeners = new Set<() => void>();

function read(): AccountSession | null {
  if (current === undefined) {
    current = parseAccountSession(defaultStore()?.getItem(ACCOUNT_SESSION_STORAGE_KEY));
  }
  return current;
}

function write(next: AccountSession | null): void {
  current = next;
  try {
    const store = defaultStore();
    if (next) store?.setItem(ACCOUNT_SESSION_STORAGE_KEY, JSON.stringify(next));
    else store?.removeItem(ACCOUNT_SESSION_STORAGE_KEY);
  } catch {
    // Kept in memory for this run
  }
  for (const listener of listeners) listener();
}

export function loadAccountSession(): AccountSession | null {
  return read();
}

export function saveAccountSession(baseUrl: string, tokens: CloudOAuthTokenResponse): AccountSession {
  const next: AccountSession = {
    baseUrl: baseUrl.trim().replace(/\/+$/, ""),
    token: tokens.accessToken,
    ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
    ...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {}),
  };
  write(next);
  return next;
}

export function clearAccountSession(): void {
  write(null);
}

/** For tests: forget what this run read from storage. */
export function resetAccountSessionCache(): void {
  current = undefined;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The account this phone is signed in to (null: none). */
export function useAccountSession(): AccountSession | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export function accountTokenNeedsRefresh(session: AccountSession, now: number): boolean {
  return Boolean(
    session.refreshToken && typeof session.expiresAt === "number" && session.expiresAt - now < REFRESH_BEFORE_MS,
  );
}

let refreshing: Promise<AccountSession | null> | null = null;

async function refresh(session: AccountSession, fetchImpl?: typeof fetch): Promise<AccountSession | null> {
  if (!session.refreshToken) return null;
  if (!refreshing) {
    refreshing = refreshCloudAccessToken({ baseUrl: session.baseUrl, refreshToken: session.refreshToken, fetchImpl })
      .then((tokens) =>
        // Signed out meanwhile: stay signed out
        read()
          ? saveAccountSession(session.baseUrl, {
              ...tokens,
              refreshToken: tokens.refreshToken ?? session.refreshToken,
            })
          : null,
      )
      .catch(() => null)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

/**
 * `fetch` as the signed-in account: sends the access token, renews it when it is about
 * to run out, and once more when Cloud says it is no longer good. A sign-in Cloud
 * refuses even after that is forgotten, which takes the person back to the first screen.
 */
export function createAccountFetch(fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
  return async function accountFetch(input: string, init: RequestInit = {}): Promise<Response> {
    let session = read();
    if (!session) throw new Error("Not signed in");
    if (accountTokenNeedsRefresh(session, Date.now())) {
      session = (await refresh(session, fetchImpl)) ?? session;
    }
    const send = (token: string) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      // The token is the sign-in: no cookies cross from the app to Cloud
      return fetchImpl(input, { ...init, headers, credentials: "omit" });
    };
    let res = await send(session.token);
    if (res.status !== 401) return res;
    const renewed = await refresh(session, fetchImpl);
    if (!renewed) {
      if (read()?.token === session.token) clearAccountSession();
      return res;
    }
    res = await send(renewed.token);
    if (res.status === 401 && read()?.token === renewed.token) clearAccountSession();
    return res;
  };
}
