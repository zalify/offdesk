import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IOS_CHECK_INTERVAL_MS, IOS_RELEASE_FEEDS, IOS_RELEASE_SETTLE_MS, fetchReleaseFeeds, iosUpdateFor, isIosUpdateDismissed,
  needsIosCheck, newestIosVersion,
} from "./iosUpdates";

const NOW = 1_800_000_000_000;
const old = new Date(NOW - 3 * IOS_RELEASE_SETTLE_MS).toISOString();
// Shaped like https://api.github.com/repos/zalify/offdesk/releases on 2026-10-14.
const releases = [
  { tag_name: "rc-ios-0.7.1-rc.1-3a1fa85", draft: true, prerelease: false, published_at: null },
  { tag_name: "ios-v0.9.0", draft: false, prerelease: false, published_at: old },
  { tag_name: "desktop-v0.9.0", draft: false, prerelease: false, published_at: old },
  { tag_name: "app-v0.9.1", draft: false, prerelease: false, published_at: old },
  { tag_name: "ui-stable-38502574171-1", draft: false, prerelease: true, published_at: old },
  { tag_name: "v0.22.0", draft: false, prerelease: false, published_at: old },
  { tag_name: "ios-v0.8.0", draft: false, prerelease: false, published_at: old },
  { tag_name: "ios-v0.10.0", draft: true, prerelease: false, published_at: null },
  { tag_name: "ios-v0.11.0-rc.1", draft: false, prerelease: true, published_at: old },
];

