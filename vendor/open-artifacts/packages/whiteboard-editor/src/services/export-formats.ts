/**
 * The formats the Export tab lists for a board: the PNG and the board file
 * always (disabled while the board is empty), and while the board has a
 * flowing arrow the animated GIF and the MP4 video (disabled, with the
 * reason, in a browser that cannot encode video). Also what the board says
 * while it makes one and once it is saved.
 */

/** One row of the Export tab, as the Shell reads it. */
import { uiFormat, uiText } from '../i18n/locale.ts';
export interface BoardExportFormat {
  format: string;
  label: string;
  disabled?: boolean;
  why?: 'other';
  /** Why it is disabled, in plain words (at most 160 characters). */
  disabledReason?: string;
}

/** Whether this browser encodes video: not known until it has been asked. */
export type VideoSupport = 'unknown' | 'yes' | 'no';

/** Why the MP4 row is disabled in a browser without a video encoder. */
export const NO_VIDEO_ENCODER_REASON = uiText('This browser cannot make videos. Try a recent Chrome, Edge or Safari, or export an animated GIF.');

/** The row names of the Export tab, by format. */
const FORMAT_LABELS = { png: uiText('PNG image'), gif: uiText('Animated GIF'), mp4: 'MP4 video', json: uiText('Board file') } as const;

/** The notice the board shows while it makes a format's file: `Exporting PNG image…`. */
export function exportingTitle(format: string): string {
  const label: string | undefined = (FORMAT_LABELS as Record<string, string>)[format];
  return uiFormat`Exporting ${label ?? format}\u2026`;
}

/**
 * What the board says once a file is saved: the host's save shows no download in the browser, so the board names
 * the file and the folder it went to; a browser download says nothing (the browser shows it).
 */
export function savedNotice(name: string, saved: { to: 'host'; savedTo?: string } | { to: 'browser' }): { title: string; description?: string } | undefined {
  if (saved.to === 'browser') return undefined;
  return saved.savedTo === undefined ? { title: uiFormat`Exported ${name}` } : { title: uiFormat`Exported ${name}`, description: saved.savedTo };
}

/** The most items (stickers aside) one page sends as a board file. */
export const MAX_SENT_ITEMS = 800;

/** Said when a page holds more items than a board file carries. */
export const TOO_MANY_TO_SEND = uiFormat`This page has too many items to send. You can send up to ${MAX_SENT_ITEMS.toLocaleString('en-US')}. Ask the agent to move work into a new page first.`;

/** Whether a page with these elements fits in a board file. */
export function pageFitsInBoardFile(elements: readonly { type: string }[]): boolean {
  return elements.filter((element) => element.type !== 'sticker').length <= MAX_SENT_ITEMS;
}

/** What the Export tab lists for a board in this state. */
export function boardExportFormats(state: { empty: boolean; flows: boolean; video: VideoSupport }): BoardExportFormat[] {
  const disabled = state.empty ? { disabled: true, why: 'other' as const } : {};
  return [
    { format: 'png', label: FORMAT_LABELS.png, ...disabled },
    ...(state.flows
      ? [
          { format: 'gif', label: FORMAT_LABELS.gif },
          { format: 'mp4', label: FORMAT_LABELS.mp4, ...(state.video === 'no' ? { disabled: true, disabledReason: NO_VIDEO_ENCODER_REASON } : {}) },
        ]
      : []),
    { format: 'json', label: FORMAT_LABELS.json, ...disabled },
  ];
}
