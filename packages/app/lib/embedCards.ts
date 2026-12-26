import {
  FORBIDDEN_MAGIC_ALL_ID,
  MAX_QUERY_STATUS_ENTITIES,
  parseKitikUri,
  type EmbedNavigateInput,
  type EmbedQueryStatusEntity,
  type HostEntityStatusEntry,
  type HostEntityStatusState,
} from "./embedBridge";

export type OffdeskCardPriority = "P0" | "P1" | "P2" | "P3";

export interface OffdeskCardNavigate {
  target?: "customer" | "message" | "entity";
  targetType?: string;
  targetId?: string;
  customerId?: string;
  messageId?: string;
  threadId?: string;
  channel?: string;
}

export interface OffdeskCardItem {
  entityType: string;
  entityId: string;
  priority: OffdeskCardPriority;
  title: string;
  subtitle?: string;
  reason?: string;
  nextStep?: string;
  actionLabel?: string;
  navigate?: OffdeskCardNavigate;
  issueVersion?: string;
}

export interface OffdeskCardsSummary {
  totalAuthorized?: number;
  omittedByPriority?: Record<string, number>;
}

export interface OffdeskCardsBlock {
  version: 1;
  kind:
    | "morning_briefing"
    | "evening_summary"
    | "query_result"
    | (string & {});
  snapshotAt?: string;
  summary?: OffdeskCardsSummary;
  items: OffdeskCardItem[];
  isFallback?: boolean;
  fallbackReason?: string;
}

export type OffdeskMessageSegment =
  | { type: "prose"; text: string }
  | { type: "cards"; block: OffdeskCardsBlock };

export interface CardOverlayState {
  state: HostEntityStatusState;
  label?: string;
  updatedAt?: string;
  /** True when the host reports `"unavailable"` — details MUST be hidden and navigation disabled. */
  masked: boolean;
  navigable: boolean;
  muted: boolean;
}

const VALID_PRIORITIES = new Set<OffdeskCardPriority>(["P0", "P1", "P2", "P3"]);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const KITIK_CUSTOMER_URI_SCAN_RE =
  /kitik:\/\/customer\/[A-Za-z0-9_-]{8,64}(?:\?[^\s)"'>\]]*)?/gi;

function parseSafeString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined;
  return trimmed;
}

function parsePriority(value: unknown): OffdeskCardPriority | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  if (VALID_PRIORITIES.has(upper as OffdeskCardPriority)) {
    return upper as OffdeskCardPriority;
  }
  return null;
}

function parseCardNavigate(raw: unknown): OffdeskCardNavigate | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const rec = raw as Record<string, unknown>;
  const target =
    rec.target === "customer" ||
    rec.target === "message" ||
    rec.target === "entity"
      ? rec.target
      : undefined;
  const targetType = parseSafeString(rec.targetType);
  const targetId = parseSafeString(rec.targetId);
  const customerId = parseSafeString(rec.customerId);
  const messageId = parseSafeString(rec.messageId);
  const threadId = parseSafeString(rec.threadId);
  const channel = parseSafeString(rec.channel);

  if (
    customerId === FORBIDDEN_MAGIC_ALL_ID ||
    targetId === FORBIDDEN_MAGIC_ALL_ID
  ) {
    return undefined;
  }

  const nav: OffdeskCardNavigate = {
    ...(target !== undefined ? { target } : {}),
    ...(targetType !== undefined ? { targetType } : {}),
    ...(targetId !== undefined ? { targetId } : {}),
    ...(customerId !== undefined ? { customerId } : {}),
    ...(messageId !== undefined ? { messageId } : {}),
    ...(threadId !== undefined ? { threadId } : {}),
    ...(channel !== undefined ? { channel } : {}),
  };

  return Object.keys(nav).length > 0 ? nav : undefined;
}

