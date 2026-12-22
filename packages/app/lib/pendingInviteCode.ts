// The invitation code someone enters while creating an account. It can only be redeemed
// once they're signed in, and signing in leaves the page (Google, or the link in the
// verification email), so it waits in this browser until they're back.

export type InviteCodeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const STORAGE_KEY = "offdesk.pendingInviteCode";
/** As long as the verification email's link works. */
const KEEP_FOR_MS = 24 * 60 * 60 * 1000;

/** The code in what was pasted: the code alone, or the whole invitation message. */
export function extractInviteCode(raw: string): string | null {
  return /(?<![0-9a-z])[0-9a-f]{64}(?![0-9a-z])/i.exec(raw)?.[0].toLowerCase() ?? null;
}

function browserStorage(): InviteCodeStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null; // storage is blocked: the code is asked for again after sign-in
  }
}

export function savePendingInviteCode(code: string, storage = browserStorage(), now = Date.now()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify({ code, savedAt: now }));
  } catch {
    // Full or blocked storage: the code is asked for again after sign-in
  }
}

export function readPendingInviteCode(storage = browserStorage(), now = Date.now()): string | null {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { code?: unknown; savedAt?: unknown } | null;
    const code = typeof saved?.code === "string" ? extractInviteCode(saved.code) : null;
    if (code && typeof saved?.savedAt === "number" && now - saved.savedAt < KEEP_FOR_MS) return code;
  } catch {
    // Unreadable: drop it below
  }
  clearPendingInviteCode(storage);
  return null;
}

export function clearPendingInviteCode(storage = browserStorage()): void {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear
  }
}
