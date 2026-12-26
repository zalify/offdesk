import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EMBED_ALLOWED_ORIGINS,
  buildAllowedEmbedOrigins,
  isAllowedEmbedOrigin,
  isEmbedChatMode,
  isReactNativeWebViewHost,
  normalizeEmbedOrigin,
  parseEmbedUrlParams,
  parseKitikContextMessage,
  parseKitikUri,
  parseNativeKitikContextMessage,
  resolveInitialParentOrigin,
  sendEmbedAuthExpired,
  sendEmbedCustomerAccessExpired,
  sendEmbedNavigate,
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

describe("embedBridge Kitik message jump protocol (ODK-467)", () => {
  it("parses valid kitik://message/<id> URIs with optional channel and thread params", () => {
    expect(parseKitikUri("kitik://message/01J9Z123456789")).toEqual({
      target: "message",
      messageId: "01J9Z123456789",
    });

    expect(
      parseKitikUri(
        "kitik://message/01J9Z_abc-12345678?channel=whatsapp&thread=01M7HMW1SD7R",
      ),
    ).toEqual({
      target: "message",
      messageId: "01J9Z_abc-12345678",
      channel: "whatsapp",
      threadId: "01M7HMW1SD7R",
    });

    // Trims optional query params and omits blank ones; preserves messageId case
    expect(
      parseKitikUri(
        "  KITIK://MESSAGE/AbCd1234?channel=%20email%20&thread=%20%20 ",
      ),
    ).toEqual({
      target: "message",
      messageId: "AbCd1234",
      channel: "email",
    });

    // Accepts boundary lengths 8 and 64
    const id64 = "A".repeat(64);
    expect(parseKitikUri(`kitik://message/${id64}`)).toEqual({
      target: "message",
      messageId: id64,
    });
  });

  it("rejects short, overly long, malformed, unsupported-target, or XSS URIs", () => {
    // Too short (<8) or too long (>64)
    expect(parseKitikUri("kitik://message/abc1234")).toBeNull();
    expect(parseKitikUri(`kitik://message/${"a".repeat(65)}`)).toBeNull();

    // Malformed characters / extra path segments
    expect(parseKitikUri("kitik://message/01J9Z123456789/extra")).toBeNull();
    expect(parseKitikUri("kitik://message/bad!id_123456")).toBeNull();
    expect(parseKitikUri("kitik://message/01J9Z%20123456")).toBeNull();
    expect(parseKitikUri("kitik://message/01J9Z<script>")).toBeNull();

    // Unsupported target in v1
    expect(parseKitikUri("kitik://customer/01J9Z123456789")).toBeNull();
    expect(parseKitikUri("kitik://thread/01J9Z123456789")).toBeNull();

    // XSS / javascript / non-kitik protocols
    expect(parseKitikUri("javascript:alert(1)")).toBeNull();
    expect(parseKitikUri("javascript://kitik://message/01J9Z123456789")).toBeNull();
    expect(parseKitikUri("https://kitik.ai/message/01J9Z123456789")).toBeNull();
    expect(parseKitikUri("vbscript:msgbox(1)")).toBeNull();
    expect(parseKitikUri("")).toBeNull();
  });

  it("posts exact offdesk:navigate payload only to validated origins and omits empty optional fields", () => {
    const postMessage = vi.fn();
    const target = { postMessage };
    const allowed = buildAllowedEmbedOrigins([], "http://localhost:5173");

    // Refuses wildcard, missing, or untrusted origins
    expect(
      sendEmbedNavigate(
        { target: "message", messageId: "01J9Z123456789" },
        "*",
        allowed,
        target,
      ),
    ).toBe(false);
    expect(
      sendEmbedNavigate(
        { target: "message", messageId: "01J9Z123456789" },
        null,
        allowed,
        target,
      ),
    ).toBe(false);
    expect(
      sendEmbedNavigate(
        { target: "message", messageId: "01J9Z123456789" },
        undefined,
        allowed,
        target,
      ),
    ).toBe(false);
    expect(
      sendEmbedNavigate(
        { target: "message", messageId: "01J9Z123456789" },
        "https://evil.example.com",
        allowed,
        target,
      ),
    ).toBe(false);

    // Refuses invalid messageId even with valid origin
    expect(
      sendEmbedNavigate(
        { target: "message", messageId: "short" },
        "https://kitik.yunzhua.cc",
        allowed,
        target,
      ),
    ).toBe(false);
    expect(
      sendEmbedNavigate(
        { target: "message", messageId: "bad id with space" },
        "https://kitik.yunzhua.cc",
        allowed,
        target,
      ),
    ).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();

    // Full payload with trimmed optional fields
    expect(
      sendEmbedNavigate(
        {
          target: "message",
          messageId: " 01J9Z123456789 ",
          customerId: " cust_42 ",
          channel: " whatsapp ",
          threadId: " 01M7HMW1SD7R ",
        },
        "https://kitik.yunzhua.cc/inbox/123",
        allowed,
        target,
      ),
    ).toBe(true);
    expect(postMessage).toHaveBeenLastCalledWith(
      {
        type: "offdesk:navigate",
        target: "message",
        messageId: "01J9Z123456789",
        customerId: "cust_42",
        channel: "whatsapp",
        threadId: "01M7HMW1SD7R",
      },
      "https://kitik.yunzhua.cc",
    );

    // Omits empty / whitespace optional fields
    expect(
      sendEmbedNavigate(
        {
          target: "message",
          messageId: "01J9Z123456789",
          customerId: "   ",
          channel: "",
          threadId: undefined,
        },
        "https://console.kitik.ai",
        allowed,
        target,
      ),
    ).toBe(true);
    const [lastPayload, lastOrigin] = postMessage.mock.calls[1];
    expect(lastOrigin).toBe("https://console.kitik.ai");
    expect(lastPayload).toEqual({
      type: "offdesk:navigate",
      target: "message",
      messageId: "01J9Z123456789",
    });
    expect("customerId" in lastPayload).toBe(false);
    expect("channel" in lastPayload).toBe(false);
    expect("threadId" in lastPayload).toBe(false);
  });
});

