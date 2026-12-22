import { videoFlags } from '../host/flags.ts';
import { playbackRef } from '../footage/files.ts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { Film as FilmIcon, Image as ImageIcon, Mic, Plus } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { TipButton } from '@openartifactsai/editor-kit/react';
import { SoundFiles } from './SoundFiles.tsx';
import { seekTo } from '../engine/actions.ts';
import { laidNow, laidPartsOf } from '../laid/state.ts';
import { fetchableRef, tileRatio, tileSeconds } from '../laid/tiles.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { useVersions } from '../versions/store.ts';
import { mediaItems, nextUseAfter, useTime, type MediaItem } from './items.ts';
import { addMediaAtPlayhead } from './lay.ts';
import { pictureStill, stillLook, videoStill } from './stills.ts';
import * as words from './words.ts';

/** Moving over a video's still shows this many frames across it. */
const SCRUB_STEPS = 12;
/** A still this wide for its height or wider (up to the second) fills its tile; others show whole. */
const FILL_SHAPES: readonly [number, number] = [1.3, 2.4];

export const mediaName = (item: MediaItem): string => (item.name !== '' ? item.name : words.KIND_NAMES[item.recorded ? 'recording' : item.kind]);

/** How long the item plays, once its files are open; `undefined` for a picture or while not known. */
function playSeconds(item: MediaItem): number | undefined {
  if (item.kind === 'image') return undefined;
  const lengths = item.pieces.map((piece) => tileSeconds(playbackRef(piece)));
  return lengths.some((length) => length === null) ? undefined : lengths.reduce<number>((sum, length) => sum + (length ?? 0), 0);
}

/** The first still of the item, once read. */
function useStill(item: MediaItem, at: number | null): HTMLCanvasElement | null {
  const [still, setStill] = useState<HTMLCanvasElement | null>(null);
  const ref = playbackRef(item.asset);
  useEffect(() => {
    if (item.kind === 'voice') return;
    let gone = false;
    const reading = item.kind === 'image' ? pictureStill(ref) : videoStill(ref, at ?? 0.5);
    void reading.then((canvas) => {
      if (!gone && canvas !== null) setStill(canvas);
    });
    return () => {
      gone = true;
    };
  }, [ref, item.kind, at]);
  return still;
}

/** Draws the edges of a still small and stretched: what shows round a still that does not fill its tile. */
function drawEdges(canvas: HTMLCanvasElement, still: HTMLCanvasElement): void {
  const tall = still.width / still.height < FILL_SHAPES[0];
  canvas.width = tall ? 4 : 5;
  canvas.height = tall ? 5 : 4;
  const context = canvas.getContext('2d');
  if (context === null) return;
  context.imageSmoothingQuality = 'high';
  context.drawImage(still, 0, 0, canvas.width, canvas.height);
}