function parseCardsSummary(raw: unknown): OffdeskCardsSummary | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const rec = raw as Record<string, unknown>;
  let totalAuthorized: number | undefined;
  if (
    typeof rec.totalAuthorized === "number" &&
    Number.isFinite(rec.totalAuthorized) &&
    rec.totalAuthorized >= 0
  ) {
    totalAuthorized = Math.floor(rec.totalAuthorized);
  }

  let omittedByPriority: Record<string, number> | undefined;
  if (
    rec.omittedByPriority &&
    typeof rec.omittedByPriority === "object" &&
    !Array.isArray(rec.omittedByPriority)
  ) {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(
      rec.omittedByPriority as Record<string, unknown>,
    )) {
      const key = parseSafeString(k);
      if (
        key &&
        key !== "__proto__" &&
        key !== "constructor" &&
        key !== "prototype" &&
        typeof v === "number" &&
        Number.isFinite(v) &&
        v >= 0
      ) {
        out[key] = Math.floor(v);
      }
    }
    if (Object.keys(out).length > 0) {
      omittedByPriority = out;
    }
  }

  if (totalAuthorized === undefined && omittedByPriority === undefined) {
    return undefined;
  }
  return {
    ...(totalAuthorized !== undefined ? { totalAuthorized } : {}),
    ...(omittedByPriority !== undefined ? { omittedByPriority } : {}),
  };
}

function parseCardItem(raw: unknown): OffdeskCardItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  const entityType = parseSafeString(rec.entityType);
  const entityId = parseSafeString(rec.entityId);
  const priority = parsePriority(rec.priority);
  const title = parseSafeString(rec.title);

  if (
    !entityType ||
    !entityId ||
    entityId === FORBIDDEN_MAGIC_ALL_ID ||
    !priority ||
    !title
  ) {
    return null;
  }

  const subtitle = parseSafeString(rec.subtitle);
  const reason = parseSafeString(rec.reason);
  const nextStep = parseSafeString(rec.nextStep);
  const actionLabel = parseSafeString(rec.actionLabel);
  const issueVersion = parseSafeString(rec.issueVersion);
  const navigate = parseCardNavigate(rec.navigate);

  return {
    entityType,
    entityId,
    priority,
    title,
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(nextStep !== undefined ? { nextStep } : {}),
    ...(actionLabel !== undefined ? { actionLabel } : {}),
    ...(navigate !== undefined ? { navigate } : {}),
    ...(issueVersion !== undefined ? { issueVersion } : {}),
  };
}

/**
 * Parse and strictly validate a fenced `offdesk-cards` JSON block (`version: 1`).
 * Returns `null` on malformed JSON or invalid schema so callers fall back cleanly to prose.
 */
export function parseOffdeskCardsBlock(
  jsonText: string,
): OffdeskCardsBlock | null {
  if (typeof jsonText !== "string") return null;
  const trimmed = jsonText.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  if (rec.version !== 1) return null;

  const kind = parseSafeString(rec.kind);
  if (!kind) return null;

  if (!Array.isArray(rec.items)) return null;

  const items: OffdeskCardItem[] = [];
  for (const rawItem of rec.items) {
    const valid = parseCardItem(rawItem);
    if (valid) items.push(valid);
  }
  // If raw items were supplied but every single one was malformed, reject the block
  if (rec.items.length > 0 && items.length === 0) {
    return null;
  }

  const snapshotAt = parseSafeString(rec.snapshotAt);
  const summary = parseCardsSummary(rec.summary);
  const isFallback = rec.isFallback === true ? true : undefined;
  const fallbackReason = parseSafeString(rec.fallbackReason);

  return {
    version: 1,
    kind,
    ...(snapshotAt !== undefined ? { snapshotAt } : {}),
    ...(summary !== undefined ? { summary } : {}),
    items,
    ...(isFallback !== undefined ? { isFallback } : {}),
    ...(fallbackReason !== undefined ? { fallbackReason } : {}),
  };
}

/**
 * Split assistant markdown into alternating `{ type: "prose", text }` and
 * `{ type: "cards", block }` segments by extracting fenced ```` ```offdesk-cards ... ``` ````
 * JSON blocks. Malformed JSON or unclosed streaming fences fall back cleanly to prose.
 */
