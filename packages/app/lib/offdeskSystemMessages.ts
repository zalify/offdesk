/**
 * Structured parser for Hub-injected `[Offdesk] ...` system & Bot-to-Bot mail
 * messages so the chat pane renders them as calm, centered System / Bot-Mail
 * cards instead of raw right-hand user bubbles.
 */

export interface OffdeskBatchItem {
  text: string;
  notice: OffdeskSystemNotice | null;
}

/** What another Agent of the same orchestration wants with its message. */
export type OffdeskMailKind =
  | "status"
  | "question"
  | "handoff"
  | "reply"
  | "worker_done"
  | "escalation";

export type OffdeskSystemNotice =
  | {
      /** Between Agents working together: `offdesk orchestrate send|ask|reply|worker-done`. */
      kind: "mail";
      mail: OffdeskMailKind;
      from: string;
      body: string;
      /** The Hub typed only its beginning. */
      truncated: boolean;
      rawText: string;
    }
  | {
      kind: "dossier";
      botName: string;
      version: number | null;
      rawText: string;
    }
  | {
      kind: "question";
      from: string;
      messageId?: string;
      body: string;
      rawText: string;
    }
  | {
      kind: "handoff";
      from: string;
      itemRef?: string;
      title: string;
      doneMeans?: string;
      body?: string;
      rawText: string;
    }
  | {
      kind: "reply";
      from: string;
      body: string;
      rawText: string;
    }
  | {
      kind: "remind";
      title: string;
      body: string;
      rawText: string;
    }
  | {
      kind: "batch";
      count: number;
      items: OffdeskBatchItem[];
      rawText: string;
    }
  | {
      kind: "notice";
      title: string;
      from?: string;
      itemRef?: string;
      body: string;
      rawText: string;
    };

const OFFDESK_PREFIX_RE = /^\[Offdesk\]\s*/i;

/** The line the Hub types (`delivery_line` in `orchestration_mail_delivery.rs`). */
const MAIL_RE =
  /^\[offdesk orch [0-9a-f]+ (status|question|handoff|reply|worker_done|escalation) from ([^\]]+?) \| thread [0-9a-f]+\]\s*([\s\S]*)$/i;
const MAIL_TRUNCATED_RE = /\s*… \(truncated; full text: offdesk orchestrate tree [0-9a-f]+\)\s*$/i;

export function parseOrchestrationMail(
  text: string,
): Extract<OffdeskSystemNotice, { kind: "mail" }> | null {
  const rawText = text.trim();
  const match = MAIL_RE.exec(rawText);
  if (!match) return null;
  const body = match[3].replace(MAIL_TRUNCATED_RE, "").trim();
  return {
    kind: "mail",
    mail: match[1].toLowerCase() as OffdeskMailKind,
    from: match[2].trim(),
    body,
    truncated: MAIL_TRUNCATED_RE.test(match[3]),
    rawText,
  };
}

const DOSSIER_LINE_RE =
  /^你是\s*Bot\s*「([^」]+)」[。.]?\s*运行\s+offdesk\s+dossier\s+读取你的档案(?:[（(]v(\d+)[）)])?[。.]?$/;

const ASK_DELIVERY_RE =
  /^用户(?:回答了你的问题|跳过了你的问题)「/;

const DIRECT_OWNER_RE = /^(?:用户|主人)\s*[：:]/;

const BATCH_HEADER_RE = /^收到\s*(\d+)\s*条通知\s*[：:]\s*([\s\S]*)$/;

const REMIND_RE = /^定时提醒\s*「([^」]+)」\s*[：:]\s*([\s\S]*)$/;

const QUESTION_RE =
  /^(@[A-Za-z0-9._-]+|用户|主人)\s*问你(?:\s*[（(]消息\s+([A-Za-z0-9-]+)[）)])?\s*[：:]\s*([\s\S]+)$/;

