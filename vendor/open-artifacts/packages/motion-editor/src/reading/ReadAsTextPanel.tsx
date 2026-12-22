import { useRef, useState, type ReactElement } from 'react';
import { Download } from 'lucide-react';
import { assertMayExport, saveFile } from '@openartifactsai/editor-kit';
import { subripText } from '@openartifactsai/motion-core';
import { captionsFile } from '@openartifactsai/motion-export';
import { ChromeButton, useExportAllowed } from '@openartifactsai/editor-kit/react';
import { toast } from '@openartifactsai/ui';
import { pause, seekTo } from '../engine/actions.ts';
import { maybeSession } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';
import { filmTextFile, linesByLanguage, textFileName, type SceneText } from './film-text.ts';
import { useSceneTexts, useSpokenLines } from './use-scene-texts.ts';
import * as words from './words.ts';
import { useWhenReady } from '../edit-tools/when-ready.ts';
import * as toolWords from '../edit-tools/words.ts';
import { focusBackAfter } from '../app/focus-return.ts';

function Lines({ head, lines, langs }: { head: string; lines: readonly string[]; langs?: readonly (string | undefined)[] }): ReactElement | null {
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <h4 className="text-[11px] font-medium text-chrome-muted">{head}</h4>
      <ul className="flex list-none flex-col gap-0.5 text-[12px] break-words">
        {lines.map((line, index) => (
          <li key={index} dir="auto" lang={langs?.[index]}>
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Scene({ scene, index }: { scene: SceneText; index: number }): ReactElement {
  const name = words.sceneName(scene.name, index);
  const at = words.startsAt(scene.from);
  return (
    <li className="flex flex-col gap-1.5 border-b border-chrome-line px-4 py-3" data-video-read-scene={index}>
      <h3 className="m-0">
        <button
          type="button"
          aria-label={words.goToScene(name, at)}
          className="flex w-full min-w-0 items-baseline gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-chrome-focus"
          onClick={() => {
            pause();
            seekTo(scene.from);
          }}
        >
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
            {name}
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-chrome-muted">{at}</span>
        </button>
      </h3>
      {scene.note !== '' ? (
        <p className="text-[12px] break-words text-chrome-muted" dir="auto">
          {scene.note}
        </p>
      ) : null}
      {scene.trimmed === true ? <p className="text-[11px] text-chrome-muted">{words.TRIMMED_NOTE}</p> : null}
      {(scene.also ?? []).map((also, at) => (
        <p key={`also${at}`} dir="auto" data-read-also="" className="break-words text-[12px] text-chrome-muted">
          {also}
        </p>
      ))}
      {scene.shown === null ? <p className="text-[12px] text-chrome-muted">{words.WORDS_UNREAD}</p> : null}
      <Lines head={words.ON_SCREEN} lines={scene.shown ?? []} />
      <Lines head={words.SPOKEN} lines={scene.spoken} langs={scene.spokenLang} />
      <Lines head={words.SOUND} lines={scene.sounds ?? []} />
    </li>
  );
}

/** Read as text: each scene's name, start, description, the words on screen and the words spoken; a click goes there. */
export function ReadAsTextPanel(): ReactElement {
  const scenes = useSceneTexts();
  const spoken = useSpokenLines();
  const duration = useFilm((s) => s.meta?.duration ?? 0);
  const title = useFilm((s) => s.film?.meta?.title ?? '');
  const ready = useFilm((s) => s.stage === 'ready');
  const playing = usePlayback((s) => s.playing);
  const agent = useWorking((s) => s.name);
  const [savingText, setSavingText] = useState(false);
  const [savingSubtitles, setSavingSubtitles] = useState(false);
  // One download at a time: a second waits for the first; the control pressed keeps the focus.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const oneAtATime = (busy: (on: boolean) => void, work: () => Promise<void>): void => {
    busy(true);
    const focused = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const refocus = focused === null ? null : focusBackAfter(() => (focused.isConnected ? focused : null), focused.matches(':focus-visible'));
    queue.current = queue.current
      .catch(() => undefined)
      .then(work)
      .finally(() => {
        busy(false);
        refocus?.();
      });
  };
  // Saving waits while the film is loading again, then saves what it shows.
  const canExport = useExportAllowed(maybeSession()?.downloads);
  const saveWait = useWhenReady(() => useFilm.getState().stage === 'ready');
  if (!ready) return <p className="px-4 py-3 text-[12px] text-chrome-muted">{words.NOTHING_TO_READ}</p>;
  const reading = scenes.some((scene) => scene.shown === undefined);
  const save = async (): Promise<void> => {
    if (useFilm.getState().stage !== 'ready') return void toast.add({ title: words.TEXT_NOT_SAVED_BUSY });
    const name = textFileName(title);
    oneAtATime(setSavingText, async () => {
      try {
        const downloads = maybeSession()?.downloads ?? null;
        await assertMayExport(downloads);
        const text = filmTextFile(title, duration, scenes, words.TEXT_FILE_WORDS);
        await saveFile(downloads, name, new Blob([text], { type: 'text/plain;charset=utf-8' }));
        toast.add({ title: words.savedFile(name) });
      } catch (error) {
        toast.add({ title: words.SAVE_FAILED, description: error instanceof Error ? error.message : undefined });
      }
    });
  };
  const tracks = linesByLanguage(spoken)
    .map((group) => ({ ...(group.lang === undefined ? {} : { lang: group.lang }), subrip: subripText(group.lines, duration) }))
    .filter((track) => track.subrip !== '');
  const saveSubtitles = async (): Promise<void> => {
    oneAtATime(setSavingSubtitles, async () => {
      try {
        const downloads = maybeSession()?.downloads ?? null;
        await assertMayExport(downloads);
        const file = await captionsFile(title.trim() === '' ? words.UNTITLED : title, tracks);
        await saveFile(downloads, file.filename, file.blob);
        toast.add({ title: words.savedFile(file.filename) });
      } catch (error) {
        toast.add({ title: words.SAVE_FAILED, description: error instanceof Error ? error.message : undefined });
      }
    });
  };
  return (
    <div className="flex min-h-full flex-col" data-video-read="">
      <ol className="m-0 flex list-none flex-col p-0">
        {scenes.map((scene, index) => (
          <Scene key={index} scene={scene} index={index} />
        ))}
      </ol>
      <div className="mt-auto flex flex-col gap-2 px-4 py-3 text-[11px] text-chrome-muted">
        {scenes.some((scene) => scene.note !== '') ? <p>{words.notesBy(agent)}</p> : null}
        <p>{words.PICTURE_WORDS}</p>
        {reading ? <p role="status">{playing ? words.PAUSE_TO_READ : words.WORDS_READING}</p> : null}
        {canExport ? (
          <div className="flex flex-wrap gap-2">
            <ChromeButton
              disabled={reading || savingText}
              aria-busy={saveWait.waiting || undefined}
              title={reading ? words.SAVE_WHEN_DONE : undefined}
              onClick={() => saveWait.press(() => void save())}
            >
              <Download className="size-4" />
              {saveWait.waiting ? toolWords.UPDATING_ANIMATION : words.SAVE_TEXT}
            </ChromeButton>
            {tracks.length === 0 ? null : (
              <ChromeButton disabled={savingSubtitles} aria-busy={saveWait.waiting || undefined} data-save-subtitles="" onClick={() => saveWait.press(() => void saveSubtitles())}>
                <Download className="size-4" />
                {words.SAVE_SUBTITLES}
              </ChromeButton>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
