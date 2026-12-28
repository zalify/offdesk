/**
 * Client-side heuristics for detecting pasted secrets in the chat composer,
 * parsing `.env` batches, validating external secret-acquisition links, and
 * formatting plaintext-free Vault reference notices.
 */

export type SecretCategory =
  | "api_key"
  | "token"
  | "password"
  | "ssh_key"
  | "other";

export interface ParsedEnvSecretEntry {
  key: string;
  value: string;
  category: SecretCategory;
}

export interface DetectedSecretMatch {
  matched: true;
  label: string;
  category: SecretCategory;
  suggestedName: string;
  suggestedEnvVar: string | null;
  isMultiEnv: boolean;
  entries?: ParsedEnvSecretEntry[];
  /** Extracted raw secret value (or full `.env` text for multi-entry batches). */
  secretValue: string;
}

interface VendorPatternSpec {
  regex: RegExp;
  label: string;
  category: SecretCategory;
  suggestedName: string;
  suggestedEnvVar: string;
}

const VENDOR_PATTERNS: readonly VendorPatternSpec[] = [
  {
    regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/,
    label: "Anthropic API Key",
    category: "api_key",
    suggestedName: "Anthropic API Key",
    suggestedEnvVar: "ANTHROPIC_API_KEY",
  },
  {
    regex: /\bsk-proj-[A-Za-z0-9_-]{20,}\b/,
    label: "OpenAI Project Key",
    category: "api_key",
    suggestedName: "OpenAI API Key",
    suggestedEnvVar: "OPENAI_API_KEY",
  },
  {
    regex: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/,
    label: "Stripe Live Key",
    category: "api_key",
    suggestedName: "Stripe API Key",
    suggestedEnvVar: "STRIPE_SECRET_KEY",
  },
  {
    regex: /\brnd_[A-Za-z0-9_-]{16,}\b/,
    label: "Render API Key",
    category: "api_key",
    suggestedName: "Render API Key",
    suggestedEnvVar: "RENDER_API_KEY",
  },
  {
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    label: "GitHub Personal Token",
    category: "token",
    suggestedName: "GitHub Token",
    suggestedEnvVar: "GITHUB_TOKEN",
  },
  {
    regex: /\bghp_[A-Za-z0-9]{20,}\b/,
    label: "GitHub Token",
    category: "token",
    suggestedName: "GitHub Token",
    suggestedEnvVar: "GITHUB_TOKEN",
  },
  {
    regex: /\bgho_[A-Za-z0-9]{20,}\b/,
    label: "GitHub OAuth Token",
    category: "token",
    suggestedName: "GitHub Token",
    suggestedEnvVar: "GITHUB_TOKEN",
  },
  {
    regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/,
    label: "GitLab Token",
    category: "token",
    suggestedName: "GitLab Token",
    suggestedEnvVar: "GITLAB_TOKEN",
  },
  {
    regex: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/,
    label: "Slack Token",
    category: "token",
    suggestedName: "Slack Token",
    suggestedEnvVar: "SLACK_BOT_TOKEN",
  },
  {
    regex: /\bAKIA[0-9A-Z]{16}\b/,
    label: "AWS Access Key",
    category: "api_key",
    suggestedName: "AWS Access Key",
    suggestedEnvVar: "AWS_ACCESS_KEY_ID",
  },
  {
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
    label: "Google API Key",
    category: "api_key",
    suggestedName: "Google API Key",
    suggestedEnvVar: "GOOGLE_API_KEY",
  },
  {
    regex: /\bnpm_[A-Za-z0-9]{20,}\b/,
    label: "npm Token",
    category: "token",
    suggestedName: "npm Token",
    suggestedEnvVar: "NPM_TOKEN",
  },
  {
    regex: /\bsk-[A-Za-z0-9_-]{20,}\b/,
    label: "API Key (sk-...)",
    category: "api_key",
    suggestedName: "API Key",
    suggestedEnvVar: "API_KEY",
  },
];

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{16,}/;

const ENV_SENSITIVE_KEY_RE =
  /(?:SECRET|TOKEN|API_KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY|DSN|DATABASE_URL)/i;

const ENV_PLACEHOLDER_VALUE_RE =
  /^(?:<[^>]+>|\$\{[^}]+\}|\$[A-Z0-9_]+|your[_-]?.*|changeme|change[_-]?me|example|placeholder|xxx+|redacted|todo|replace[_-]?me)$/i;

const ENV_LINE_RE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

