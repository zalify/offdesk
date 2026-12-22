/** Data shared by page capabilities and the frame host. */
import type { CommentAnnotation } from '@openartifactsai/protocol';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type JsonObject = { [key: string]: Json };

/**
 * A viewer's level, lowest first: `view` reads, `interact` writes what a page's rules let it, `admin` edits the
 * artifact, `owner` owns it. The core checks every call against it (access.ts holds the rules).
 */
export type FrameLevel = 'view' | 'interact' | 'admin' | 'owner';

export interface FileEntry {
  sha256: string;
  size: number;
  contentType: string;
}

export interface PublishResult {
  version: string;
  changed: { path: string; sha256: string | null }[];
  shas: Record<string, string>;
  unchanged?: true;
}

export interface BlobInfo {
  id: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
}

export interface BlobList {
  assets: BlobInfo[];
  usage: { files: number; bytes: number; maxFiles: number; maxBytes: number };
}

export interface Author {
  kind: 'user' | 'agent';
  name: string;
}

/** One person's emoji on a message. */
export interface MessageReaction {
  emoji: string;
  author: Author;
  at: string;
}

export interface CommentMessage {
  id: string;
  author: Author;
  text: string;
  at: string;
  editedAt?: string;
  /** Save key of a Page comment posted and sent in a single call, for a lost response. */
  submission?: string;
  /** Who the message asks, as the page named them (`agent` asks the agent). */
  to?: string[];
  reactions?: MessageReaction[];
  /** The agent's reply to a message that was sent to it without asking it (no `@agent`): it joined without being asked. */
  joined?: boolean;
  /** A person's message that assigned the thread to this person; `null`: it left the thread unassigned. */
  assignee?: string | null;
  /** What the person drew with it; its picture is under `_comments/<id>/` (`annotation.picture` names the files). */
  annotation?: CommentAnnotation;
}

export interface ThreadAgentState {
  status: 'pending' | 'delivered' | 'replied';
  sentAt?: string;
  deliveredAt?: string;
  repliedAt?: string;
  via?: string;
  /** When a reply that did not ask the agent was sent to it after it had answered; its next reply has `joined`. */
  unaskedAt?: string;
}

export interface Thread {
  id: string;
  /** The thread's stable number (`#12`): from the file's `next` counter, never reused. */
  n?: number;
  anchor: string;
  label: string;
  detail?: string;
  location: Record<string, unknown>;
  status: 'open' | 'resolved';
  agent?: ThreadAgentState;
  /** Latest Page send. Kept separate from the agent state until the host confirms the handoff. */
  delivery?: { operation: string; sender: string; commentId: string; state: 'unknown' | 'failed' | 'inbox' | 'delivered' };
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  /** Who resolved it, while it is resolved. */
  resolvedBy?: Author;
  messages: CommentMessage[];
}
