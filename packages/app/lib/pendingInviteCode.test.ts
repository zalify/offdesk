import { describe, expect, it } from "vitest";
import {
  clearPendingInviteCode,
  extractInviteCode,
  readPendingInviteCode,
  savePendingInviteCode,
  type InviteCodeStorage,
} from "./pendingInviteCode";

const CODE = "0123456789abcdef".repeat(4);
const HOUR = 60 * 60 * 1000;

function memoryStorage(): InviteCodeStorage & { size: () => number } {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    size: () => items.size,
  };
}

describe("extractInviteCode", () => {
  it("reads the code alone, with spaces around it, or in capitals", () => {
    expect(extractInviteCode(CODE)).toBe(CODE);
    expect(extractInviteCode(`  ${CODE.toUpperCase()}\n`)).toBe(CODE);
  });

  it("finds the code in the whole invitation message", () => {
    const message = `Join me on Offdesk: https://app.offdesk.so/sign-up\nCreate an account, then enter this invitation code:\n${CODE}`;
    expect(extractInviteCode(message)).toBe(CODE);
    // A single-line field drops the line breaks
    expect(extractInviteCode(message.replace(/\n/g, ""))).toBe(CODE);
  });

  it("refuses anything that isn't a whole code", () => {
    for (const raw of ["", "abc", CODE.slice(1), `${CODE}0`, `z${CODE}`]) {
      expect(extractInviteCode(raw), raw).toBeNull();
    }
  });
});

describe("pending invite code", () => {
  it("survives leaving the page until it's cleared", () => {
    const storage = memoryStorage();
    savePendingInviteCode(CODE, storage, 0);
    expect(readPendingInviteCode(storage, HOUR)).toBe(CODE);
    clearPendingInviteCode(storage);
    expect(readPendingInviteCode(storage, HOUR)).toBeNull();
  });

  it("drops a code after a day, and anything unreadable", () => {
    const storage = memoryStorage();
    savePendingInviteCode(CODE, storage, 0);
    expect(readPendingInviteCode(storage, 24 * HOUR)).toBeNull();
    expect(storage.size()).toBe(0);
    storage.setItem("offdesk.pendingInviteCode", "{");
    expect(readPendingInviteCode(storage, 0)).toBeNull();
    expect(storage.size()).toBe(0);
  });

  it("does without storage when the browser blocks it", () => {
    const blocked: InviteCodeStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    savePendingInviteCode(CODE, blocked);
    expect(readPendingInviteCode(blocked)).toBeNull();
  });
});
