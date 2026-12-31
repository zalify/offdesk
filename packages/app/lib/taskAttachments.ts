// Files picked, pasted or dropped onto a new task or a task comment (OFF-215): images,
// videos and any other file. Offdesk Cloud stores each as it is, up to 25 MB, and takes at
// most 10 with one comment (src/attachments.ts there). Checked here first so the person
// is told which file was left out and why, before anything uploads.

import { formatAttachmentSize } from "./formatAttachmentSize";
import type { DataTransferLike } from "./todoImagePaste";

export const MAX_TASK_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_NEW_TASK_FILES = 10;
export const MAX_COMMENT_FILES = 10;

type FileLike = { name?: string; type?: string; size: number };

const AI_IMAGE = /\.(png|jpe?g|webp|gif|bmp)$/i;

/** A picture the local PM AI can read (the rest are only attached). */
export function isTaskImageFile(file: { name?: string; type?: string }): boolean {
  return (file.type ?? "").toLowerCase().startsWith("image/") || AI_IMAGE.test(file.name ?? "");
}

/** Why a file can't be attached, in the person's language, or null. */
export function taskFileProblem(file: FileLike, isZh: boolean): string | null {
  const name = file.name?.trim() || (isZh ? "这个文件" : "This file");
  if (file.size <= 0) {
    return isZh
      ? `「${name}」是空文件或文件夹，不能上传`
      : `"${name}" is empty or a folder and can't be uploaded`;
  }
  if (file.size > MAX_TASK_FILE_BYTES) {
    const limit = Math.round(MAX_TASK_FILE_BYTES / (1024 * 1024));
    return isZh
      ? `「${name}」有 ${formatAttachmentSize(file.size)}，超过单个文件 ${limit} MB 的上限`
      : `"${name}" is ${formatAttachmentSize(file.size)}, over the ${limit} MB limit per file`;
  }
  return null;
}

/**
 * Which of the new files can join `existingCount` already-staged ones (optionally capped at
 * `max` when finite; unlimited by default), and one sentence about those that can't.
 */
export function selectTaskFiles<T extends FileLike>(
  existingCount: number,
  files: readonly T[],
  max: number | undefined,
  isZh: boolean,
): { accepted: T[]; problem: string | null } {
  const cap = typeof max === "number" && Number.isFinite(max) ? max : Number.POSITIVE_INFINITY;
  const accepted: T[] = [];
  const problems: string[] = [];
  let overflow = 0;
  for (const file of files) {
    const problem = taskFileProblem(file, isZh);
    if (problem) {
      problems.push(problem);
    } else if (existingCount + accepted.length >= cap) {
      overflow += 1;
    } else {
      accepted.push(file);
    }
  }
  if (overflow > 0 && Number.isFinite(cap)) {
    problems.push(
      isZh
        ? `一次最多 ${cap} 个附件，有 ${overflow} 个没有加入`
        : `Up to ${cap} attachments at a time; ${overflow} left out`,
    );
  }
  return { accepted, problem: problems.length > 0 ? problems.join(isZh ? "；" : "; ") : null };
}

/** Every file in a paste or a drop, whatever its type (`items` first, as browsers fill both). */
export function extractTransferFiles(data: DataTransferLike | null | undefined): File[] {
  if (!data) return [];
  const out: File[] = [];
  if (data.items && data.items.length > 0) {
    for (let i = 0; i < data.items.length; i++) {
      const item = data.items[i];
      if (item && item.kind === "file") {
        const file = item.getAsFile();
        if (file) out.push(file);
      }
    }
  }
  if (out.length === 0 && data.files && data.files.length > 0) {
    for (let i = 0; i < data.files.length; i++) {
      const file = data.files[i];
      if (file) out.push(file);
    }
  }
  return out;
}

/** The server's reason an upload failed, in the person's language where it's a known one. */
export function taskUploadErrorMessage(
  fileName: string,
  error: unknown,
  isZh: boolean,
): string {
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status?: unknown }).status)
      : 0;
  const reason = error instanceof Error ? error.message : String(error ?? "");
  if (status === 413) {
    return isZh
      ? `「${fileName}」超过单个文件 25 MB 的上限，没有上传`
      : `"${fileName}" is over the 25 MB limit and wasn't uploaded`;
  }
  return isZh
    ? `「${fileName}」上传失败${reason ? `：${reason}` : ""}`
    : `"${fileName}" failed to upload${reason ? `: ${reason}` : ""}`;
}
