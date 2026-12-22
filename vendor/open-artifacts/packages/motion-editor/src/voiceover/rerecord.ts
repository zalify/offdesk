/**
 * "Record this line": one changed voiceover line recorded again, in the voice that said it. The line's clip says how
 * it was made (its provenance): a clip the person's speech source made (`maker: 'source'`) is recorded again by the
 * page, with the same voice, manner and language, and put in the line's place (its words and seconds in the narration,
 * the new clip in its asset); a clip the agent's app made with a tool of its own, or one nobody knows about, goes to
 * the agent as a change of that line alone, so the narration keeps one provider and the same voice throughout.
 */

import { create } from 'zustand';
import { decodeFilm, voiceoverRequest, assetDocumentPath } from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import type { VoiceoverLine } from '@openartifactsai/motion-audio';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { pushUndo } from '../engine/undo.ts';
import { filmSource, writeFilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { sendAgentRequest } from '../agent/send.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { assetUpload, clipRemake, mediaLookup } from '../media/sources.ts';
import { lineKeys, voiceChanges, voiceWords } from './lines.ts';
import { narrationLineWrite } from './narration-code.ts';
import { filmTimeOf } from './record.ts';
import { useVoiceover } from './store.ts';
import * as words from './words.ts';

/** The line (by key) being recorded now. */
export const useRerecording = create<{ key: string | null }>()(() => ({ key: null }));

/** The documents a recorded line changes, as they are now, to put back on undo. */
function snapshot(paths: readonly string[]): Map<string, DocumentValue | null> {
  const documents = filmSource.documents();
  return new Map(paths.map((path) => [path, documents.get(path) ?? null]));
}

/** Sends the change of this one line to the agent, as "Record changes" does for all of them. */
async function askAgent(lines: readonly VoiceoverLine[], key: string, typed: string): Promise<void> {
  const changes = voiceChanges(lines, { [key]: typed }, filmTimeOf(useFilm.getState().clock));
  if (changes.length === 0) return;
  const { sent: _sent, ...request } = voiceoverRequest(changes.map((entry) => entry.change));
  useVoiceover.getState().sent([key]);
  const outcome = await sendAgentRequest(request);
  if (outcome !== 'sent') useVoiceover.getState().settled();
}

/**
 * Records the line with this key again with its typed words. Its clip made by a speech source: recorded by the page
 * (the source's voice, manner and language kept), when the narration is code the page can write; otherwise the agent.
 */
export async function rerecordLine(key: string, number: number): Promise<void> {
  const state = useVoiceover.getState();
  const lines = state.lines;
  const typed = state.typed[key];
  const index = lines === null ? -1 : lineKeys(lines).indexOf(key);
  const line = index < 0 || lines === null ? undefined : lines[index];
  if (!line || typed === undefined || useRerecording.getState().key !== null || state.asked) return;
  const working = useWorking.getState();
  if (working.activity === 'working' || working.readOnlyReason !== null) return;
  const text = voiceWords(typed);
  if (!text || text === voiceWords(line.text)) return askAgent(lines!, key, typed);
  const documents = filmSource.documents();
  const upload = assetUpload(documents, line.audio);
  const { provenance, route } = await clipRemake(upload);
  const media = maybeSession()?.media;
  // The page writes the line only in code it reads plainly; otherwise the agent records it, as it does any other.
  const writable = narrationLineWrite(decodeFilm(documents), line.audio, text, 1) !== null;
  if (route !== 'source' || !media || provenance === null || !writable) return askAgent(lines!, key, typed);
  useRerecording.setState({ key });
  announce(words.recordingLine(number));
  try {
    const asked = provenance.request;
    const made = await media.speech({
      lines: [{ text }],
      ...(asked.voice ? { voice: asked.voice } : {}),
      ...(asked.instructions ? { instructions: asked.instructions } : {}),
      ...(asked.language ? { language: asked.language } : {}),
    });
    const clip = made.clips[0];
    if (!clip) throw new Error(made.failed?.[0]?.message ?? words.lineNotRecorded(number));
    // Written over the film as it is now: the agent or another person may have changed it meanwhile.
    const now = filmSource.documents();
    const write = narrationLineWrite(decodeFilm(now), line.audio, text, clip.dur);
    const assetPath = assetDocumentPath(line.audio);
    if (write === null) throw new Error(words.lineNotRecorded(number));
    const before = snapshot([assetPath, write.path]);
    const asset: DocumentValue = { ...now.get(assetPath), ref: clip.ref, mime: clip.mime, dur: clip.dur };
    const after = new Map<string, DocumentValue | null>([
      [assetPath, asset],
      [write.path, { ...now.get(write.path), ...write.data }],
    ]);
    if (!writeFilmDocuments(after)) throw new Error(words.lineNotRecorded(number));
    useVoiceover.getState().type(key, undefined);
    mediaLookup().forget();
    pushUndo({
      label: words.MOVE_UNDO_LABEL,
      undid: words.RECORDING_UNDONE,
      redid: words.RECORDING_REDONE,
      undo: () => writeFilmDocuments(before),
      redo: () => writeFilmDocuments(after),
    });
    announce(words.lineRecorded(number));
  } catch (error) {
    if ((error as { code?: string })?.code !== 'cancelled') toast.add({ title: words.lineNotRecorded(number), description: error instanceof Error ? error.message : String(error) });
  } finally {
    useRerecording.setState({ key: null });
  }
}

