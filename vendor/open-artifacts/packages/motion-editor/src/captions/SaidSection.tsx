import { useId, useState, type ReactElement } from 'react';
import { Button, isComposingKey, toast } from '@openartifactsai/ui';
import { AudioLines } from 'lucide-react';
import { cleanSaidText, saidLinesFit, spliceClipCaptions, splitSaidText, timeSaidLines, visibleCaptionIndices } from '@openartifactsai/motion-core';
import { pause } from '../engine/actions.ts';
import { FoldSection } from '../panels/FoldSection.tsx';
import { sceneClip, useFilmDocuments } from '../clips/scene-clip.ts';
import { useKeepOnLeave } from '../clips/keep-on-leave.ts';
import { changeCaptions, useSceneCaptions } from './scene-captions.ts';
import { captionClipFromSound, sceneClipUpload, useTranscribing } from './transcribe.ts';
import { useWaitingCaptions } from './waiting.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { useTimedTranscript } from '../media/sources.ts';
import * as words from './words.ts';

/** The text a video scene's captions say, one per line. */
export const linesText = (lines: readonly { text: string }[]): string => lines.map((line) => line.text).join('\n');

/**
 * A video scene's words as one text, in a section of its own: kept (spread over the clip as its captions) on Enter or
 * when the focus leaves, the page goes or the section goes; Escape goes back to what is kept.
 */
export function SaidSection({ sceneId, off }: { sceneId: string; off: boolean }): ReactElement | null {
  const documents = useFilmDocuments();
  const scene = useSceneCaptions(sceneId);
  const fieldId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const timed = useTimedTranscript();
  const transcribing = useTranscribing((s) => s.key);
  // Its captions came back while the agent worked: kept, and put in once it is done.
  const waiting = useWaitingCaptions((s) => s.keys.includes(sceneId));
  // While the agent works its captions could not be kept: the transcript waits until it is done.
  const busy = useWorking((s) => s.activity === 'working');
  const kept = scene === null ? '' : linesText(visibleCaptionIndices(scene.lines, scene.clock.span).map((index) => scene.lines[index]!));
  const keep = (): void => {
    if (draft === null || scene === null) return;
    const text = cleanSaidText(draft);
    if (text === cleanSaidText(kept)) {
      setDraft(null);
      return;
    }
    if (!saidLinesFit(text)) {
      toast.add({ title: words.TOO_LONG });
      return;
    }
    const span = scene.clock.span;
    const result = changeCaptions(
      sceneId,
      (lines) => spliceClipCaptions(lines, span, text === '' ? [] : timeSaidLines(splitSaidText(text), span.from, span.to)),
      text === '' ? words.CAPTIONS_REMOVED : words.CAPTIONS_SAVED,
    );
    if (result === 'done') setDraft(null);
  };
  useKeepOnLeave(() => {
    if (!off) keep();
  });
  if (scene === null || scene.take === true || sceneClip(sceneId, documents) === null) return null;
  return (
    <FoldSection fold="said" title={words.WHATS_SAID}>
      <div className="px-3 pb-1" data-said="">
        <label htmlFor={fieldId} className="sr-only">
          {words.WHATS_SAID}
        </label>
        <textarea
          id={fieldId}
          placeholder={words.WHATS_SAID_HINT}
          dir="auto"
          rows={2}
          value={draft ?? kept}
          readOnly={off}
          aria-disabled={off || undefined}
          title={off ? words.WORDS_OFF : undefined}
          className="field-sizing-content max-h-32 min-h-12 w-full min-w-0 resize-none rounded-md border border-chrome-line bg-transparent px-2 py-1.5 text-xs text-chrome-fg outline-none placeholder:text-chrome-muted focus-visible:ring-2 focus-visible:ring-chrome-focus aria-disabled:opacity-40 aria-disabled:focus-visible:opacity-100"
          onFocus={() => pause()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={keep}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              keep();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
              document.querySelector<HTMLElement>('[data-video-tweaks] [data-fold="said"] [data-ui-section-head] > button')?.focus();
            }
          }}
        />
        {timed && sceneClipUpload(sceneId) !== null ? (
          <Button
            variant="ghost"
            size="sm"
            data-said-transcribe=""
            disabled={off || busy || waiting || transcribing !== null}
            title={off ? words.WORDS_OFF : waiting ? words.captionsWaiting(agentName()) : busy ? words.BUSY : undefined}
            aria-busy={transcribing === sceneId || waiting || undefined}
            data-captions-waiting={waiting || undefined}
            onClick={() => {
              pause();
              setDraft(null);
              void captionClipFromSound(sceneId, scene.clock.span);
            }}
          >
            <AudioLines className="size-3.5" aria-hidden />
            {transcribing === sceneId ? words.CAPTIONING : waiting ? words.WAITING_FOR_AGENT : words.CAPTION_FROM_SOUND}
          </Button>
        ) : null}
      </div>
    </FoldSection>
  );
}
