import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  useColorScheme: () => "light",
}));

import { DEFAULT_CLOUD_BASE_URL } from "../lib/cloudClient";
import {
  resolveCloudStatusDot,
  validateCloudConnectInput,
} from "./PrecisionCloudConnectPanel.web";

describe("validateCloudConnectInput", () => {
  it("defaults blank baseUrl to https://offdesk.so when token is present", () => {
    const empty = validateCloudConnectInput("", "odk_live_token_123");
    expect(empty).toEqual({
      ok: true,
      normalizedUrl: DEFAULT_CLOUD_BASE_URL,
    });

    const spaces = validateCloudConnectInput("   ", "  odk_live_token_123  ");
    expect(spaces).toEqual({
      ok: true,
      normalizedUrl: DEFAULT_CLOUD_BASE_URL,
    });
  });

  it("accepts self-hosted URLs and normalizes scheme, trailing slashes, and /api/v1", () => {
    expect(
      validateCloudConnectInput("https://cloud.acme.dev///", "tok_1"),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://cloud.acme.dev",
    });

    expect(
      validateCloudConnectInput("cloud.acme.dev/api/v1/", "tok_2"),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://cloud.acme.dev",
    });

    expect(
      validateCloudConnectInput("http://localhost:8787/", "tok_3"),
    ).toEqual({
      ok: true,
      normalizedUrl: "http://localhost:8787",
    });
  });

  it("rejects missing or whitespace-only API token while returning normalizedUrl", () => {
    expect(validateCloudConnectInput("", "")).toEqual({
      ok: false,
      normalizedUrl: DEFAULT_CLOUD_BASE_URL,
      errorKey: "missingToken",
    });

    expect(
      validateCloudConnectInput("https://cloud.acme.dev/", "   "),
    ).toEqual({
      ok: false,
      normalizedUrl: "https://cloud.acme.dev",
      errorKey: "missingToken",
    });
  });

  it("rejects invalid or disallowed URLs", () => {
    const invalidInputs = [
      "ftp://offdesk.so",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://offdesk .so",
      "https://user:pass@offdesk.so",
      "https://offdesk.so?token=123",
      "https://offdesk.so#frag",
      "https://",
      "http://",
      "https://.invalid",
      "https://invalid.",
    ];

    for (const url of invalidInputs) {
      expect(validateCloudConnectInput(url, "tok_valid")).toEqual({
        ok: false,
        normalizedUrl: "",
        errorKey: "invalidUrl",
      });
    }
  });
});

describe("resolveCloudStatusDot", () => {
  it("maps each CloudWorkspaceStatus to the expected Precision v3 dot tone", () => {
    expect(resolveCloudStatusDot("connected")).toBe("ok");
    expect(resolveCloudStatusDot("offline")).toBe("warn");
    expect(resolveCloudStatusDot("error")).toBe("danger");
    expect(resolveCloudStatusDot("logged-out")).toBe("neutral");
    expect(resolveCloudStatusDot("loading")).toBe("neutral");
  });
});
