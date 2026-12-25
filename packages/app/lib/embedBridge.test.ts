import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EMBED_ALLOWED_ORIGINS,
  buildAllowedEmbedOrigins,
  isAllowedEmbedOrigin,
  isEmbedChatMode,
  normalizeEmbedOrigin,
  parseEmbedUrlParams,
  parseKitikContextMessage,
  resolveInitialParentOrigin,
  sendEmbedAuthExpired,
  sendEmbedCustomerAccessExpired,
  sendEmbedReady,
  stripEmbedCodeFromUrl,
} from "./embedBridge";

describe("embedBridge origin allowlist", () => {
  it("normalizes valid http/https origins and rejects wildcards or non-http schemes", () => {
    expect(normalizeEmbedOrigin("https://kitik.yunzhua.cc/inbox/123")).toBe(
      "https://kitik.yunzhua.cc",
    );
    expect(normalizeEmbedOrigin("http://localhost:3000/test?x=1")).toBe(
      "http://localhost:3000",
    );
    expect(normalizeEmbedOrigin("*")).toBeNull();
    expect(normalizeEmbedOrigin("null")).toBeNull();
    expect(normalizeEmbedOrigin("javascript:alert(1)")).toBeNull();
    expect(normalizeEmbedOrigin("file:///tmp/index.html")).toBeNull();
    expect(normalizeEmbedOrigin("")).toBeNull();
  });

  it("allows default Kitik origins, Hub-provided origins, and current window origin", () => {
    const allowed = buildAllowedEmbedOrigins(
      ["https://staging.kitik.ai/path", "*"],
      "http://localhost:5173",
    );

    for (const def of DEFAULT_EMBED_ALLOWED_ORIGINS) {
      expect(isAllowedEmbedOrigin(def, allowed)).toBe(true);
    }
    expect(isAllowedEmbedOrigin("https://staging.kitik.ai", allowed)).toBe(true);
    expect(isAllowedEmbedOrigin("http://localhost:5173", allowed)).toBe(true);
  });

  it("strictly rejects unknown origins and wildcard '*'", () => {
    const allowed = buildAllowedEmbedOrigins([], "http://localhost:5173");
    expect(isAllowedEmbedOrigin("https://evil.example.com", allowed)).toBe(false);
    expect(isAllowedEmbedOrigin("https://kitik.yunzhua.cc.evil.com", allowed)).toBe(
      false,
    );
    expect(isAllowedEmbedOrigin("*", allowed)).toBe(false);
    expect(isAllowedEmbedOrigin("null", allowed)).toBe(false);
    expect(isAllowedEmbedOrigin(undefined, allowed)).toBe(false);
  });

  it("resolves initial parent origin only from an allowed referrer", () => {
    const allowed = buildAllowedEmbedOrigins([], "http://localhost:5173");
    expect(
      resolveInitialParentOrigin(allowed, "https://console.kitik.ai/chat/42"),
    ).toBe("https://console.kitik.ai");
    expect(
      resolveInitialParentOrigin(allowed, "https://untrusted.example.com/page"),
    ).toBeNull();
    expect(resolveInitialParentOrigin(allowed, "")).toBeNull();
  });
});

