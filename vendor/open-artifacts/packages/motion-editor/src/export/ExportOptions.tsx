/** The export dialog's picks: the file, its settings, and the shape, with the estimate and notes under them. */

import { videoFlags } from '../host/flags.ts';
import { localSummary, useLocalVideos } from '../clips/local-videos.ts';
import { FILM_SHAPES, FILM_SHAPE_IDS, GIF_SETTINGS, type FilmShapeId } from '@openartifactsai/motion-core';
import type { GifPresetName, VideoHeight, VideoQuality } from '@openartifactsai/motion-export';
import { Button, Menu, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, NumberInput, Row, Segmented, SwitchInput, type Option } from '@openartifactsai/ui';
import { Tip } from '@openartifactsai/editor-kit/react';
import { Crop } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { maybeSession } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { useLaidOut } from '../versions/use-strip.ts';
import { HOST_SAVE_MAX_BYTES } from './deliver.ts';
import {
  describeEstimate,
  frameRates,
  gifSizeAdvice,
  hasClearBackground,
  isMeasured,
  offeredFormats,
  unfinishedNote,
  type ExportFormatId,
} from './options.ts';
import { SceneOptions } from './SceneOptions.tsx';
import { pick } from './run.ts';
import { chosenShape, ownShapeDetail, shapeIdOf, typedStart, type FilmSize, type ShapeChoice } from './shapes.ts';
import { shownVideoOptions, useExport, type EstimateState } from './store.ts';
import * as words from './words.ts';

type ShapeValue = FilmShapeId | 'own' | 'custom';

const QUALITIES: readonly VideoQuality[] = ['high', 'medium', 'low'];
const HEIGHTS: readonly VideoHeight[] = [720, 1080];
const GIF_PRESETS: readonly GifPresetName[] = ['standard', 'small'];
const MEBIBYTE = 1_048_576;

function Note({ tone = 'muted', children }: { tone?: 'muted' | 'warning'; children: ReactNode }): ReactNode {
  return <p className={tone === 'warning' ? 'text-xs text-warning' : 'text-xs text-fg-muted'}>{children}</p>;
}

function shapeValue(choice: ShapeChoice, own: FilmSize): ShapeValue {
  switch (choice.kind) {
    case 'own':
      return shapeIdOf(own) ?? 'own';
    case 'named':
      return choice.id;
    case 'typed':
      return 'custom';
    default: {
      const never: never = choice;
      return never;
    }
  }
}

/** A shape's name with its ratio after it in a quieter colour, or the ratio alone when it has no name. */
function ShapeName({ name, detail }: words.ShapeWords): ReactNode {
  if (name === null) return detail;
  const text = words.shapeNamed(name, detail);
  const quiet = /^([\s\S]*)<quiet>([\s\S]*)<\/quiet>([\s\S]*)$/.exec(text);
  if (quiet === null) return text;
  return (
    <>
      {quiet[1]}
      <span className="text-fg-muted">{quiet[2]}</span>
      {quiet[3]}
    </>
  );
}

/** A rounded rectangle in the shape's proportions. */
function ShapeIcon({ width, height }: FilmSize): ReactNode {
  const scale = 14 / Math.max(width, height);
  const w = width * scale;
  const h = height * scale;
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x={(20 - w) / 2} y={(20 - h) / 2} width={w} height={h} rx="2" />
    </svg>
  );
}

const namedShape = (id: FilmShapeId): words.ShapeWords => ({ name: words.SHAPE_NAMES[id], detail: FILM_SHAPES[id].ratio });
const ownShape = (own: FilmSize): words.ShapeWords => {
  const id = shapeIdOf(own);
  return { name: id === null ? null : words.SHAPE_NAMES[id], detail: ownShapeDetail(own) };
};

