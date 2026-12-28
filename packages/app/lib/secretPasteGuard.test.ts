import { describe, expect, it } from "vitest";
import {
  detectLikelySecret,
  formatVaultSavedNotice,
  isSafeHttpUrl,
  maskSecretPreview,
  parseEnvSecretLines,
  stripSecretFromComposerText,
} from "./secretPasteGuard";

// Construct synthetic test tokens dynamically so repo secret scanners never flag fixtures.
const tok = (...parts: string[]) => parts.join("");

describe("detectLikelySecret", () => {
  it("detects vendor API keys and tokens with accurate metadata", () => {
    const cases = [
      {
        input: tok("rnd_", "AbCdEf0123456789_xyz"),
        category: "api_key",
        envVar: "RENDER_API_KEY",
      },
      {
        input: tok("sk-ant-", "api03_0123456789abcdef0123456789"),
        category: "api_key",
        envVar: "ANTHROPIC_API_KEY",
      },
      {
        input: tok("sk-proj-", "0123456789abcdefghij0123456789"),
        category: "api_key",
        envVar: "OPENAI_API_KEY",
      },
      {
        input: tok("sk-", "0123456789abcdefghij0123456789"),
        category: "api_key",
        envVar: "API_KEY",
      },
      {
        input: tok("ghp_", "0123456789abcdefABCDEF0123456789"),
        category: "token",
        envVar: "GITHUB_TOKEN",
      },
      {
        input: tok("gho_", "0123456789abcdefABCDEF0123456789"),
        category: "token",
        envVar: "GITHUB_TOKEN",
      },
      {
        input: tok("github_pat_", "11ABCDEF0123456789_abcdef0123456789"),
        category: "token",
        envVar: "GITHUB_TOKEN",
      },
      {
        input: tok("xoxb-", "1234567890-1234567890-abcdefGHIJKL"),
        category: "token",
        envVar: "SLACK_BOT_TOKEN",
      },
      {
        input: tok("AKIA", "0123456789ABCDEF"),
        category: "api_key",
        envVar: "AWS_ACCESS_KEY_ID",
      },
      {
        input: tok("AIza", "Sy0123456789abcdefghijklmnopqrs_123"),
        category: "api_key",
        envVar: "GOOGLE_API_KEY",
      },
      {
        input: tok("glpat-", "0123456789abcdefghij"),
        category: "token",
        envVar: "GITLAB_TOKEN",
      },
      {
        input: tok("npm_", "0123456789abcdefghij012345"),
        category: "token",
        envVar: "NPM_TOKEN",
      },
      {
        input: tok("sk_live_", "0123456789abcdefABCDEF"),
        category: "api_key",
        envVar: "STRIPE_SECRET_KEY",
      },
      {
        input: tok("rk_live_", "0123456789abcdefABCDEF"),
        category: "api_key",
        envVar: "STRIPE_SECRET_KEY",
      },
    ];

    for (const c of cases) {
      const result = detectLikelySecret(c.input);
      expect(result, `expected match for ${c.envVar}`).not.toBeNull();
      expect(result?.matched).toBe(true);
      expect(result?.category).toBe(c.category);
      expect(result?.suggestedEnvVar).toBe(c.envVar);
      expect(result?.isMultiEnv).toBe(false);
      expect(result?.secretValue).toBe(c.input);
    }
  });

  it("detects PEM private keys", () => {
    const pem = [
      tok("-----BEGIN ", "OPENSSH PRIVATE KEY-----"),
      "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB",
      tok("-----END ", "OPENSSH PRIVATE KEY-----"),
    ].join("\n");
    const result = detectLikelySecret(pem);
    expect(result).not.toBeNull();
    expect(result?.category).toBe("ssh_key");
    expect(result?.isMultiEnv).toBe(false);
  });

  it("detects single and multi-line .env secret assignments", () => {
    const singleEnv = `DATABASE_URL=postgres://app:supersecretpass@db.example.com:5432/prod`;
    const singleResult = detectLikelySecret(singleEnv);
    expect(singleResult).not.toBeNull();
    expect(singleResult?.isMultiEnv).toBe(false);
    expect(singleResult?.suggestedEnvVar).toBe("DATABASE_URL");
    expect(singleResult?.category).toBe("api_key");
    expect(singleResult?.secretValue).toBe(
      "postgres://app:supersecretpass@db.example.com:5432/prod",
    );

    const multiEnv = [
      "# Production credentials",
      `OPENAI_API_KEY=${tok("sk-proj-", "0123456789abcdefghij0123456789")}`,
      `DB_PASSWORD="my-very-strong-password-99"`,
      "EMPTY_KEY=",
    ].join("\n");
    const multiResult = detectLikelySecret(multiEnv);
    expect(multiResult).not.toBeNull();
    expect(multiResult?.isMultiEnv).toBe(true);
    expect(multiResult?.entries).toHaveLength(2);
    expect(multiResult?.entries?.[0]?.key).toBe("OPENAI_API_KEY");
    expect(multiResult?.entries?.[1]).toEqual({
      key: "DB_PASSWORD",
      value: "my-very-strong-password-99",
      category: "password",
    });
  });

  it("avoids false positives on ordinary prose, plain URLs, git SHAs, UUIDs, and non-secret env config", () => {
    const safeInputs = [
      "",
      "short",
      "Please deploy the latest build to staging and verify the health endpoint.",
      "帮我看一下这个 PR 的 diff，顺便跑一遍单测。",
      "https://github.com/zalify/offdesk/pull/623",
      "https://docs.example.com/guides/sk-getting-started-with-api-keys-in-node",
      "a1b2c3d4e5f678901234567890abcdef12345678",
      "550e8400-e29b-41d4-a716-446655440000",
      "NODE_ENV=production\nPORT=3000\nLOG_LEVEL=debug",
      "API_KEY=changeme",
      "API_KEY=short",
    ];

    for (const input of safeInputs) {
      expect(detectLikelySecret(input), `unexpected match for: ${input}`).toBeNull();
    }
  });
});

