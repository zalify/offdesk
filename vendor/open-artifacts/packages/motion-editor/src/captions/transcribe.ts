/**
 * Captions from a transcript, made by the page with the person's transcription source: what a recorded take says
 * becomes its words (as `modules/take-words.json` would give them), and what a video scene's clip says becomes its
 * captions, each on the seconds the source heard it. Offered only where the source gives those seconds
 * (`transcriptTimed`): a source that gives the text alone cannot place a caption, and the agent does it instead. A
 * transcript that comes back while the film cannot take a change (the agent started working meanwhile) is kept and
 * goes in once it can (`waiting.ts`): it was paid for.
 */

import { create } from 'zustand';
import { applyTakeWords, spliceClipCaptions, type LaidItem } from '@openartifactsai/motion-core';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { maybeSession } from '../host/session.ts';
import { agentName } from '../stores/working.ts';
import { useComments } from '../comments/comments.ts';
import { filmSource } from '../host/live-film.ts';
import { assetUpload } from '../media/sources.ts';
import { changeLaid, laidBlock } from '../laid/state.ts';
import { sceneClip } from '../clips/scene-clip.ts';
import { changeCaptions } from './scene-captions.ts';
import * as words from './words.ts';
import { clipCaptionBlock, linesWithin, transcriptLines, type FileLine } from './transcript-lines.ts';
import { flushWaitingOn, writeWhenFree } from './waiting.ts';

// A take's captions also wait out comment mode: try again when it ends.
flushWaitingOn((flush) => useComments.subscribe(flush));

/** Says that the captions wait for the agent, when they were kept. */
function said(outcome: 'written' | 'kept'): void {
  if (outcome === 'kept') toast.add({ title: words.captionsWaiting(agentName()) });
}

/** What is being captioned now: a take's id or a scene's, while its transcript is made. */
export const useTranscribing = create<{ key: string | null }>()(() => ({ key: null }));

/** Makes the transcript of an upload; null (and said) when it failed. */
async function transcribe(key: string, upload: string): Promise<FileLine[] | null> {
  const media = maybeSession()?.media;
  if (!media || useTranscribing.getState().key !== null) return null;
  useTranscribing.setState({ key });
  announce(words.CAPTIONING);
  try {
    const lines = transcriptLines(await media.transcript({ audio: upload, granularity: 'segment' }));
    if (lines.length === 0) toast.add({ title: words.NOTHING_HEARD });
    return lines.length ? lines : null;
  } catch (error) {
    if ((error as { code?: string })?.code !== 'cancelled') toast.add({ title: words.CAPTIONS_NOT_MADE, description: error instanceof Error ? error.message : String(error) });
    return null;
  } finally {
    useTranscribing.setState({ key: null });
  }
}

/** Captions a recorded take from what it says: its words replaced, in one undo step. */
export async function captionTakeFromSound(item: LaidItem): Promise<void> {
  const upload = assetUpload(filmSource.documents(), item.asset);
  if (!item.asset || upload === null) return;
  const block = laidBlock();
  if (block !== null) return void toast.add({ title: block });
  const lines = await transcribe(item.id, upload);
  if (lines === null) return;
  const asset = item.asset;
  said(writeWhenFree(item.id, laidBlock, () => void changeLaid(words.RECORDED_VOICE_CAPTIONS, (record) => applyTakeWords(record, { takes: { [asset]: lines } }), words.CAPTIONS_ADDED)));
}

/** The upload a video scene's clip plays, or null (not uploaded, or not a clip the page reads). */
export function sceneClipUpload(sceneId: string): string | null {
  const documents = filmSource.documents();
  const clip = sceneClip(sceneId, documents);
  return clip === null ? null : assetUpload(documents, clip.form.asset);
}

/** Captions a video scene from what its clip says within the stretch it plays (`span`, the clip's seconds). */
export async function captionClipFromSound(sceneId: string, span: { from: number; to: number }): Promise<void> {
  const upload = sceneClipUpload(sceneId);
  if (upload === null) return;
  const block = clipCaptionBlock();
  if (block !== null) return void toast.add({ title: block });
  const lines = await transcribe(sceneId, upload);
  if (lines === null) return;
  const inside = linesWithin(lines, span.from, span.to);
  if (inside.length === 0) return void toast.add({ title: words.NOTHING_HEARD });
  said(
    writeWhenFree(sceneId, clipCaptionBlock, () =>
      void changeCaptions(sceneId, (now, scene) => spliceClipCaptions(now, scene.clock.span, linesWithin(lines, scene.clock.span.from, scene.clock.span.to)), words.CAPTIONS_ADDED),
    ),
  );
}