function ShapeRow({ own }: { own: FilmSize }): ReactNode {
  const shape = useExport((state) => state.shape);
  const agent = useWorking((state) => state.name);
  const ownId = shapeIdOf(own);
  const others = FILM_SHAPE_IDS.filter((id) => id !== ownId);
  const made = chosenShape(shape, own);
  const usable = made !== null && made !== 'unusable' ? made : null;
  const madeId = usable === null ? null : shapeIdOf(usable);
  const current: words.ShapeWords =
    usable !== null
      ? { name: words.SHAPE_NAMES[madeId ?? 'custom'], detail: usable.ratio }
      : shape.kind === 'typed'
        ? { name: null, detail: words.SHAPE_NAMES.custom }
        : ownShape(own);
  const typing = useRef(false);
  const choose = (value: ShapeValue): void => {
    if (value === 'own' || value === ownId) pick({ shape: { kind: 'own' } });
    else if (value === 'custom') {
      typing.current = true;
      pick({ shape: shape.kind === 'typed' ? shape : typedStart(own) });
    }
    else pick({ shape: { kind: 'named', id: value } });
  };
  const value = shapeValue(shape, own);
  return (
    <>
      <Row label={words.SHAPE}>
        <Menu
          align="end"
          finalFocus={() => {
            if (!typing.current) return true;
            typing.current = false;
            return document.querySelector<HTMLElement>('[data-export-ratio] input') ?? true;
          }}
          trigger={
            <Button
              variant="secondary"
              data-export-shape=""
              icon={usable !== null ? <ShapeIcon {...usable} /> : shape.kind === 'typed' ? <Crop className="size-4" aria-hidden="true" /> : <ShapeIcon {...own} />}
              aria-label={words.shapeMenuLabel(words.shapeWords(current))}
            >
              <ShapeName {...current} />
            </Button>
          }
        >
          <MenuRadioGroup<ShapeValue> value={value === ownId ? 'own' : value} onValueChange={choose}>
            <MenuRadioItem value="own">
              <span className="flex items-center gap-2">
                <ShapeIcon {...own} />
                <ShapeName {...ownShape(own)} />
              </span>
            </MenuRadioItem>
            <MenuSeparator />
            <MenuLabel>{words.ANOTHER_SHAPE}</MenuLabel>
            {others.map((id) => (
              <MenuRadioItem key={id} value={id}>
                <span className="flex items-center gap-2" data-shape={id}>
                  <ShapeIcon {...FILM_SHAPES[id]} />
                  <ShapeName {...namedShape(id)} />
                </span>
              </MenuRadioItem>
            ))}
            <MenuRadioItem value="custom">
              <span className="flex items-center gap-2" data-shape="custom">
                <Crop className="size-4 shrink-0" aria-hidden="true" />
                {words.SHAPE_NAMES.custom}
              </span>
            </MenuRadioItem>
          </MenuRadioGroup>
        </Menu>
      </Row>
      {shape.kind === 'typed' ? (
        <Row label={words.RATIO}>
          <span className="contents" data-export-ratio="">
          <NumberInput className="w-20" value={shape.across} min={1} max={999} aria-label={words.RATIO_ACROSS} onCommit={(across) => pick({ shape: { ...shape, across: across ?? shape.across } })} />
          <span className="text-fg-subtle">:</span>
          <NumberInput className="w-20" value={shape.down} min={1} max={999} aria-label={words.RATIO_DOWN} onCommit={(down) => pick({ shape: { ...shape, down: down ?? shape.down } })} />
          </span>
        </Row>
      ) : null}
      {made === 'unusable' ? <Note tone="warning">{words.RATIO_HELP}</Note> : null}
      {shape.kind === 'typed' && made === null ? <Note>{words.SAME_SHAPE}</Note> : null}
      {made !== null && made !== 'unusable' ? <Note>{words.shapeSecondAnimation(agent)}</Note> : null}
    </>
  );
}

function VideoRows({ fps, quality = true, encoded = false }: { fps: number; quality?: boolean; encoded?: boolean }): ReactNode {
  const video = useExport((state) => state.video);
  // A video the browser encodes only at 720p shows 720p, with 1080p there but not to be picked.
  const disk = useExport((state) => encoded && state.disk);
  const fourK = useExport((state) => state.fourK);
  const only720 = useExport((state) => encoded && state.videoOnly720);
  const rates = frameRates(fps);
  const rateOptions: Option<string>[] = [
    { value: String(rates.full), label: words.fpsLabel(rates.full), title: words.FRAME_RATE_TIPS.full },
    { value: String(rates.half), label: words.fpsLabel(rates.half), title: words.FRAME_RATE_TIPS.half },
    ...(rates.quarter !== null ? [{ value: String(rates.quarter), label: words.fpsLabel(rates.quarter), title: words.FRAME_RATE_TIPS.quarter }] : []),
  ];
  return (
    <>
      <Row label={words.RESOLUTION}>
        <Segmented
          value={String(only720 ? 720 : video.height)}
          options={(disk && fourK ? [...HEIGHTS, 2160] : HEIGHTS).map((height) => ({
            value: String(height),
            label: `${height}p`,
            ...(only720 && height !== 720 ? { disabled: true } : {}),
          }))}
          onChange={(value) => pick({ video: { ...video, height: value === '2160' ? 2160 : value === '1080' ? 1080 : 720 } })}
          aria-label={words.RESOLUTION}
        />
      </Row>
      <Row label={words.FRAME_RATE}>
        <Segmented value={String(video.fps)} options={rateOptions} onChange={(value) => pick({ video: { ...video, fps: Number(value) } })} aria-label={words.FRAME_RATE} />
      </Row>
      {quality ? (
        <Row label={words.QUALITY}>
          <Segmented
            value={video.quality}
            options={QUALITIES.map((each) => ({ value: each, label: words.QUALITY_LABELS[each], title: words.QUALITY_TIPS[each] }))}
            onChange={(each) => pick({ video: { ...video, quality: each } })}
            aria-label={words.QUALITY}
          />
        </Row>
      ) : null}
      {disk ? (
        <Tip label={words.PICKED_FIRST} side="top">
          <p className="w-fit text-xs text-fg-muted underline decoration-dotted underline-offset-2" tabIndex={0} aria-description={words.PICKED_FIRST}>
            {words.SAVES_AS_MADE}
          </p>
        </Tip>
      ) : null}
      <label className="flex items-center gap-2 text-xs">
        <SwitchInput checked={video.supersample} onChange={(supersample) => pick({ video: { ...video, supersample } })} aria-label={words.SUPERSAMPLE} />
        {words.SUPERSAMPLE}
      </label>
    </>
  );
}