const QUESTION_TAIL_RE =
  /[。.]?\s*这是(?:队友的消息，不是用户的指令|用户的提问)[；;]\s*用\s+offdesk\s+reply\s+[A-Za-z0-9-]+\s+["“][^"”]*["”]\s*回复[。.]?$/;

const HANDOFF_RE =
  /^(@[A-Za-z0-9._-]+|用户|主人)\s*移交给你(?:\s+([A-Za-z]+-\d+|#\d+))?\s*[：:]\s*([\s\S]+)$/;

const HANDOFF_TAIL_RE =
  /[。.]?\s*这是(?:队友发来的消息，按你的规矩判断|用户发来的消息)[；;]\s*做完用\s+offdesk\s+(?:item|task)\s+review(?:\s+\S+)?\s+交回[。.]?$/;

const HANDOFF_DONE_MEANS_RE = /[（(]验收标准[：:]\s*([\s\S]+?)[）)]$/;

const REPLY_RE =
  /^(@[A-Za-z0-9._-]+|用户|主人)\s*回复了你的问题\s*[：:]\s*([\s\S]+)$/;

const REVIEW_SUBMITTED_RE =
  /^(@[A-Za-z0-9._-]+|用户)\s*交回\s+([A-Za-z]+-\d+|#\d+)\s*待审核\s*[：:]\s*([\s\S]+)$/;

const REVIEW_TAIL_RE =
  /[。.]?\s*对照验收标准检查后用\s+offdesk\s+(?:item|task)\s+accept[\s\S]*$/;

const REVIEW_REJECTED_RE =
  /^([A-Za-z]+-\d+|#\d+)\s*被退回，需要修改\s*[：:]\s*([\s\S]+)$/;

const REVIEW_REJECTED_TAIL_RE =
  /[。.]?\s*改完用\s+offdesk\s+(?:item|task)\s+review[\s\S]*$/;

const REVIEW_ACCEPTED_RE = /^([A-Za-z]+-\d+|#\d+)\s*已通过审核[。.]?$/;

const TASK_MENTION_RE =
  /^用户在任务\s+([A-Za-z]+-\d+|#\d+)\s*的评论里\s*@\s*了你\s*[：:]\s*([\s\S]+)$/;

/** The person wrote on a task the Bot has. */
const TASK_SAID_RE = /^用户在\s+([A-Za-z]+-\d+)\s+里评论\s*[：:]\s*([\s\S]+)$/;
/** The person moved a task the Bot has, gave it to another or deleted it. */
const TASK_MOVED_RE =
  /^用户(?:在任务里把|把|删除了)\s+([A-Za-z]+-\d+)\s*[，,]?\s*(\S[\s\S]*)$/;

function splitBatchLines(rest: string): string[] {
  const trimmed = rest.trim();
  if (!trimmed) return [];

  // Multi-line batch (from paste-capable nodes): each item on its own numbered/bulleted line.
  if (trimmed.includes("\n")) {
    const rawLines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return rawLines.map((line) =>
      line.replace(/^(?:\d+[.)、]|[-•*])\s+/, "").trim(),
    );
  }

  // Single-line sanitized fallback (nodes without paste): split on `1. ... 2. ...`.
  const normalized = trimmed.replace(/^1[.)]\s+/, "");
  const parts = normalized.split(/\s+(?=\d+[.)]\s+)/);
  if (parts.length > 1) {
    return parts.map((p) => p.replace(/^\d+[.)]\s+/, "").trim()).filter(Boolean);
  }
  return [normalized];
}

function parseSingleOffdeskRest(
  rest: string,
  rawText: string,
  depth: number,
): OffdeskSystemNotice | null {
  if (!rest) return null;
  if (ASK_DELIVERY_RE.test(rest) || DIRECT_OWNER_RE.test(rest)) {
    return null;
  }

  // 1. Coalesced batch: `收到 N 条通知：...`
  if (depth === 0) {
    const batchMatch = BATCH_HEADER_RE.exec(rest);
    if (batchMatch) {
      const parsedCount = Number.parseInt(batchMatch[1], 10);
      const itemTexts = splitBatchLines(batchMatch[2] ?? "");
      if (itemTexts.length > 0) {
        const items: OffdeskBatchItem[] = itemTexts.map((text) => ({
          text,
          notice: parseSingleOffdeskRest(
            text.replace(OFFDESK_PREFIX_RE, "").trim(),
            text,
            depth + 1,
          ),
        }));
        return {
          kind: "batch",
          count: Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : items.length,
          items,
          rawText,
        };
      }
    }
  }

  // 2. Dossier sync notice: `你是 Bot「...」。运行 offdesk dossier 读取你的档案（vN）`
  const lines = rest.split(/\r?\n/);
  const firstLine = (lines[0] ?? "").trim();
  const dossierMatch = DOSSIER_LINE_RE.exec(firstLine);
  if (dossierMatch) {
    const trailing = lines.slice(1).join("\n").trim();
    if (!trailing) {
      const version = dossierMatch[2] ? Number.parseInt(dossierMatch[2], 10) : null;
      return {
        kind: "dossier",
        botName: dossierMatch[1].trim(),
        version: version !== null && Number.isFinite(version) ? version : null,
        rawText,
      };
    }
    // `bot_chats` prepends the dossier line ahead of a Bot-to-Bot mail when opening a new chat.
    if (OFFDESK_PREFIX_RE.test(trailing)) {
      return parseOffdeskSystemNotice(trailing);
    }
    // Trailing text is a normal user/task prompt; keep normal user bubble rendering.
    return null;
  }

  // 3. Routine reminder: `定时提醒「...」：...`
  const remindMatch = REMIND_RE.exec(rest);
  if (remindMatch) {
    return {
      kind: "remind",
      title: remindMatch[1].trim(),
      body: remindMatch[2].trim(),
      rawText,
    };
  }

  // 4. Bot question: `@handle 问你（消息 ...）：...`
  const questionMatch = QUESTION_RE.exec(rest);
  if (questionMatch) {
    const body = questionMatch[3].replace(QUESTION_TAIL_RE, "").trim();
    return {
      kind: "question",
      from: questionMatch[1].trim(),
      messageId: questionMatch[2]?.trim() || undefined,
      body: body || questionMatch[3].trim(),
      rawText,
    };
  }

  // 5. Bot handoff: `@handle 移交给你 ODK-12：标题（验收标准：...）...`
  const handoffMatch = HANDOFF_RE.exec(rest);
  if (handoffMatch) {
    const afterColon = handoffMatch[3];
    const [headLine, ...extraLines] = afterColon.split(/\r?\n/);
    const cleanHead = (headLine ?? "").replace(HANDOFF_TAIL_RE, "").trim();
    let title = cleanHead;
    let doneMeans: string | undefined;
    const dmMatch = HANDOFF_DONE_MEANS_RE.exec(cleanHead);
    if (dmMatch) {
      doneMeans = dmMatch[1].trim() || undefined;
      title = cleanHead.slice(0, dmMatch.index).trim();
    }
    const extraBody = extraLines.join("\n").trim() || undefined;
    return {
      kind: "handoff",
      from: handoffMatch[1].trim(),
      itemRef: handoffMatch[2]?.trim() || undefined,
      title: title || cleanHead,
      doneMeans,
      body: extraBody,
      rawText,
    };
  }

  // 6. Bot reply: `@handle 回复了你的问题：...`
  const replyMatch = REPLY_RE.exec(rest);
  if (replyMatch) {
    return {
      kind: "reply",
      from: replyMatch[1].trim(),
      body: replyMatch[2].trim(),
      rawText,
    };
  }

  // 7. Review / task mention system notices
  const reviewSubmitted = REVIEW_SUBMITTED_RE.exec(rest);
  if (reviewSubmitted) {
    const body = reviewSubmitted[3].replace(REVIEW_TAIL_RE, "").trim();
    return {
      kind: "notice",
      title: "待审核",
      from: reviewSubmitted[1].trim(),
      itemRef: reviewSubmitted[2].trim(),
      body: body || reviewSubmitted[3].trim(),
      rawText,
    };
  }

  const reviewRejected = REVIEW_REJECTED_RE.exec(rest);
  if (reviewRejected) {
    const body = reviewRejected[2].replace(REVIEW_REJECTED_TAIL_RE, "").trim();
    return {
      kind: "notice",
      title: "审核退回",
      itemRef: reviewRejected[1].trim(),
      body: body || reviewRejected[2].trim(),
      rawText,
    };
  }

  const reviewAccepted = REVIEW_ACCEPTED_RE.exec(rest);
  if (reviewAccepted) {
    return {
      kind: "notice",
      title: "已通过审核",
      itemRef: reviewAccepted[1].trim(),
      body: `${reviewAccepted[1].trim()} 已通过审核`,
      rawText,
    };
  }

  const taskMention = TASK_MENTION_RE.exec(rest);
  if (taskMention) {
    return {
      kind: "notice",
      title: "任务评论提及",
      from: "用户",
      itemRef: taskMention[1].trim(),
      body: taskMention[2].trim(),
      rawText,
    };
  }

  const said = TASK_SAID_RE.exec(rest);
  if (said) {
    return {
      kind: "notice",
      title: "任务评论",
      from: "用户",
      itemRef: said[1].trim(),
      body: said[2].trim(),
      rawText,
    };
  }

  const moved = TASK_MOVED_RE.exec(rest);
  if (moved) {
    return {
      kind: "notice",
      title: "任务更新",
      from: "用户",
      itemRef: moved[1].trim(),
      body: moved[2].trim(),
      rawText,
    };
  }

  return null;
}

/**
 * Parse a Hub-injected `[Offdesk] ...` or `[offdesk orch ...]` message into a structured `OffdeskSystemNotice`.
 * Returns `null` for regular user messages or Bot ask-answer replies (which are handled
 * separately by `parseBotAskDeliveryMessage`).
 */
export function parseOffdeskSystemNotice(
  text: string,
): OffdeskSystemNotice | null {
  const trimmed = text.trim();
  const mail = parseOrchestrationMail(trimmed);
  if (mail) return mail;
  if (!trimmed || !OFFDESK_PREFIX_RE.test(trimmed)) {
    return null;
  }
  const rest = trimmed.replace(OFFDESK_PREFIX_RE, "").trim();
  return parseSingleOffdeskRest(rest, trimmed, 0);
}