describe("iOS update source", () => {
  it("picks the newest published ios-v release and nothing else", () => {
    expect(newestIosVersion(releases, NOW)).toBe("0.9.0");
    expect(newestIosVersion([...releases, { tag_name: "ios-v0.9.10", published_at: old }], NOW)).toBe("0.9.10");
    expect(newestIosVersion({ message: "API rate limit exceeded" }, NOW)).toBeNull();
    expect(newestIosVersion([], NOW)).toBeNull();
  });
  it("reads the one release per version, but only when it carries the .ipa", () => {
    const unified = { tag_name: "v0.23.0", draft: false, prerelease: false, published_at: old,
      assets: [{ name: "offdesk-hub-linux-x64" }, { name: "offdesk-0.23.0.ipa" }] };
    expect(newestIosVersion([...releases, unified], NOW)).toBe("0.23.0");
    // v0.22.0 above is a Hub-only release: no .ipa, so not an iOS build.
    expect(newestIosVersion([{ ...unified, assets: [{ name: "offdesk-hub-linux-x64" }] }], NOW)).toBeNull();
  });
  it("reads the apps' shell-v releases, and a Hub-only v release never counts", () => {
    const shell = { tag_name: "shell-v0.57.0", draft: false, prerelease: false, published_at: old,
      assets: [{ name: "offdesk-0.57.0-universal.apk" }, { name: "offdesk-0.57.0.ipa" }] };
    const hub = { tag_name: "v0.60.0", draft: false, prerelease: false, published_at: old,
      assets: [{ name: "offdesk-hub-linux-x64" }] };
    const copy = { tag_name: "app-v0.58.0", draft: false, prerelease: false, published_at: old,
      assets: [{ name: "offdesk-0.58.0-universal.apk" }] };
    expect(newestIosVersion([...releases, shell, hub, copy], NOW)).toBe("0.57.0");
    expect(newestIosVersion([{ ...shell, assets: [] }, hub], NOW)).toBeNull();
  });
  it("reads the phone apps' mobile-v releases, and never a desktop-v one", () => {
    const shell = { tag_name: "shell-v0.57.1", draft: false, prerelease: false, published_at: old,
      assets: [{ name: "offdesk-0.57.1-universal.apk" }, { name: "offdesk-0.57.1.ipa" }] };
    const mobile = { tag_name: "mobile-v0.57.2", draft: false, prerelease: false, published_at: old,
      assets: [{ name: "offdesk-0.57.2-universal.apk" }, { name: "offdesk-0.57.2.ipa" }] };
    const desktop = { tag_name: "desktop-v0.59.0", draft: false, prerelease: false, published_at: old,
      assets: [{ name: "latest.json" }, { name: "Offdesk_0.59.0_universal.dmg" }] };
    expect(newestIosVersion([...releases, shell, desktop, mobile], NOW)).toBe("0.57.2");
    expect(newestIosVersion([shell, desktop], NOW)).toBe("0.57.1");
    expect(newestIosVersion([{ ...mobile, assets: [] }], NOW)).toBeNull();
  });
  it("offers a date-versioned mobile release to an iPhone on 0.57.1", () => {
    const dated = (tag: string) => ({ tag_name: tag, draft: false, prerelease: false, published_at: old,
      assets: [{ name: `offdesk-${tag.replace(/^mobile-v/, "")}.ipa` }] });
    const shell = { tag_name: "shell-v0.57.1", draft: false, prerelease: false, published_at: old, assets: [{ name: "offdesk-0.57.1.ipa" }] };
    const newest = newestIosVersion([shell, dated("mobile-v2026.1221.0"), dated("mobile-v2026.1221.1"), dated("mobile-v2026.1220.3")], NOW);
    expect(newest).toBe("2026.1221.1");
    expect(iosUpdateFor("0.57.1", newest)).toBe("2026.1221.1");
    expect(iosUpdateFor("2026.1221.1", newest)).toBeNull();
    expect(newestIosVersion([dated("mobile-v2027.105.0"), dated("mobile-v2026.1231.4")], NOW)).toBe("2027.105.0");
  });
  it("waits a day after a release, for TestFlight review to catch up", () => {
    const fresh = { tag_name: "ios-v0.9.1", draft: false, prerelease: false, published_at: new Date(NOW - 60_000).toISOString() };
    expect(newestIosVersion([...releases, fresh], NOW)).toBe("0.9.0");
    expect(newestIosVersion([...releases, fresh], NOW - 60_000 + IOS_RELEASE_SETTLE_MS)).toBe("0.9.1");
    expect(newestIosVersion([{ tag_name: "ios-v0.9.2", draft: false, prerelease: false }], NOW)).toBeNull();
  });
  it("offers only a newer build than the installed one", () => {
    expect(iosUpdateFor("0.8.0", "0.9.0")).toBe("0.9.0");
    expect(iosUpdateFor("0.9.0", "0.9.0")).toBeNull();
    expect(iosUpdateFor("0.9.1", "0.9.0")).toBeNull();
    expect(iosUpdateFor(null, "0.9.0")).toBeNull();
    expect(iosUpdateFor("0.9.0", null)).toBeNull();
  });
  it("asks GitHub at most once a day", () => {
    const now = NOW;
    expect(needsIosCheck(null, now)).toBe(true);
    expect(needsIosCheck({ checkedAt: now - 1000, newest: null }, now)).toBe(false);
    expect(needsIosCheck({ checkedAt: now - IOS_CHECK_INTERVAL_MS, newest: null }, now)).toBe(true);
    // A clock set back does not freeze the check forever.
    expect(needsIosCheck({ checkedAt: now + 1000, newest: null }, now)).toBe(true);
  });
  it("keeps a dismissed version quiet for a day, and a newer one is new", () => {
    const now = NOW;
    const cache = { checkedAt: now, newest: "0.9.0", dismissed: "0.9.0", dismissedAt: now - 1000 };
    expect(isIosUpdateDismissed(cache, "0.9.0", now)).toBe(true);
    expect(isIosUpdateDismissed(cache, "0.9.1", now)).toBe(false);
    expect(isIosUpdateDismissed(cache, "0.9.0", now - 1000 + IOS_CHECK_INTERVAL_MS)).toBe(false);
  });
});