describe("embedBridge ReactNativeWebView native bridge (ODK-564)", () => {
  it("detects ReactNativeWebView ONLY at top-level (never inside a Web iframe)", () => {
    const rnPost = vi.fn();
    const topLevelWin: { parent?: unknown; ReactNativeWebView?: { postMessage: typeof rnPost } } = {
      ReactNativeWebView: { postMessage: rnPost },
    };
    topLevelWin.parent = topLevelWin;
    expect(isReactNativeWebViewHost(topLevelWin)).toBe(true);

    // Inside an iframe (parent !== win), NEVER treat as native WebView even if ReactNativeWebView exists
    const iframeWin = {
      parent: { postMessage: vi.fn() },
      ReactNativeWebView: { postMessage: rnPost },
    };
    expect(isReactNativeWebViewHost(iframeWin)).toBe(false);

    // Top-level without ReactNativeWebView.postMessage
    const plainWin: { parent?: unknown } = {};
    plainWin.parent = plainWin;
    expect(isReactNativeWebViewHost(plainWin)).toBe(false);
    expect(isReactNativeWebViewHost(null)).toBe(false);
  });

  it("posts JSON-stringified offdesk:* events via ReactNativeWebView.postMessage when top-level", () => {
    const rnPost = vi.fn();
    const nativeWin: { parent?: unknown; ReactNativeWebView?: { postMessage: typeof rnPost } } = {
      ReactNativeWebView: { postMessage: rnPost },
    };
    nativeWin.parent = nativeWin;
    const allowed = buildAllowedEmbedOrigins([], "https://hub.example.com");

    expect(sendEmbedReady(null, allowed, undefined, nativeWin)).toBe(true);
    expect(rnPost).toHaveBeenLastCalledWith(JSON.stringify({ type: "offdesk:ready" }));

    expect(sendEmbedAuthExpired(null, allowed, undefined, nativeWin)).toBe(true);
    expect(rnPost).toHaveBeenLastCalledWith(JSON.stringify({ type: "offdesk:auth_expired" }));

    expect(
      sendEmbedCustomerAccessExpired(" cust_88 ", null, allowed, undefined, nativeWin),
    ).toBe(true);
    expect(rnPost).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "offdesk:customer_access_expired", customerId: "cust_88" }),
    );

    expect(
      sendEmbedNavigate(
        {
          target: "message",
          messageId: "01J9Z123456789",
          customerId: "cust_88",
          channel: "whatsapp",
          threadId: "thr_9",
        },
        null,
        allowed,
        undefined,
        nativeWin,
      ),
    ).toBe(true);
    expect(rnPost).toHaveBeenLastCalledWith(
      JSON.stringify({
        type: "offdesk:navigate",
        target: "message",
        messageId: "01J9Z123456789",
        customerId: "cust_88",
        channel: "whatsapp",
        threadId: "thr_9",
      }),
    );
  });

  it("never weakens Web iframe strict origin validation even when ReactNativeWebView is present", () => {
    const rnPost = vi.fn();
    const parentPost = vi.fn();
    const iframeWin = {
      parent: { postMessage: parentPost },
      ReactNativeWebView: { postMessage: rnPost },
    };
    const allowed = buildAllowedEmbedOrigins([], "http://localhost:5173");

    expect(sendEmbedReady(null, allowed, undefined, iframeWin)).toBe(false);
    expect(sendEmbedReady("https://evil.example.com", allowed, undefined, iframeWin)).toBe(false);
    expect(sendEmbedReady("*", allowed, undefined, iframeWin)).toBe(false);
    expect(rnPost).not.toHaveBeenCalled();
    expect(parentPost).not.toHaveBeenCalled();
  });

  it("parses inbound native kitik:context payloads from both objects and JSON strings", () => {
    expect(
      parseNativeKitikContextMessage({
        type: "kitik:context",
        customerId: " cust_12 ",
        customerName: "Acme",
        threadId: "thr_1",
        channel: "email",
        theme: "dark",
        customerAccessToken: "tok_123",
      }),
    ).toEqual({
      type: "kitik:context",
      customerId: "cust_12",
      customerName: "Acme",
      threadId: "thr_1",
      channel: "email",
      theme: "dark",
      customerAccessToken: "tok_123",
    });

    expect(
      parseNativeKitikContextMessage(
        JSON.stringify({
          type: "kitik:context",
          customerId: "cust_json",
          theme: "light",
          customerAccessToken: "tok_json",
        }),
      ),
    ).toEqual({
      type: "kitik:context",
      customerId: "cust_json",
      theme: "light",
      customerAccessToken: "tok_json",
    });

    expect(parseNativeKitikContextMessage("{invalid json")).toBeNull();
    expect(parseNativeKitikContextMessage("")).toBeNull();
    expect(parseNativeKitikContextMessage(JSON.stringify({ type: "other" }))).toBeNull();
  });
});