describe("parseEnvSecretLines", () => {
  it("parses KEY=VALUE lines, ignores comments & empty values, and strips quotes", () => {
    const raw = [
      "# Comment line",
      "",
      "export RENDER_API_KEY='rnd_value_1234567890'",
      'STRIPE_WEBHOOK_SECRET="whsec_quoted_value_123456"',
      "ADMIN_PASSWD=plain_pass_value # inline comment",
      "EMPTY_ONE=",
      "ONLY_QUOTES=\"\"",
      "not an assignment line",
    ].join("\n");

    expect(parseEnvSecretLines(raw)).toEqual([
      {
        key: "RENDER_API_KEY",
        value: "rnd_value_1234567890",
        category: "api_key",
      },
      {
        key: "STRIPE_WEBHOOK_SECRET",
        value: "whsec_quoted_value_123456",
        category: "api_key",
      },
      {
        key: "ADMIN_PASSWD",
        value: "plain_pass_value",
        category: "password",
      },
    ]);
  });
});

describe("formatVaultSavedNotice", () => {
  it("formats single and batch notices with reveal command and never leaks plaintext", () => {
    const fakePlaintext = tok("rnd_", "SUPER_SECRET_NEVER_LEAK_9999");

    const zhSingle = formatVaultSavedNotice(
      [
        {
          id: "abcdef12-3456-7890-abcd-ef1234567890",
          name: "Render API Key",
          env_var: "RENDER_API_KEY",
          masked_preview: "rnd_••••9999",
        },
      ],
      true,
    );
    expect(zhSingle).toContain("Render API Key");
    expect(zhSingle).toContain("$RENDER_API_KEY");
    expect(zhSingle).toContain("offdesk vault exec --secret abcdef12 -- <cmd>");
    expect(zhSingle).not.toContain(fakePlaintext);

    const enBatch = formatVaultSavedNotice(
      [
        {
          id: "11112222-3333-4444-5555-666677778888",
          name: "OpenAI API Key",
          env_var: "OPENAI_API_KEY",
        },
        {
          id: "9999aaaa-bbbb-cccc-dddd-eeeeffff0000",
          name: "GitHub Token",
        },
      ],
      false,
    );
    expect(enBatch).toContain("Saved 2 encrypted secrets");
    expect(enBatch).toContain("offdesk vault exec --secret 11112222 -- <cmd>");
    expect(enBatch).toContain("offdesk vault exec --stdin 9999aaaa -- <cmd>");
    expect(enBatch).not.toContain(fakePlaintext);
  });
});

describe("isSafeHttpUrl & helpers", () => {
  it("allows only http:// and https:// URLs", () => {
    expect(isSafeHttpUrl("https://dashboard.render.com/u/settings#api-keys")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:3000/tokens")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<h1>hi</h1>")).toBe(false);
    expect(isSafeHttpUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
    expect(isSafeHttpUrl(null)).toBe(false);
    expect(isSafeHttpUrl(undefined)).toBe(false);
  });

  it("strips pasted secret from composer text cleanly", () => {
    const key = tok("rnd_", "AbCdEf0123456789_xyz");
    expect(
      stripSecretFromComposerText(`Here is my key:\n${key}\nPlease deploy.`, key),
    ).toBe("Here is my key:\n\nPlease deploy.");
    expect(stripSecretFromComposerText(key, key)).toBe("");
  });

  it("masks short and long secret previews safely", () => {
    expect(maskSecretPreview("12345678")).toBe("••••••••");
    expect(maskSecretPreview("abcd12345678wxyz")).toBe("abcd••••wxyz");
  });
});