function Tile({ item, onRead }: { item: MediaItem; onRead: () => void }): ReactElement {
  const [over, setOver] = useState<number | null>(null);
  const first = useStill(item, null);
  useEffect(() => {
    if (first !== null) onRead();
  }, [first, onRead]);
  const seconds = playSeconds(item);
  const scrubs = item.kind === 'video' && first !== null && seconds !== undefined && seconds > 0;
  const step = over === null ? null : Math.min(SCRUB_STEPS - 1, Math.floor(over * SCRUB_STEPS));
  const scrubbed = useStill(item, scrubs && step !== null && seconds !== undefined ? ((step + 0.5) / SCRUB_STEPS) * seconds : null);
  const shown = over !== null && scrubs ? scrubbed : first;
  const look = item.kind === 'image' && first !== null ? stillLook(first) : null;
  const shape = first === null ? 0 : first.width / first.height;
  const fit = first === null ? undefined : look?.logo === true ? 'logo' : shape >= FILL_SHAPES[0] && shape <= FILL_SHAPES[1] ? 'fill' : 'whole';
  const picture = useRef<HTMLCanvasElement | null>(null);
  const behind = useRef<HTMLCanvasElement | null>(null);
  useLayoutEffect(() => {
    const canvas = picture.current;
    if (canvas === null || shown === null) return;
    canvas.width = shown.width;
    canvas.height = shown.height;
    canvas.getContext('2d')?.drawImage(shown, 0, 0);
    if (behind.current !== null) drawEdges(behind.current, shown);
  }, [shown, fit]);
  const scrubAt = (event: ReactPointerEvent<HTMLSpanElement>): void => {
    if (!scrubs || event.pointerType === 'touch') return;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setOver(Math.max(0, Math.min(1, (event.clientX - left) / width)));
  };
  const plate = look?.logo === true ? (look.light > 0.4 ? 'bg-neutral-900' : 'bg-stone-100') : 'bg-chrome-text/5';
  return (
    <span
      className={`relative isolate mb-1.5 grid aspect-video place-items-center overflow-hidden rounded-lg text-chrome-muted ${plate}`}
      data-fit={fit}
      onPointerMove={scrubAt}
      onPointerLeave={() => setOver(null)}
    >
      {fit === 'whole' ? <canvas ref={behind} aria-hidden="true" className="absolute inset-0 size-full" /> : null}
      {first !== null ? (
        <canvas ref={picture} aria-hidden="true" className={`absolute inset-0 size-full ${fit === 'fill' ? 'object-cover' : 'object-contain'} ${fit === 'logo' ? 'p-[10%]' : ''}`} />
      ) : item.kind === 'video' ? (
        <FilmIcon className="size-4" />
      ) : item.kind === 'voice' ? (
        <Mic className="size-4" />
      ) : (
        <ImageIcon className="size-4" />
      )}
      {fit === 'fill' || fit === 'whole' ? <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/5" /> : null}
      {over !== null && scrubs ? <i aria-hidden="true" className="absolute inset-y-0 z-[1] w-[1.5px] bg-white shadow-[0_0_0_0.5px_rgba(20,20,19,0.6)]" style={{ left: `${over * 100}%` }} /> : null}
      {seconds !== undefined ? (
        <span className="absolute right-1 bottom-1 z-[1] rounded bg-black/70 px-1 text-[11px] leading-4 font-medium text-white tabular-nums">{formatPlaybackTime(Math.max(1, Math.round(seconds)))}</span>
      ) : null}
    </span>
  );
}

/** The Media tab: every video, image and recording of the film, where it is used, going there, and laying it on top. */
export function MediaPanel(): ReactElement {
  const film = useFilm((s) => s.film);
  const parts = useFilm((s) => s.clock?.parts);
  const meta = useFilm((s) => s.meta);
  const others = useVersions((s) => s.versions.records.length > 0);
  const writable = useWorking(editingShown);
  const [, setRead] = useState(0);
  const onRead = useCallback(() => setRead((n) => n + 1), []);
  const items = useMemo(() => {
    if (film === null) return [];
    const sceneIds = film.scenes?.ok === true ? film.scenes.file.scenes.map((scene) => scene.id) : [];
    return mediaItems({ script: film.script, modules: film.modules, assets: film.assets, sceneIds }, parts ?? [], laidPartsOf(parts ?? []), laidNow().items, fetchableRef);
  }, [film, parts]);
  const [order, setOrder] = useState<readonly string[]>([]);
  const fresh = items.map((item) => item.asset.name).filter((name) => !order.includes(name));
  if (fresh.length > 0) setOrder([...order, ...fresh]);
  const listed = [...items].sort((a, b) => order.indexOf(a.asset.name) - order.indexOf(b.asset.name));
  const go = (item: MediaItem): void => {
    const use = nextUseAfter(item.uses, usePlayback.getState().time);
    if (use === undefined) return;
    const t = useTime(use, item.kind);
    seekTo(t);
    announce(words.playheadAt(formatPlaybackTime(t)));
  };
  const add = (item: MediaItem): void => {
    if (film === null || parts === undefined) return;
    const filmRatio = meta !== null && meta.height > 0 ? meta.width / meta.height : 16 / 9;
    addMediaAtPlayhead(item, {
      film,
      parts: laidPartsOf(parts),
      filmRatio,
      time: usePlayback.getState().time,
      ratio: tileRatio(playbackRef(item.asset)) ?? undefined,
      seconds: playSeconds(item),
      logo: false,
    });
  };
  return (
    <div role="tabpanel" aria-label={words.MEDIA} className="h-full min-h-0 overflow-y-auto" data-video-media="">
      {videoFlags().soundFiles && <SoundFiles edit={writable} />}
      {listed.length === 0 ? (
        <p className="px-4 py-3 text-[12px] text-chrome-muted">{words.MEDIA_EMPTY}</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,7rem),1fr))] gap-x-3 gap-y-4 px-4 py-3">
          {listed.map((item) => {
            const name = mediaName(item);
            const [use] = item.uses;
            const where =
              item.uses.length > 1
                ? words.usedTimes(item.uses.length)
                : use !== undefined
                  ? use.scene !== undefined
                    ? words.sceneUse(use.scene)
                    : words.atTime(formatPlaybackTime(use.at))
                  : item.elsewhere
                    ? null
                    : others
                      ? words.NOT_IN_VERSION
                      : words.NOT_USED;
            const sized =
              item.kind === 'image'
                ? tileRatio(playbackRef(item.asset)) !== null || item.asset.w !== undefined
                : playSeconds(item) !== undefined;
            const adds = writable && item.lays && sized;
            return (
              <li key={item.asset.name} className="group grid min-w-0">
                <button
                  type="button"
                  className="relative col-start-1 row-start-1 -m-1 flex min-w-0 flex-col rounded-xl p-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-chrome-focus aria-disabled:cursor-default"
                  aria-disabled={use === undefined}
                  data-media={item.asset.name}
                  onClick={() => go(item)}
                >
                  <Tile item={item} onRead={onRead} />
                  <span dir="auto" className="text-[12px] [overflow-wrap:anywhere] text-chrome-text">
                    {name}
                  </span>
                  {where !== null ? <span className="sr-only">{where}</span> : null}
                </button>
                {adds ? (
                  <TipButton
                    square
                    tip={words.ADD_AT_PLAYHEAD}
                    aria-label={words.addNameAtPlayhead(name)}
                    data-media-add={item.asset.name}
                    className="col-start-1 row-start-1 m-1 place-self-start-end opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                    onClick={() => add(item)}
                  >
                    <Plus className="size-4" />
                  </TipButton>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