function inferCategoryFromEnvKey(key: string, value: string): SecretCategory {
  const upper = key.toUpperCase();
  if (
    upper.includes("PRIVATE_KEY") ||
    upper.includes("SSH_KEY") ||
    PEM_PRIVATE_KEY_RE.test(value)
  ) {
    return "ssh_key";
  }
  if (upper.includes("PASSWORD") || upper.includes("PASSWD")) {
    return "password";
  }
  if (upper.includes("TOKEN") || upper.includes("PAT") || upper.includes("JWT")) {
    return "token";
  }
  if (
    upper.includes("API_KEY") ||
    upper.includes("APIKEY") ||
    upper.includes("ACCESS_KEY") ||
    upper.includes("SECRET") ||
    upper.includes("DSN") ||
    upper.includes("DATABASE_URL")
  ) {
    return "api_key";
  }
  for (const spec of VENDOR_PATTERNS) {
    if (spec.regex.test(value)) {
      return spec.category;
    }
  }
  return "other";
}

function unquoteEnvValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    trimmed.length >= 2 &&
    trimmed.startsWith('"') &&
    trimmed.endsWith('"')
  ) {
    return trimmed
      .slice(1, -1)
      .replace(/\\n/g, "\n")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  if (
    trimmed.length >= 2 &&
    trimmed.startsWith("'") &&
    trimmed.endsWith("'")
  ) {
    return trimmed.slice(1, -1);
  }
  // Strip unquoted trailing inline comment (`VALUE # comment`)
  const commentIdx = trimmed.search(/\s+#/);
  return (commentIdx >= 0 ? trimmed.slice(0, commentIdx) : trimmed).trim();
}

export function humanizeEnvKey(key: string): string {
  return key
    .trim()
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((part) => {
      const upper = part.toUpperCase();
      if (["API", "URL", "URI", "DSN", "SSH", "AWS", "GCP", "JWT", "PAT", "ID", "NPM"].includes(upper)) {
        return upper;
      }
      return upper.charAt(0) + upper.slice(1).toLowerCase();
    })
    .join(" ");
}

/**
 * Parses single-line or multi-line `.env` `KEY=VALUE` assignments.
 * Ignores blank lines, `#` comments, and entries with empty values; strips optional quotes.
 */
export function parseEnvSecretLines(text: string): ParsedEnvSecretEntry[] {
  const results: ParsedEnvSecretEntry[] = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = ENV_LINE_RE.exec(line);
    if (!match) continue;

    const key = match[1]!;
    const rawVal = match[2] ?? "";
    const value = unquoteEnvValue(rawVal);
    if (!value) continue;

    results.push({
      key,
      value,
      category: inferCategoryFromEnvKey(key, value),
    });
  }

  return results;
}

function isSensitiveEnvEntry(entry: ParsedEnvSecretEntry): boolean {
  if (entry.value.length < 8) return false;
  if (ENV_PLACEHOLDER_VALUE_RE.test(entry.value)) return false;
  if (ENV_SENSITIVE_KEY_RE.test(entry.key)) return true;
  return VENDOR_PATTERNS.some((spec) => spec.regex.test(entry.value));
}

/**
 * Masks a secret value for local UI previews without exposing plaintext.
 */
export function maskSecretPreview(value: string): string {
  const chars = Array.from(value);
  if (chars.length <= 8) return "••••••••";
  return `${chars.slice(0, 4).join("")}••••${chars.slice(-4).join("")}`;
}

/**
 * High-confidence detector for pasted secrets (vendor API keys/tokens, PEM private keys,
 * and `.env` secret assignments). Designed to avoid false positives on ordinary prose,
 * plain URLs, git commit SHAs, and UUIDs.
 */
