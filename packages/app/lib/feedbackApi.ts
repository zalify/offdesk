// OFF-176: sending a problem report. Offdesk Cloud (POST /api/feedback) keeps
// it and opens a task for the Offdesk team with the screenshots attached;
// nothing but the report leaves the app. Signed out of Cloud, a report still goes (without an account).

import { DEFAULT_CLOUD_URL } from "./cloudEndpoints";
import { loadCloudConfig } from "./cloudClient";
import type { FeedbackEnvironment } from "./feedbackEnvironment";
import { redactSecrets } from "./feedbackRedact";

export const FEEDBACK_MAX_SCREENSHOTS = 6;
export const FEEDBACK_MAX_SCREENSHOT_BYTES = 6 * 1024 * 1024;
export const FEEDBACK_MAX_DESCRIPTION = 5000;

export interface FeedbackSubmission {
  description: string;
  environment: FeedbackEnvironment;
  logs?: string | null;
  screenshots: Blob[];
  /** One per report: a retry with the same key gets the same issue back. */
  clientKey: string;
}

export interface FeedbackReceipt {
  /** The report's number, for the person to quote. */
  number: number;
  /** Where the report can be seen; empty when the reporter can't (not in the team). */
  url: string;
}

export class FeedbackError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

function extensionFor(type: string): string {
  if (type === "image/jpeg") return "jpg";
  if (type === "image/webp") return "webp";
  return "png";
}

function buildForm(input: FeedbackSubmission): FormData {
  const form = new FormData();
  form.set("description", redactSecrets(input.description.trim()).slice(0, FEEDBACK_MAX_DESCRIPTION));
  form.set("environment", JSON.stringify(input.environment));
  if (input.logs?.trim()) form.set("logs", redactSecrets(input.logs).slice(-20000));
  form.set("clientKey", input.clientKey);
  input.screenshots.slice(0, FEEDBACK_MAX_SCREENSHOTS).forEach((blob, index) => {
    form.append("screenshots", blob, `screenshot-${index + 1}.${extensionFor(blob.type)}`);
  });
  return form;
}

/** Files the report; a 401 (an old Cloud sign-in) is retried without the account. */
export async function submitFeedback(
  input: FeedbackSubmission,
  deps: { fetchImpl?: typeof fetch; baseUrl?: string; token?: string | null } = {},
): Promise<FeedbackReceipt> {
  const config = deps.baseUrl === undefined ? loadCloudConfig() : null;
  const baseUrl = (deps.baseUrl ?? config?.baseUrl ?? DEFAULT_CLOUD_URL).replace(/\/+$/, "");
  const token = deps.token === undefined ? (config?.token ?? null) : deps.token;
  const doFetch = deps.fetchImpl ?? fetch;
  const send = (withToken: boolean) =>
    doFetch(`${baseUrl}/api/feedback`, {
      method: "POST",
      body: buildForm(input),
      headers: withToken && token ? { authorization: `Bearer ${token}` } : undefined,
    });

  let response: Response;
  try {
    response = await send(true);
    if (response.status === 401 && token) response = await send(false);
  } catch {
    throw new FeedbackError("network", 0);
  }
  const body = (await response.json().catch(() => null)) as
    | { number?: unknown; url?: unknown; error?: unknown; message?: unknown }
    | null;
  if (!response.ok) {
    const code =
      typeof body?.error === "string" ? body.error : typeof body?.message === "string" ? body.message : `http_${response.status}`;
    throw new FeedbackError(code, response.status);
  }
  if (typeof body?.number !== "number") {
    throw new FeedbackError("bad_response", response.status);
  }
  return { number: body.number, url: typeof body.url === "string" ? body.url : "" };
}

/** What to tell the person when sending failed. */
export function feedbackErrorMessage(error: unknown, isZh: boolean): string {
  const code = error instanceof FeedbackError ? error.code : "unknown";
  const status = error instanceof FeedbackError ? error.status : 0;
  if (code === "network") return isZh ? "网络不通，没发出去。检查网络后重试。" : "Couldn't reach Offdesk Cloud. Check the network and retry.";
  if (code === "feedback_in_progress" || status === 409) return isZh ? "上一次提交还在处理，稍等几秒再点重试。" : "Still filing your last try. Retry in a few seconds.";
  if (code === "rate_limited" || status === 429) return isZh ? "提交太频繁了，过几分钟再试。" : "Too many reports just now. Try again in a few minutes.";
  if (code === "screenshot_too_large" || status === 413) return isZh ? "截图太大了（每张最多 6 MB），换一张再试。" : "A screenshot is too large (6 MB max).";
  if (code === "unsupported_screenshot_type" || status === 415) return isZh ? "截图只支持 PNG、JPEG、WebP。" : "Screenshots must be PNG, JPEG or WebP.";
  if (code === "feedback_unavailable" || status === 503 || status === 404) return isZh ? "反馈服务暂时不可用，稍后重试。" : "Feedback is unavailable right now. Try again later.";
  return isZh ? `提交失败（${code}），可以重试。` : `Couldn't send (${code}). You can retry.`;
}