export function splitMessageWithOffdeskCards(
  markdown: string,
): OffdeskMessageSegment[] {
  if (!markdown) return [];

  const lines = markdown.split("\n");
  const segments: OffdeskMessageSegment[] = [];
  const proseLines: string[] = [];

  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  let isCardsFence = false;
  let cardsFenceOpenLine = "";
  let cardsBodyLines: string[] = [];

  const flushProse = () => {
    if (proseLines.length === 0) return;
    const text = proseLines.join("\n").trim();
    proseLines.length = 0;
    if (!text) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.type === "prose") {
      prev.text = `${prev.text}\n\n${text}`;
    } else {
      segments.push({ type: "prose", text });
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (activeFenceChar === null) {
      const openMatch = /^\s{0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
      if (openMatch) {
        const fenceChar = openMatch[1][0] as "`" | "~";
        const fenceLen = openMatch[1].length;
        const info = openMatch[2].trim().toLowerCase();
        activeFenceChar = fenceChar;
        activeFenceLen = fenceLen;
        if (info === "offdesk-cards") {
          isCardsFence = true;
          cardsFenceOpenLine = line;
          cardsBodyLines = [];
        } else {
          isCardsFence = false;
          proseLines.push(line);
        }
        continue;
      }
      proseLines.push(line);
      continue;
    }

    const closeRe = new RegExp(
      `^\\s{0,3}${activeFenceChar}{${activeFenceLen},}\\s*$`,
    );
    if (closeRe.test(line)) {
      if (isCardsFence) {
        const block = parseOffdeskCardsBlock(cardsBodyLines.join("\n"));
        if (block) {
          flushProse();
          segments.push({ type: "cards", block });
        } else {
          // Malformed JSON or invalid schema -> fall back cleanly to prose
          proseLines.push(cardsFenceOpenLine, ...cardsBodyLines, line);
        }
        isCardsFence = false;
        cardsFenceOpenLine = "";
        cardsBodyLines = [];
      } else {
        proseLines.push(line);
      }
      activeFenceChar = null;
      activeFenceLen = 0;
      continue;
    }

    if (isCardsFence) {
      cardsBodyLines.push(line);
    } else {
      proseLines.push(line);
    }
  }

  // Unclosed streaming `offdesk-cards` block falls back cleanly to prose
  if (isCardsFence) {
    proseLines.push(cardsFenceOpenLine, ...cardsBodyLines);
  }
  flushProse();

  return segments;
}

/**
 * Strip fenced code blocks from prose before scanning for `kitik://customer/<id>` links.
 */
function stripFencedCodeBlocks(prose: string): string {
  const lines = prose.split("\n");
  const kept: string[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    if (fenceChar === null) {
      const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (m) {
        fenceChar = m[1][0] as "`" | "~";
        fenceLen = m[1].length;
        continue;
      }
      kept.push(line);
    } else {
      const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }
  return kept.join("\n");
}

/**
 * Collect deduplicated `{ entityType, entityId, since?, issueVersion? }[]` from
 * both `offdesk-cards` blocks AND `kitik://customer/<id>` links across messages.
 * Capped at 50 entities per query by default.
 */
export function collectQueryStatusEntities(
  markdowns: readonly string[],
  maxEntities: number = MAX_QUERY_STATUS_ENTITIES,
): EmbedQueryStatusEntity[] {
  const cap = Math.max(0, Math.min(MAX_QUERY_STATUS_ENTITIES, Math.floor(maxEntities)));
  if (cap === 0) return [];

  const byKey = new Map<string, EmbedQueryStatusEntity>();
  const order: string[] = [];

  const recordEntity = (entity: EmbedQueryStatusEntity) => {
    const key = `${entity.entityType}:${entity.entityId}`;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        ...existing,
        ...(entity.since !== undefined ? { since: entity.since } : {}),
        ...(entity.issueVersion !== undefined
          ? { issueVersion: entity.issueVersion }
          : {}),
      });
      return;
    }
    if (order.length >= cap) return;
    order.push(key);
    byKey.set(key, entity);
  };

  for (const md of markdowns) {
    if (typeof md !== "string" || !md) continue;
    const segments = splitMessageWithOffdeskCards(md);
    for (const seg of segments) {
      if (seg.type === "cards") {
        const snapshotAt = seg.block.snapshotAt;
        for (const item of seg.block.items) {
          recordEntity({
            entityType: item.entityType,
            entityId: item.entityId,
            ...(snapshotAt !== undefined ? { since: snapshotAt } : {}),
            ...(item.issueVersion !== undefined
              ? { issueVersion: item.issueVersion }
              : {}),
          });
        }
      } else {
        const scannable = stripFencedCodeBlocks(seg.text);
        KITIK_CUSTOMER_URI_SCAN_RE.lastIndex = 0;
        let match = KITIK_CUSTOMER_URI_SCAN_RE.exec(scannable);
        while (match) {
          const parsed = parseKitikUri(match[0]);
          if (parsed && parsed.target === "customer") {
            recordEntity({
              entityType: "customer",
              entityId: parsed.customerId,
            });
          }
          match = KITIK_CUSTOMER_URI_SCAN_RE.exec(scannable);
        }
      }
    }
  }

  return order.map((key) => byKey.get(key)!);
}