function EstimateNote({ format, estimate, fps, movOffered }: { format: ExportFormatId; estimate: EstimateState; fps: number; movOffered: boolean }): ReactNode {
  const picked = useExport((state) => state.video);
  const videoOnly720 = useExport((state) => state.videoOnly720);
  const video = format === 'video' ? shownVideoOptions({ video: picked, videoOnly720 }) : picked;
  const gif = useExport((state) => state.gif);
  const videoAvailable = useExport((state) => state.videoAvailable);
  if (!isMeasured(format)) return null;
  switch (estimate.kind) {
    case 'none':
      return format === 'video' && videoAvailable === null ? <Note>{words.CHECKING_BROWSER}</Note> : null;
    case 'busy':
      return <Note>{words.ESTIMATING}</Note>;
    case 'missing': {
      const said = { unsupported: movOffered ? words.NO_MP4_HERE : words.NO_VIDEO_HERE, failed: words.ESTIMATE_FAILED, film: words.ESTIMATE_FILM_FAILED, slow: words.ESTIMATE_SLOW }[estimate.why];
      return <Note tone="warning">{said}</Note>;
    }
    case 'ready': {
      const maxBytes = GIF_SETTINGS.maxMb * MEBIBYTE;
      const advice = format === 'gif' ? gifSizeAdvice(estimate.estimate.bytes, GIF_SETTINGS.heavyMb * MEBIBYTE, maxBytes, gif, videoAvailable === true) : '';
      const downloads = maybeSession()?.downloads;
      const hostCap = downloads != null && downloads.browser !== true && estimate.estimate.bytes > HOST_SAVE_MAX_BYTES;
      return (
        <>
          <Note>{describeEstimate(format, estimate.estimate, video, fps, maxBytes)}</Note>
          {advice !== '' ? <Note tone="warning">{advice}</Note> : null}
          {hostCap ? <Note>{words.overHostLimit(HOST_SAVE_MAX_BYTES / MEBIBYTE)}</Note> : null}
        </>
      );
    }
    default: {
      const never: never = estimate;
      return never;
    }
  }
}

export function ExportOptions(): ReactNode {
  const format = useExport((state) => state.format);
  const gif = useExport((state) => state.gif);
  const shape = useExport((state) => state.shape);
  const estimate = useExport((state) => state.estimate);
  const meta = useFilm((state) => state.meta);
  const laid = useLaidOut();
  useLocalVideos((s) => s.revision);
  const away = localSummary();
  if (meta === null) return <Note>{words.NOT_READY}</Note>;
  const own = { width: meta.width, height: meta.height };
  const unfinished = unfinishedNote(meta.scenes);
  const ownShape = shape.kind === 'own' || chosenShape(shape, own) === null;
  const formats = offeredFormats();
  const movOffered = formats.includes('mov');
  const blackBehind = movOffered && (format === 'video' || format === 'gif') && hasClearBackground(meta.background);
  return (
    <div className="motion-export-options flex flex-col gap-3">
      {away && <Note tone="warning">{away}</Note>}
      {laid || !videoFlags().shapeMenu ? null : <ShapeRow own={own} />}
      {ownShape ? (
        <>
          <Row label={words.FORMAT}>
            <Segmented
              value={format}
              options={formats.map((id) => ({ value: id, label: words.FORMAT_LABELS[id], title: words.FORMAT_TIPS[id] }))}
              onChange={(next) => pick({ format: next })}
              aria-label={words.FORMAT}
            />
          </Row>
          <SceneOptions />
          {format === 'video' ? <VideoRows fps={meta.fps} encoded /> : null}
          {format === 'mov' ? (
            <>
              <VideoRows fps={meta.fps} quality={false} />
              <Note>{words.MOV_FORMAT_DESCRIPTION}</Note>
            </>
          ) : null}
          {format === 'gif' ? (
            <>
              <Row label={words.SIZE}>
                <Segmented value={gif} options={GIF_PRESETS.map((id) => ({ value: id, label: words.GIF_SIZES[id] }))} onChange={(next) => pick({ gif: next })} aria-label={words.SIZE} />
              </Row>
              <Note>{words.GIF_DESCRIPTION}</Note>
            </>
          ) : null}
          {format === 'zip' ? <Note>{words.ZIP_DESCRIPTION}</Note> : null}
          {format === 'html' ? <Note>{words.HTML_DESCRIPTION}</Note> : null}
          {blackBehind ? <Note>{words.OPAQUE_EXPORT_DESCRIPTION}</Note> : null}
          <EstimateNote format={format} estimate={estimate} fps={meta.fps} movOffered={movOffered} />
          {unfinished !== null ? <Note tone="warning">{unfinished}</Note> : null}
        </>
      ) : null}
    </div>
  );
}
