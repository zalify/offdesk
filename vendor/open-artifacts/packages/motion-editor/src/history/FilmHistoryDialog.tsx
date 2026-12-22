import { uiText } from '../i18n/labels.ts';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { HAND_TITLES_MODULE, filmModule, playSeconds, readFilmVersions, retouchedWithPaletteLinks, versionFilmDocuments, versionOrder } from '@openartifactsai/motion-core';
import type { HistoryCapability } from '@openartifactsai/runtime';
import { Button, Dialog, HistoryPanel } from '@openartifactsai/ui';
import runtime from 'virtual:motion-stage-runtime';
import { filmColors } from '../engine/records.ts';
import { StageController } from '../engine/stage-controller.ts';
import { clearUndo } from '../engine/undo.ts';
import { pageFontsIo } from '../host/fonts.ts';
import { withSavedFilm, type FilmDocuments } from '../host/live-film.ts';
import { session } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { stillTime, viewStageFilm } from '../versions/follower.ts';
import { versionLabel } from '../versions/store.ts';
import { filmHistorySource, readSavedFilm } from './history.ts';
import { useFilmHistory } from './install.ts';

/** A separate, silent stage. It has no editing tools, live lens, playback store or font writer. */
function SavedPlayer({ documents }: { documents: FilmDocuments }): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<StageController | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    const stage = new StageController({
      runtime,
      origin: 'opaque',
      title: uiText('Saved film'),
      events: {
        ready: ({ meta }) => {
          const t = stillTime(meta);
          stage.render(t, false);
          setTime(t);
          setDuration(meta.duration);
        },
        error: (_, message) => {
          setPlaying(false);
          setError(message);
        },
      },
    });
    const streams = new AbortController();
    player.current = stage;
    stage.attach(host.current!);
    const { builtin, fetcher, stored } = pageFontsIo;
    void viewStageFilm(documents, { builtin, fetcher, stored }).then((built) => {
      if (player.current !== stage) return;
      if (!built) return setError(uiText('No animation in this version.'));
      const { source, records } = built;
      setMissing([...built.missing, ...source.problems.map(({ path }) => path)]);
      stage.retouch(retouchedWithPaletteLinks(records.retouched, records.recolored?.colors ?? [], filmColors(source)));
      stage.titles(filmModule(source, HAND_TITLES_MODULE)?.text ?? null);
      stage.load(built.film);
      // Streamed clips have a URL even when the upload is gone. Check without downloading the footage.
      for (const { name, url } of built.film.assets) {
        if (!url || url.startsWith('data:')) continue;
        const missing = (): void => {
          if (!streams.signal.aborted) setMissing((names) => [...names, name]);
        };
        void fetch(url, { method: 'HEAD', signal: streams.signal }).then((response) => {
          if (!response.ok && response.status !== 405) missing();
        }, missing);
      }
    }).catch((reason: unknown) => {
      if (player.current === stage) setError(String(reason));
    });
    return () => {
      streams.abort();
      player.current = null;
      stage.dispose();
    };
  }, [documents]);

  useEffect(() => {
    if (!playing || duration === null) return;
    let frame: number;
    const start = performance.now();
    const tick = (): void => {
      const t = Math.min(duration, (performance.now() - start) / 1000);
      player.current?.render(playSeconds(t), t < duration);
      setTime(t);
      if (t < duration) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);

  function seek(t: number): void {
    setPlaying(false);
    setTime(t);
    player.current?.render(playSeconds(t), false);
  }

  return <>
    <div ref={host} inert className="pointer-events-none relative min-h-0 flex-1 overflow-hidden bg-stage" />
    {missing.length > 0 && <p role="status" className="max-h-16 overflow-auto text-xs">{uiText('Missing or unreadable:')} {missing.join(', ')}</p>}
    {error || duration === null ? <p role="status">{error || uiText('Loading animation\u2026')}</p> :
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => playing ? seek(time) : setPlaying(true)}>{playing ? 'Pause' : uiText('Play from start')}</Button>
        <input aria-label={uiText('Preview time')} className="min-w-0 flex-1" type="range" min={0} max={duration} step={0.01} value={time} onChange={(event) => seek(event.target.valueAsNumber)} />
        <span className="text-xs tabular-nums">{time.toFixed(1)} / {duration.toFixed(1)} s</span>
      </div>}
  </>;
}

function SavedFilm({ history, n }: { history: HistoryCapability; n: number }): ReactElement {
  const [stored, setStored] = useState<FilmDocuments | null>(null);
  const [error, setError] = useState('');
  const [cut, setCut] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void readSavedFilm(history, n).then(
      (documents) => { if (active) setStored(documents); },
      (reason: unknown) => { if (active) setError(String(reason)); },
    );
    return () => { active = false; };
  }, [history, n]);
  if (!stored) return <p role="status">{error || uiText('Loading version\u2026')}</p>;
  const versions = readFilmVersions(stored);
  const title = stored.get('film/meta')?.title;
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 text-sm" aria-label={uiText('Read-only film preview')}>
    <div className="flex items-center gap-2">
      <span className="flex-1 truncate">Version {n}{typeof title === 'string' && ` \u00b7 ${title}`}</span>
      {versions.records.length > 0 && <select aria-label={uiText('Film cut')} value={cut ?? ''} onChange={(event) => setCut(event.target.value || null)}>
        {versionOrder(versions).map((id) => <option key={id ?? ''} value={id ?? ''}>
          {versionLabel(versions, id, 'Original', (index) => `Cut ${index}`)}
        </option>)}
      </select>}
    </div>
    <SavedPlayer key={cut} documents={versionFilmDocuments(stored, cut, versions)} />
  </section>;
}

function HistoryContents({ history }: { history: HistoryCapability }): ReactElement {
  const canRestore = useFilmHistory((s) => s.canRestore);
  const [preview, setPreview] = useState<number | null>(null);
  const source = useMemo(() => filmHistorySource(history, () => useFilmHistory.getState().canRestore && session().canRestore, withSavedFilm), [history]);
  return <>
    <div className="flex h-[min(65vh,36rem)] gap-4 max-sm:flex-col">
      <HistoryPanel key={String(canRestore)} history={source} viewerId={session().viewer.id} previewing={preview}
        onPreview={setPreview} onRestored={clearUndo} className={preview === null ? 'min-w-0 flex-1' : 'w-72 max-w-full shrink max-sm:h-1/2 max-sm:w-full'} />
      {preview !== null && <SavedFilm key={preview} history={history} n={preview} />}
    </div>
    {canRestore && <p className="mt-2 text-xs text-fg-muted">{uiText('Restoring creates a new version and keeps the current one in history.')}</p>}
  </>;
}

export function FilmHistoryDialog(): ReactElement | null {
  const open = useFilmHistory((s) => s.open);
  const title = useFilm((s) => s.film?.meta?.title);
  const history = open && session().history;
  if (!history) return null;
  return <Dialog open onOpenChange={(open) => useFilmHistory.setState({ open })} title={title || uiText('Saved versions')} className="w-[min(64rem,calc(100vw-2rem))]">
    <HistoryContents history={history} />
  </Dialog>;
}
