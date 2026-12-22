// OFF-176: what a problem report may carry. Reports become tasks the team reads, so
// every string that goes in (error lines, the Hub's address, the description)
// passes through here first: tokens, passwords and keys are masked. Offdesk
// Cloud masks again on its side.

export const REDACTED = "[已隐藏]";

const PATTERNS: Array<[RegExp, string | ((match: string, ...groups: string[]) => string)]> = [
  // Authorization: Bearer xxx / Basic xxx
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, (_m, scheme: string) => `${scheme} ${REDACTED}`],
  // key=value or "key": "value" for secret-looking keys, in URLs, JSON and logs
  [
    /\b((?:access_?|refresh_?|id_?|auth_?|api_?|session_?)?(?:token|password|passwd|pwd|secret|api_?key|apikey|signature|credential)s?)(["']?\s*[:=]\s*["']?)([^\s"'&,;}]+)/gi,
    (_m, key: string, sep: string) => `${key}${sep}${REDACTED}`,
  ],
  // OAuth and pairing values in URL queries and fragments
  [/([?&#](?:code|state|key|sig|t|k)=)[^&\s#]+/gi, (_m, key: string) => `${key}${REDACTED}`],
  // GitHub, OpenAI/Anthropic-style and Slack tokens
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, REDACTED],
  // JWTs
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED],
  // URL credentials: https://user:pass@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, (_m, scheme: string) => `${scheme}${REDACTED}@`],
  // Long hex / base64 blobs (keys, device secrets)
  [/\b[A-Fa-f0-9]{40,}\b/g, REDACTED],
  [/\b(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[A-Za-z])[A-Za-z0-9+_-]{48,}={0,2}/g, REDACTED],
];

/** The text with anything that looks like a credential masked. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) {
    out = out.replace(pattern, replacement as never);
  }
  return out;
}

/**
 * A Hub or page address fit for a report: scheme, host and port only. Paths,
 * queries and fragments can hold pairing tokens (`#token=…`), so they never go.
 */
export function safeOrigin(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return parsed.protocol.replace(/:$/, "");
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/** A route fit for a report: the path, no query or fragment, ids kept short. */
export function safeRoute(pathname: string | null | undefined): string {
  const path = (pathname ?? "/").split(/[?#]/)[0] || "/";
  return redactSecrets(path).slice(0, 200);
}