/**
 * Pure immutable merge of authoritative host status updates into the overlay map.
 */
export function mergeHostStatusMap(
  prev: Readonly<Record<string, HostEntityStatusEntry>>,
  incoming: Readonly<Record<string, HostEntityStatusEntry>>,
): Record<string, HostEntityStatusEntry> {
  const next: Record<string, HostEntityStatusEntry> = { ...prev };
  for (const [key, entry] of Object.entries(incoming)) {
    if (
      key === "__proto__" ||
      key === "constructor" ||
      key === "prototype" ||
      !entry
    ) {
      continue;
    }
    next[key] = { ...entry };
  }
  return next;
}

/**
 * Resolve the live UI overlay state for an `OffdeskCardItem` without mutating
 * the original card or assistant message.
 * Looks up both `"${entityType}:${entityId}"` and plain `entityId` keys.
 * When the host reports `"unavailable"`, returns `masked: true` and `navigable: false`
 * so stale-privilege details are never exposed or clickable.
 */
export function resolveCardOverlayState(
  item: Pick<OffdeskCardItem, "entityType" | "entityId">,
  statusMap: Readonly<Record<string, HostEntityStatusEntry>>,
): CardOverlayState {
  const compositeKey = `${item.entityType}:${item.entityId}`;
  const entry = statusMap[compositeKey] ?? statusMap[item.entityId];

  if (!entry) {
    return {
      state: "open",
      masked: false,
      navigable: true,
      muted: false,
    };
  }

  if (entry.state === "unavailable") {
    return {
      state: "unavailable",
      ...(entry.label !== undefined ? { label: entry.label } : {}),
      ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
      masked: true,
      navigable: false,
      muted: true,
    };
  }

  if (entry.state === "done") {
    return {
      state: "done",
      ...(entry.label !== undefined ? { label: entry.label } : {}),
      ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
      masked: false,
      navigable: true,
      muted: true,
    };
  }

  return {
    state: entry.state,
    ...(entry.label !== undefined ? { label: entry.label } : {}),
    ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
    masked: false,
    navigable: true,
    muted: false,
  };
}

/**
 * Convert an `OffdeskCardItem` into a structured `EmbedNavigateInput` for `sendEmbedNavigate`.
 */
export function resolveCardNavigateInput(
  item: OffdeskCardItem,
): EmbedNavigateInput | null {
  const nav = item.navigate;
  if (nav?.target === "message" && nav.messageId) {
    return {
      target: "message",
      messageId: nav.messageId,
      ...(nav.customerId !== undefined ? { customerId: nav.customerId } : {}),
      ...(nav.channel !== undefined ? { channel: nav.channel } : {}),
      ...(nav.threadId !== undefined ? { threadId: nav.threadId } : {}),
    };
  }

  if (
    nav?.target === "customer" ||
    (!nav?.target && item.entityType === "customer")
  ) {
    const customerId = nav?.customerId ?? nav?.targetId ?? item.entityId;
    if (!customerId || customerId === FORBIDDEN_MAGIC_ALL_ID) return null;
    return {
      target: "customer",
      customerId,
      targetType: "customer",
      targetId: customerId,
      ...(nav?.channel !== undefined ? { channel: nav.channel } : {}),
      ...(nav?.threadId !== undefined ? { threadId: nav.threadId } : {}),
    };
  }

  const targetType = nav?.targetType ?? item.entityType;
  const targetId = nav?.targetId ?? item.entityId;
  if (!targetType || !targetId || targetId === FORBIDDEN_MAGIC_ALL_ID) {
    return null;
  }
  return {
    target: "entity",
    targetType,
    targetId,
    ...(nav?.customerId !== undefined ? { customerId: nav.customerId } : {}),
    ...(nav?.channel !== undefined ? { channel: nav.channel } : {}),
    ...(nav?.threadId !== undefined ? { threadId: nav.threadId } : {}),
  };
}

/**
 * Deterministic fallback `OffdeskCardsBlock` rendered when `on_first_open`
 * morning briefing fails, times out, or returns `fallback: true`, preventing a blank screen.
 */
export function buildFallbackBriefingBlock(reason?: string): OffdeskCardsBlock {
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  return {
    version: 1,
    kind: "morning_briefing",
    items: [],
    isFallback: true,
    fallbackReason:
      trimmed ||
      "今日晨报暂未自动生成，你可以直接输入问题查询待处理事项，或稍后重试。",
  };
}
