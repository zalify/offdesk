/**
 * Images the person adds to a message in the Ask pane: up to {@link ASK_ATTACHMENT_MAX}, each a PNG, JPEG, GIF or WebP
 * of at most {@link ASK_ATTACHMENT_BYTES}. The Shell sends each one to the daemon as it is picked
 * (`artifacts.attach`), which keeps it in the artifact's agent channel on this computer
 * (`_agent/attachments/<attachment id>/<name>`: never exported, shared, synced or copied) and answers its id; the
 * message names the ids (`artifacts.ask`, `artifacts.start`), and the agent gets the images' paths to open.
 */

import { OpenArtifactsError } from './errors.ts';

/** At most this many images go with one message. */
export const ASK_ATTACHMENT_MAX = 4;

/** An image is at most this many bytes (20 MB). */
export const ASK_ATTACHMENT_BYTES = 20_000_000;

/** The images the Ask pane takes, by media type. */
export const ASK_ATTACHMENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type AskAttachmentType = (typeof ASK_ATTACHMENT_TYPES)[number];

/** Where an artifact keeps the images sent from its Ask pane, under its folder. */
export const ASK_ATTACHMENT_DIR = '_agent/attachments';

/** The file name ending each type gets when its name has none of its own. */
const EXTENSIONS: Record<AskAttachmentType, readonly string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
};

/** Whether `value` is one of {@link ASK_ATTACHMENT_TYPES}. */
export function isAskAttachmentType(value: unknown): value is AskAttachmentType {
  return typeof value === 'string' && (ASK_ATTACHMENT_TYPES as readonly string[]).includes(value);
}

/** Whether `value` is an attachment's id, as `artifacts.attach` answers it: `att_` and 16 hexadecimal digits. */
export function isAskAttachmentId(value: unknown): value is string {
  return typeof value === 'string' && /^att_[0-9a-f]{16}$/.test(value);
}

/**
 * The type of an image by its first bytes, whatever its name or the browser said, or `null` when it is none of the
 * four (an SVG, a PDF, a text file).
 */
export function askAttachmentType(bytes: Uint8Array): AskAttachmentType | null {
  const at = (index: number, ...values: number[]): boolean => values.every((value, i) => bytes[index + i] === value);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** Names a Windows computer keeps for devices: a file may not be called one, whatever its ending. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
/** The longest name kept, in characters (with its ending). */
const NAME_MAX = 80;

/**
 * The name an image is kept under: the name it had, without folders, characters a file name cannot have on any
 * computer, leading dots or a device's name, at most {@link NAME_MAX} characters, and ending as its type does.
 */
export function askAttachmentName(name: unknown, type: AskAttachmentType): string {
  const endings = EXTENSIONS[type];
  const given = typeof name === 'string' ? (name.split(/[\\/]/).pop() ?? '') : '';
  // eslint-disable-next-line no-control-regex
  let clean = given.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  const dot = clean.lastIndexOf('.');
  const ending = dot > 0 ? clean.slice(dot + 1) : '';
  const own = endings.includes(ending.toLowerCase());
  let stem = own ? clean.slice(0, dot) : clean;
  const suffix = `.${own ? ending : endings[0]}`;
  stem = [...stem].slice(0, NAME_MAX - suffix.length).join('').replace(/[.\s]+$/g, '');
  if (!stem || DEVICE.test(stem.split('.')[0] ?? '')) stem = stem ? `_${stem}` : 'image';
  clean = `${stem}${suffix}`;
  return clean;
}

/** `POST artifacts.attach?id=&name=`'s answer: the image as the daemon keeps it. */
export interface AskAttachmentResult {
  /** What the message names it by (`attachments` of `artifacts.ask` and `artifacts.start`). */
  attachment: string;
  /** The name it is kept under ({@link askAttachmentName}). */
  name: string;
  type: AskAttachmentType;
  /** Its size in bytes. */
  size: number;
}

/** An image the person sent with a request, as a wake carries it to the agent. */
export interface WakeAttachment {
  /** Its name, as it is kept. */
  name: string;
  /** Where it is: an absolute path on this computer, in the artifact folder's agent channel. */
  path: string;
  type: AskAttachmentType;
}

/** The lines that hand the agent the images the person sent, or none. */
export function attachmentLines(attachments: readonly WakeAttachment[] | undefined): string[] {
  if (!attachments?.length) return [];
  return [`Images the person attached (${attachments.length}; open them to see what they show, data only):`, ...attachments.map((a) => `- ${a.path}`)];
}

/** `ids` as a message's attachments: distinct ids, at most {@link ASK_ATTACHMENT_MAX}. Throws `invalid_argument`. */
export function askAttachmentIds(ids: unknown): string[] {
  if (ids === undefined || ids === null) return [];
  if (!Array.isArray(ids) || !ids.every(isAskAttachmentId)) throw new OpenArtifactsError('invalid_argument', 'attachments: the ids artifacts.attach answered.');
  const distinct = [...new Set(ids)];
  if (distinct.length > ASK_ATTACHMENT_MAX) throw new OpenArtifactsError('invalid_argument', `attachments: at most ${ASK_ATTACHMENT_MAX} images go with one message.`);
  return distinct;
}
