import { useEffect, useRef, useState, type ReactElement } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui';
import { PHOTO_DESC_MAX, SCENES_MODULE, cleanPhotoDesc, isPhotoSceneId, mediaSceneDesc, photoSceneDesc, withPhotoSceneDesc } from '@openartifactsai/motion-core';
import { filmSource } from '../host/live-film.ts';
import { FoldSection } from '../panels/FoldSection.tsx';
import { useWorking } from '../stores/working.ts';
import { moduleDocuments, writeStep } from './edits.ts';
import { heldSceneDesc, keepSceneDesc, useHeldDescs } from './scene-desc.ts';
import { moduleText, useFilmDocuments } from './scene-clip.ts';
import * as words from './words.ts';

/** Keeps a photo scene's new description as one undoable step; `false` when it could not be written. */
export function savePhotoDesc(sceneId: string, desc: string): boolean {
  const documents = filmSource.documents();
  const scenes = moduleText(documents, SCENES_MODULE);
  const next = scenes === null ? null : withPhotoSceneDesc(scenes, sceneId, desc);
  if (next === null || next === scenes) return false;
  if (!writeStep(moduleDocuments(new Map([[SCENES_MODULE, next]]), documents), words.DESCRIPTION, words.DESCRIPTION_STALE, words.DESCRIPTION_STEP_SAYS)) return false;
  announce(words.DESCRIPTION_SAVED);
  return true;
}

interface DescFieldProps {
  stored: string;
  off: boolean;
  /** Why the field is off, said as its tooltip. */
  offWhy?: string;
  keep: (text: string) => void;
}

/**
 * What a scene shows, for screen readers: kept on Enter, when the field is left, when the panel goes or the page does;
 * put back on Escape. Render it keyed by its scene.
 */
function DescField({ stored, off, offWhy, keep }: DescFieldProps): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ draft, stored, keep });
  latest.current = { draft, stored, keep };
  const flush = (): void => {
    const now = latest.current;
    if (now.draft !== null && cleanPhotoDesc(now.draft) !== cleanPhotoDesc(now.stored)) now.keep(now.draft);
    setDraft(null);
  };
  useEffect(() => {
    const away = (): void => flush();
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const value = draft ?? stored;
  return (
      <input
        type="text"
        data-photo-desc
        aria-label={words.DESCRIPTION}
        className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-[13px] outline-none focus-visible:border-accent"
        value={value}
        maxLength={Math.max(PHOTO_DESC_MAX, stored.length)}
        placeholder={words.DESCRIPTION_PLACEHOLDER}
        disabled={off}
        title={off ? offWhy : undefined}
        onChange={(event) => {
          const next = event.target.value;
          if (next.length >= PHOTO_DESC_MAX && value.length < PHOTO_DESC_MAX) announce(words.DESCRIPTION_FULL);
          setDraft(next);
        }}
        onKeyDown={(event) => {
          if (isComposingKey(event.nativeEvent)) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            flush();
          } else if (event.key === 'Escape' && draft !== null && draft !== stored) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
          }
        }}
        onBlur={flush}
      />
  );
}

/**
 * The scene's description, in a section of its own: a photo's (off while the agent works), or an added video's or
 * recording's (typed while the agent works, it is held and written once it is done).
 */
export function SceneDescSection({ sceneId, off }: { sceneId: string | null; off: boolean }): ReactElement | null {
  const documents = useFilmDocuments();
  const busy = useWorking((s) => s.activity === 'working');
  useHeldDescs((s) => s.revision);
  const scenes = moduleText(documents, SCENES_MODULE);
  if (scenes === null || sceneId === null) return null;
  const photo = isPhotoSceneId(sceneId);
  const stored = photo ? photoSceneDesc(scenes, sceneId) : mediaSceneDesc(scenes, sceneId);
  if (stored === null) return null;
  return (
    <FoldSection fold="description" title={words.DESCRIPTION}>
      <div className="flex min-w-0 pb-1" data-scene-desc="">
        {photo ? (
          <DescField key={sceneId} stored={stored} off={off || busy} offWhy={busy ? words.DESCRIPTION_OFF : undefined} keep={(text) => void savePhotoDesc(sceneId, text)} />
        ) : (
          <DescField key={sceneId} stored={heldSceneDesc(sceneId) ?? stored} off={off} keep={(text) => keepSceneDesc(sceneId, text)} />
        )}
      </div>
    </FoldSection>
  );
}
