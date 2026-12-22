import { packZip } from '@openartifactsai/wasm-export';
import { exportFilename } from './filename.ts';
import type { ExportedFile } from './types.ts';

/** One language's captions: its SubRip text, and its tag where the words say which language they are in. */
export interface CaptionsTrack {
  lang?: string;
  subrip: string;
}

/** The .srt names in the zip: the title alone for one track, else the title and each track's language. */
export function captionsTrackNames(title: string, tracks: readonly CaptionsTrack[]): string[] {
  return tracks.map((track) => (tracks.length === 1 || track.lang === undefined ? exportFilename(title, 'srt') : exportFilename(`${title}.${track.lang}`, 'srt')));
}

/**
 * The film's captions to save: a .srt for each language, in `<title> subtitles.zip` (a .srt on its own opens as a
 * page of text in some browsers instead of being saved).
 */
export async function captionsFile(title: string, tracks: readonly CaptionsTrack[], date?: Date): Promise<ExportedFile> {
  const names = captionsTrackNames(title, tracks);
  const bytes = await packZip(
    tracks.map((track, index) => ({ name: names[index]!, data: new TextEncoder().encode(track.subrip) })),
    date === undefined ? {} : { date },
  );
  return { blob: new Blob([bytes.slice()], { type: 'application/zip' }), filename: exportFilename(`${title} subtitles`, 'zip'), mime: 'application/zip' };
}
