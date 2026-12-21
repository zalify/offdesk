import { describe, expect, it } from "vitest";
import {
  buildFeedbackEnvironment,
  describeDevice,
  describeOs,
  detectFeedbackPlatform,
  feedbackEnvironmentRows,
  feedbackEnvironmentSummary,
} from "./feedbackEnvironment";
import { redactSecrets, safeOrigin, safeRoute } from "./feedbackRedact";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro Build/UQ1A.240205.004; wv) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("platform and device", () => {
  it("tells iPadOS from a Mac by touch points", () => {
    expect(detectFeedbackPlatform(IPAD_AS_MAC, 5, true)).toBe("ipados");
    expect(detectFeedbackPlatform(IPAD_AS_MAC, 0, true)).toBe("macos");
    expect(detectFeedbackPlatform(IPAD_AS_MAC, 0, false)).toBe("web");
  });

  it("reads iOS and Android versions and the Android model", () => {
    expect(describeOs(IPHONE, "ios")).toBe("iOS 18.2");
    expect(describeOs(ANDROID, "android")).toBe("Android 14");
    expect(describeDevice(ANDROID, "android")).toBe("Pixel 8 Pro");
    expect(describeDevice(IPHONE, "ios")).toBe("iPhone");
  });

  it("names the browser on the web", () => {
    expect(describeDevice(WINDOWS, "web")).toBe("浏览器 · Chrome 131");
    expect(describeOs(WINDOWS, "web")).toBe("Windows 10/11");
  });
});

describe("buildFeedbackEnvironment", () => {
  it("keeps only the Hub's origin and lists nodes", () => {
    const env = buildFeedbackEnvironment({
      userAgent: IPAD_AS_MAC,
      maxTouchPoints: 5,
      inApp: true,
      appVersion: "2026.1221.0",
      uiVersion: "rc-1",
      page: "settings › device",
      hubUrl: "https://abc.relay.offdesk.cloud/connect#token=supersecretvalue123456",
      hubVersion: "0.50.4",
      connection: "encrypted",
      language: "zh-CN",
      timeZone: "Asia/Shanghai",
      now: new Date("2026-12-22T08:00:00Z"),
      nodes: [
        { machine_name: "MacBook-Pro-3.local", node_version: "0.47.0", online: true },
        { machine_name: "mini", online: false },
      ],
    });
    expect(env.platform).toBe("ipados");
    expect(env.client).toBe("mobile");
    expect(env.hubUrl).toBe("https://abc.relay.offdesk.cloud");
    expect(env.connection).toBe("云端加密中继");
    expect(env.nodes).toEqual([
      { name: "MacBook-Pro-3.local", version: "0.47.0", online: true },
      { name: "mini", version: null, online: false },
    ]);
    expect(JSON.stringify(env)).not.toContain("supersecret");
    const rows = feedbackEnvironmentRows(env, true);
    expect(rows.find((r) => r.key === "node:MacBook-Pro-3.local")?.value).toBe("MacBook-Pro-3.local · offdesk-node v0.47.0");
    expect(rows.find((r) => r.key === "node:mini")?.value).toBe("mini · offdesk-node 版本未知 · 离线");
    expect(feedbackEnvironmentSummary(env, true)).toBe("iPadOS · App 2026.1221.0 · Hub v0.50.4 · 2 个节点");
  });

  it("says web for a browser without a shell", () => {
    const env = buildFeedbackEnvironment({ userAgent: WINDOWS, inApp: false, pathname: "/chat?x=1" });
    expect(env).toMatchObject({ platform: "web", client: "web", appVersion: "web", page: "/chat" });
  });
});

describe("redactSecrets", () => {
  it("masks tokens, passwords and keys", () => {
    const out = redactSecrets(
      [
        "Authorization: Bearer abcdefghijklmnop",
        "password=hunter22",
        '{"refresh_token":"r-123456"}',
        "ghp_abcdefghijklmnopqrstuvwxyz0123",
        "sk-ant-api03-abcdefghijklmnopqrstuv",
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
        "https://user:pw@example.com/x",
        "https://x.test/cb?code=abc123&state=zz",
      ].join("\n"),
    );
    for (const secret of ["abcdefghijklmnop", "hunter22", "r-123456", "ghp_", "sk-ant", "eyJhbGci", "user:pw", "abc123"]) {
      expect(out).not.toContain(secret);
    }
  });

  it("leaves ordinary paths and messages alone", () => {
    const text = "Failed to fetch /Users/someone/workspaces/project/packages/app/components (404)";
    expect(redactSecrets(text)).toBe(text);
  });

  it("reduces addresses to origin and routes to path", () => {
    expect(safeOrigin("http://192.168.1.4:7681/?token=x")).toBe("http://192.168.1.4:7681");
    expect(safeOrigin("tauri://localhost")).toBe("tauri");
    expect(safeRoute("/tasks/OFF-1?k=1#t=2")).toBe("/tasks/OFF-1");
  });
});