describe("embedBridge postMessage protocol", () => {
  it("parses valid kitik:context messages and sanitizes fields", () => {
    expect(
      parseKitikContextMessage({
        type: "kitik:context",
        customerId: " cust_42 ",
        customerName: " Acme Corp ",
        threadId: " thr_9 ",
        channel: " whatsapp ",
        theme: "dark",
      }),
    ).toEqual({
      type: "kitik:context",
      customerId: "cust_42",
      customerName: "Acme Corp",
      threadId: "thr_9",
      channel: "whatsapp",
      theme: "dark",
    });

    expect(
      parseKitikContextMessage({
        type: "kitik:context",
        customerId: "cust_1",
        theme: "sepia",
      }),
    ).toEqual({
      type: "kitik:context",
      customerId: "cust_1",
    });

    expect(
      parseKitikContextMessage({
        type: "offdesk:context",
        customerId: " cust_99 ",
        customerAccessToken: " cat_jwt_abc ",
      }),
    ).toEqual({
      type: "offdesk:context",
      customerId: "cust_99",
      customerAccessToken: "cat_jwt_abc",
    });
  });

  it("rejects malformed or unrelated postMessage payloads", () => {
    expect(parseKitikContextMessage(null)).toBeNull();
    expect(parseKitikContextMessage("kitik:context")).toBeNull();
    expect(parseKitikContextMessage({ type: "other", customerId: "c1" })).toBeNull();
    expect(parseKitikContextMessage({ type: "kitik:context" })).toBeNull();
    expect(
      parseKitikContextMessage({ type: "kitik:context", customerId: "   " }),
    ).toBeNull();
  });

  it("posts offdesk:ready and offdesk:auth_expired only to validated origins and never '*'", () => {
    const postMessage = vi.fn();
    const target = { postMessage };
    const allowed = buildAllowedEmbedOrigins([], "http://localhost:5173");

    expect(sendEmbedReady("*", allowed, target)).toBe(false);
    expect(sendEmbedReady("https://evil.example.com", allowed, target)).toBe(false);
    expect(sendEmbedAuthExpired("*", allowed, target)).toBe(false);
    expect(sendEmbedAuthExpired(null, allowed, target)).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();

    expect(sendEmbedReady("https://kitik.yunzhua.cc", allowed, target)).toBe(true);
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: "offdesk:ready" },
      "https://kitik.yunzhua.cc",
    );

    expect(
      sendEmbedAuthExpired("https://kitik-cn.yunzhua.cc/app", allowed, target),
    ).toBe(true);
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: "offdesk:auth_expired" },
      "https://kitik-cn.yunzhua.cc",
    );

    expect(
      sendEmbedCustomerAccessExpired("cust_42", "*", allowed, target),
    ).toBe(false);
    expect(
      sendEmbedCustomerAccessExpired(
        "cust_42",
        "https://evil.example.com",
        allowed,
        target,
      ),
    ).toBe(false);
    expect(
      sendEmbedCustomerAccessExpired(
        "   ",
        "https://kitik.yunzhua.cc",
        allowed,
        target,
      ),
    ).toBe(false);
    expect(
      sendEmbedCustomerAccessExpired(
        " cust_42 ",
        "https://kitik.yunzhua.cc",
        allowed,
        target,
      ),
    ).toBe(true);
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: "offdesk:customer_access_expired", customerId: "cust_42" },
      "https://kitik.yunzhua.cc",
    );
  });
});

describe("embedBridge URL parameter helpers", () => {
  it("parses embed chat query parameters", () => {
    const parsed = parseEmbedUrlParams(
      "?embed=chat&code=abc123&bot=sales-bot&customer=cust_7&customerName=Alice&thread=t1&channel=wa&theme=light",
    );
    expect(parsed).toEqual({
      embed: "chat",
      isEmbedChat: true,
      code: "abc123",
      bot: "sales-bot",
      customer: "cust_7",
      customerName: "Alice",
      thread: "t1",
      channel: "wa",
      theme: "light",
    });
    expect(isEmbedChatMode("?embed=chat&code=xyz")).toBe(true);
    expect(isEmbedChatMode("?embed=other")).toBe(false);
    expect(isEmbedChatMode("")).toBe(false);
  });

  it("strips ?code= from URL while keeping other query params and hash", () => {
    const replaceState = vi.fn();
    const fakeWin = {
      location: {
        href: "https://hub.example.com/?embed=chat&code=secret-once&customer=c1#top",
      },
      history: {
        replaceState,
      },
    } as unknown as Window;

    stripEmbedCodeFromUrl(fakeWin);
    expect(replaceState).toHaveBeenCalledWith(
      {},
      "",
      "/?embed=chat&customer=c1#top",
    );
  });
});