export function detectLikelySecret(text: string): DetectedSecretMatch | null {
  const trimmed = text.trim();
  if (trimmed.length < 10) return null;

  // 1. PEM private keys
  if (PEM_PRIVATE_KEY_RE.test(trimmed)) {
    const pemMatch = trimmed.match(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/,
    );
    return {
      matched: true,
      label: "PEM Private Key",
      category: "ssh_key",
      suggestedName: "Private Key",
      suggestedEnvVar: null,
      isMultiEnv: false,
      secretValue: pemMatch ? pemMatch[0].trim() : trimmed,
    };
  }

  // 2. `.env` single or multi-line assignments
  const envEntries = parseEnvSecretLines(trimmed);
  const sensitiveEntries = envEntries.filter(isSensitiveEnvEntry);
  if (sensitiveEntries.length > 0) {
    if (envEntries.length > 1) {
      const first = sensitiveEntries[0]!;
      return {
        matched: true,
        label: `.env (${envEntries.length} vars)`,
        category: first.category,
        suggestedName: humanizeEnvKey(first.key),
        suggestedEnvVar: first.key,
        isMultiEnv: true,
        entries: envEntries,
        secretValue: trimmed,
      };
    }

    const entry = sensitiveEntries[0]!;
    const vendor = VENDOR_PATTERNS.find((spec) => spec.regex.test(entry.value));
    return {
      matched: true,
      label: vendor ? `${vendor.label} (.env)` : `.env (${entry.key})`,
      category: vendor ? vendor.category : entry.category,
      suggestedName: humanizeEnvKey(entry.key),
      suggestedEnvVar: entry.key,
      isMultiEnv: false,
      entries: [entry],
      secretValue: entry.value,
    };
  }

  // 3. Vendor API keys & tokens (strip plain http(s) URLs first so URL slugs don't false-trigger)
  const textWithoutUrls = trimmed.replace(/https?:\/\/[^\s"'<>]+/gi, " ");
  for (const spec of VENDOR_PATTERNS) {
    const m = spec.regex.exec(textWithoutUrls);
    if (m) {
      return {
        matched: true,
        label: spec.label,
        category: spec.category,
        suggestedName: spec.suggestedName,
        suggestedEnvVar: spec.suggestedEnvVar,
        isMultiEnv: false,
        secretValue: m[0],
      };
    }
  }

  return null;
}

/**
 * Formats a plaintext-free chat notification telling the Bot how to inject saved
 * Vault secret(s) via `offdesk vault exec`.
 */
export function formatVaultSavedNotice(
  items: Array<{
    id: string;
    name: string;
    env_var?: string | null;
    masked_preview?: string;
  }>,
  isZh: boolean,
): string {
  if (items.length === 0) return "";

  const execCmd = (item: { id: string; env_var?: string | null }) => {
    const shortId = item.id.slice(0, 8);
    return item.env_var
      ? `offdesk vault exec --secret ${shortId} -- <cmd>`
      : `offdesk vault exec --stdin ${shortId} -- <cmd>`;
  };

  if (items.length === 1) {
    const item = items[0]!;
    const shortId = item.id.slice(0, 8);
    const envPart = item.env_var ? ` (\`$${item.env_var}\`)` : "";
    const cmd = execCmd(item);
    if (isZh) {
      return `已加密存入 Vault：**${item.name}**${envPart}（ID \`${shortId}\`）。请使用 \`${cmd}\` 注入执行（或 \`--env VAR=${shortId}\` / \`--stdin ${shortId}\`）。`;
    }
    return `Saved encrypted to Vault: **${item.name}**${envPart} (ID \`${shortId}\`). Use \`${cmd}\` to inject it (or \`--env VAR=${shortId}\` / \`--stdin ${shortId}\`).`;
  }

  const header = isZh
    ? `已加密存入 ${items.length} 项密钥到 Vault，请按需通过 \`offdesk vault exec\` 注入使用：`
    : `Saved ${items.length} encrypted secrets to Vault. Inject them with \`offdesk vault exec\`:`;

  const lines = items.map((item) => {
    const envPart = item.env_var ? ` (\`$${item.env_var}\`)` : "";
    return `- **${item.name}**${envPart} — \`${execCmd(item)}\``;
  });

  return `${header}\n${lines.join("\n")}`;
}

/**
 * Removes a pasted secret string from composer text cleanly when moving it to Vault.
 */
export function stripSecretFromComposerText(
  composerText: string,
  pastedSecret: string,
): string {
  if (!composerText || !pastedSecret) return composerText;
  const idx = composerText.indexOf(pastedSecret);
  if (idx === -1) {
    const trimmed = pastedSecret.trim();
    if (!trimmed) return composerText;
    const trimmedIdx = composerText.indexOf(trimmed);
    if (trimmedIdx === -1) return composerText;
    const before = composerText.slice(0, trimmedIdx);
    const after = composerText.slice(trimmedIdx + trimmed.length);
    return `${before}${after}`.replace(/\n{3,}/g, "\n\n").trim();
  }
  const before = composerText.slice(0, idx);
  const after = composerText.slice(idx + pastedSecret.length);
  return `${before}${after}`.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Returns true ONLY for valid `http://` or `https://` URLs.
 */
export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
