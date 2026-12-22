import { useEffect, useRef, useState, type ReactElement } from 'react';
import { isComposingKey } from '@openartifactsai/ui';
import {
  PHOTO_DESC_MAX,
  SAID_TEXT_MAX,
  SCENES_MODULE,
  cleanPhotoDesc,
  cleanSaidText,
  recordingSaidText,
  recordingSceneDesc,
  recordingSceneSeconds,
  sceneModuleName,
  withRecordingSaid,
} from '@openartifactsai/motion-core';
import { filmSource } from '../host/live-film.ts';
import { moduleDocuments, writeStep } from '../clips/edits.ts';
import { moduleText, useFilmDocuments } from '../clips/scene-clip.ts';
import { heldSceneDesc, keepSceneDesc, useHeldDescs } from '../clips/scene-desc.ts';
import * as captionWords from '../captions/words.ts';
import * as clipWords from '../clips/words.ts';
import { heardInTake } from './heard-takes.ts';

/** Keeps what is said in a recorded scene as its captions (timed to the speech heard in it), one undo step; `false` when nothing was written. */
async function keepSaid(sceneId: string, said: string): Promise<boolean> {
  const speech = await heardInTake(sceneId);
  const documents = filmSource.documents();
  const module = moduleText(documents, sceneModuleName(sceneId));
  const next = module === null ? null : withRecordingSaid(module, said, recordingSceneSeconds(moduleText(documents, SCENES_MODULE), sceneId), speech);
  if (next === null || next === module) return false;
  return writeStep(moduleDocuments(new Map([[sceneModuleName(sceneId), next]]), documents), captionWords.EDIT_CAPTIONS, captionWords.CAPTIONS_STALE);
}


interface WordsFieldProps {
  label: string;
  hint: string;
  stored: string;
  most: number;
  clean: (text: string) => string;
  keep: (text: string) => void;
  data: string;
}

/** A text kept when it is left (or the dialog closes), put back on Escape. */
function WordsField({ label, hint, stored, most, clean, keep, data }: WordsFieldProps): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ draft, stored, keep, clean });
  latest.current = { draft, stored, keep, clean };
  const flush = (): void => {
    const now = latest.current;
    if (now.draft !== null && now.clean(now.draft) !== now.clean(now.stored)) now.keep(now.draft);
    setDraft(null);
  };
  useEffect(() => {
    const away = (): void => flush();
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      flush();
    };
  }, []);
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-fg-muted">{label}</span>
      <textarea
        rows={2}
        dir="auto"
        data-recording-words={data}
        className="max-h-32 min-h-[52px] resize-none rounded-md border border-line bg-surface px-2 py-1 text-[13px] outline-none [field-sizing:content] focus-visible:border-accent"
        value={draft ?? stored}
        maxLength={Math.max(most, stored.length)}
        placeholder={hint}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (isComposingKey(event.nativeEvent)) return;
          if (event.key === 'Escape' && draft !== null && draft !== stored) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
          }
        }}
        onBlur={flush}
      />
    </label>
  );
}

/** Under a recording just added: what is said in it (its captions) and what it shows. */
export function RecordingWords({ sceneId }: { sceneId: string }): ReactElement | null {
  const documents = useFilmDocuments();
  const module = moduleText(documents, sceneModuleName(sceneId));
  const scenes = moduleText(documents, SCENES_MODULE);
  const said = module === null ? null : recordingSaidText(module);
  useHeldDescs((state) => state.revision);
  const stored = scenes === null ? null : recordingSceneDesc(scenes, sceneId);
  const desc = stored === null ? null : (heldSceneDesc(sceneId) ?? stored);
  if (said === null && desc === null) return null;
  return (
    <div className="mt-1 flex flex-col gap-3" data-record-words="">
      {said !== null ? (
        <WordsField label={captionWords.WHATS_SAID} hint={captionWords.WHATS_SAID_HINT} stored={said} most={SAID_TEXT_MAX} clean={cleanSaidText} keep={(text) => void keepSaid(sceneId, text)} data="said" />
      ) : null}
      {desc !== null ? (
        <WordsField label={clipWords.DESCRIPTION} hint={clipWords.DESCRIPTION_PLACEHOLDER} stored={desc} most={PHOTO_DESC_MAX} clean={cleanPhotoDesc} keep={(text) => keepSceneDesc(sceneId, text)} data="desc" />
      ) : null}
    </div>
  );
}