describe("iOS release listings", () => {
  const listing = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const mirror = [{ tag_name: "ios-v0.9.0", draft: false, prerelease: false, published_at: old }];
  const github = [{ tag_name: "ios-v0.9.1", draft: false, prerelease: false, published_at: old }];

  it("asks offdesk.dev and GitHub", () => {
    expect(IOS_RELEASE_FEEDS[0]).toBe("https://offdesk.dev/updates/releases.json");
    expect(IOS_RELEASE_FEEDS[1]).toMatch(/^https:\/\/api\.github\.com\/repos\/zalify\/offdesk\/releases/);
  });
  it("reads both, so a mirror that lags a release still offers it", async () => {
    const get = vi.fn(async (url: string) => listing(url.includes("offdesk.dev") ? mirror : github));
    const releases = await fetchReleaseFeeds(get);
    expect(get).toHaveBeenCalledTimes(2);
    expect(newestIosVersion(releases, NOW)).toBe("0.9.1");
  });
  it("one listing is enough, whichever it is", async () => {
    const unreachable = async (url: string) => {
      if (url.includes("github.com")) throw new TypeError("Failed to fetch");
      return listing(mirror);
    };
    expect(newestIosVersion(await fetchReleaseFeeds(unreachable), NOW)).toBe("0.9.0");
    const mirrorDown = async (url: string) => (url.includes("offdesk.dev") ? listing("down", 502) : listing(github));
    expect(newestIosVersion(await fetchReleaseFeeds(mirrorDown), NOW)).toBe("0.9.1");
    // A rate-limit message is not a listing.
    const limited = async (url: string) => (url.includes("offdesk.dev") ? listing({ message: "API rate limit exceeded" }) : listing(github));
    expect(newestIosVersion(await fetchReleaseFeeds(limited), NOW)).toBe("0.9.1");
  });
  it("fails when neither answers, which the check keeps silent", async () => {
    await expect(fetchReleaseFeeds(async () => listing("nope", 503))).rejects.toThrow(/No release listing/);
  });
});

describe("iOS update check", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    vi.resetModules();
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("caches the answer and serves the next launch from it", async () => {
    const updates = await import("./iosUpdates");
    const fetchReleases = vi.fn().mockResolvedValue(releases);
    const now = NOW;
    await updates.checkIosUpdate(async () => "0.8.0", fetchReleases, now);
    expect(updates.getIosUpdateState()).toEqual({ current: "0.8.0", version: "0.9.0" });
    await updates.checkIosUpdate(async () => "0.8.0", fetchReleases, now + 60_000);
    expect(fetchReleases).toHaveBeenCalledTimes(1);
  });
  it("hides the card after later, until the day is out", async () => {
    const updates = await import("./iosUpdates");
    const now = NOW;
    await updates.checkIosUpdate(async () => "0.8.0", async () => releases, now);
    updates.dismissIosUpdate(now);
    expect(updates.getIosUpdateState().version).toBeNull();
    await updates.checkIosUpdate(async () => "0.8.0", async () => releases, now + 60_000);
    expect(updates.getIosUpdateState().version).toBeNull();
    await updates.checkIosUpdate(async () => "0.8.0", async () => releases, now + IOS_CHECK_INTERVAL_MS);
    expect(updates.getIosUpdateState().version).toBe("0.9.0");
  });
  it("stays silent when GitHub cannot be reached", async () => {
    const updates = await import("./iosUpdates");
    await updates.checkIosUpdate(async () => "0.8.0", async () => { throw new Error("offline"); });
    expect(updates.getIosUpdateState()).toEqual({ current: null, version: null });
  });
  it("works without storage at all", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } });
    const updates = await import("./iosUpdates");
    await updates.checkIosUpdate(async () => "0.8.0", async () => releases, NOW);
    expect(updates.getIosUpdateState().version).toBe("0.9.0");
  });
});
