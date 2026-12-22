/**
 * Element-specific sections of the properties panel: image / video, table,
 * embed, connector, line and icon.
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { useId, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowDownRight, ArrowUpLeft, ArrowUpRight, Ban, Crop, Download, Minus, Upload } from 'lucide-react';
import { cropRefusal } from '../stage/crop.ts';
import { beginCrop } from '../stage/crop-session.ts';
import {
  CORNERS,
  ICON_NAMES,
  LIMITS,
  VIDEO_PROVIDER_LABELS,
  canBeDecorative,
  canFlipPicture,
  connectorBend,
  formatBorder,
  hasHeaderRow,
  isDecorative,
  isSoundFile,
  isUndescribed,
  parseBorder,
  resizeTable,
  rgbaToHex,
  setHeaderRow,
  setImageCrop,
  setImageFit,
  setImageSource,
  setVideo,
  tableColumns,
  updateNodeAt,
  videoKeepsStart,
  withDecorative,
  withImageFlip,
  withTypedAlt,
  type ConnectorNode,
  type Corner,
  type HeadKind,
  type IconName,
  type ImageFlip,
  type ImageNode,
  type SvgNode,
  type NodePath,
  type Route,
  type SlideNode,
  type TableNode,
  type VideoSpec,
} from '@openartifactsai/slides-core';
import { cn } from '@openartifactsai/ui';
import { ColorRow, useColorGroups } from './ColorField.tsx';
import { StrokeDashedIcon, StrokeDottedIcon, StrokeSolidIcon } from './icons.tsx';
import { setCurve } from '../stage/links.ts';
import { CheckboxInput, IconButton, Note, NumberInput, Row, Section, Segmented, SelectInput, SwitchInput, TextInput } from './kit.tsx';
import { ICON_GLYPHS } from '../../render/icons.tsx';
import { useUi } from '../../state/ui.ts';
import { changeCurrent, updateSelection } from '../../services/commands.ts';
import { chooseReplacement, downloadMedia, posterFromClip, posterFromSite } from '../../services/assets.ts';
import { downloadWords, mediaDownload } from '../../lib/media-download.ts';
import { useExportAllowed } from '@openartifactsai/editor-kit/react';
import { maybeSession, resolveSrc } from '../../services/session.ts';
import { colorsAt, commitCss, contrastFor, sharedStyle, targetLocked, type Target } from './shared.tsx';


/** Applies `fn` to the single image at `path`. */
function updateImage(path: NodePath, label: string, fn: (node: ImageNode) => ImageNode, coalesce?: string): void {
  changeCurrent(label, (slide) => updateNodeAt(slide, path, (node) => (node.kind === 'image' ? fn(node) : node)), coalesce ? { coalesce } : {});
}

/** Applies `fn` to every selected image. */
function updateImages(label: string, fn: (node: ImageNode) => ImageNode, coalesce?: string): void {
  updateSelection(label, (node) => (node.kind === 'image' ? fn(node) : node), coalesce ? { coalesce } : undefined);
}

/** True when `node` shows a picture or a clip. */
function hasMedia(node: ImageNode): boolean {
  return Boolean(node.src || node.video);
}

/** Removes the picture and any clip, leaving an empty frame. */
function clearMedia(node: ImageNode): ImageNode {
  const { decorative: _decorative, altKept: _kept, ...cleared } = setImageSource(setVideo(node, null), undefined);
  if (isUndescribed(cleared)) cleared.alt = '';
  return cleared;
}

/* -------------------------------------------------------------------------- */
/* Media source row                                                            */
/* -------------------------------------------------------------------------- */

interface MediaSourceRowProps {
  label: string;
  /** What the field says: the picture's name, "Mixed", or "Add image" when empty. */
  text: string;
  /** A thumbnail of the picture (not for clips). */
  thumb?: string;
  empty?: boolean;
  /** Why the field can't be used. */
  reason?: string;
  /** Tooltip of the field when it can be used. */
  tip: string;
  onPress: () => void;
  removeLabel?: string;
  onRemove?: () => void;
}

/**
 * A row naming a picture (or clip, or cover): pressing it picks a
 * replacement; the trailing button removes it or, when empty, uploads one.
 */
function MediaSourceRow({ label, text, thumb, empty = false, reason, tip, onPress, removeLabel, onRemove }: MediaSourceRowProps): ReactNode {
  const disabled = reason !== undefined;
  return (
    <Row label={label}>
      <button
        type="button"
        aria-label={empty ? `${label}: none` : `${label}: ${text}`}
        title={reason ?? (empty ? undefined : tip)}
        aria-disabled={disabled || undefined}
        onClick={disabled ? undefined : onPress}
        className={cn(
          'flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[6px] bg-chrome-field px-1.5 text-left text-[13px] text-chrome-fg outline-none hover:bg-chrome-hover focus-visible:ring-1 focus-visible:ring-chrome-accent',
          disabled && 'cursor-default text-chrome-muted hover:bg-chrome-field',
          empty && 'text-chrome-muted',
        )}
      >
        {!empty && thumb !== undefined ? (
          <span className="size-[18px] shrink-0 overflow-hidden rounded-[4px] border border-chrome-sep bg-chrome">
            {thumb ? <img alt="" src={thumb} className="size-full object-cover" /> : null}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{text}</span>
      </button>
      {empty ? (
        <IconButton label={uiText('Upload image')} icon={<Upload className="size-3.5" />} disabled={disabled} reason={reason} onClick={onPress} />
      ) : onRemove ? (
        <IconButton label={removeLabel ?? uiText('Remove')} icon={<Minus className="size-3.5" />} onClick={onRemove} />
      ) : null}
    </Row>
  );
}

/** A file-name-like alt text names the picture best. */
function looksLikeFilename(text: string): boolean {
  return /^[^\s/\\]+\.(png|jpe?g|gif|webp|svg|mp4|mov|webm)$/i.test(text.trim());
}

/** What the source row calls the picture or clip. */
function mediaName(node: ImageNode): string {
  const alt = node.alt?.trim() ?? '';
  if (looksLikeFilename(alt)) return alt;
  if (node.video?.link) return uiFormat`${VIDEO_PROVIDER_LABELS[node.video.link.provider]} video`;
  if (node.video) return uiText('Uploaded video');
  const file = node.src && !node.src.startsWith('/_blob/') ? node.src.split('/').pop() : undefined;
  if (file) return decodeURIComponent(file);
  const ext = /\.([a-z0-9]+)$/i.exec(node.src ?? '')?.[1];
  return ext ? uiFormat`${ext.toUpperCase()} image` : uiText('Image');
}

/* -------------------------------------------------------------------------- */
/* Image / video                                                               */
/* -------------------------------------------------------------------------- */

const SVG_FIT_REASON = uiText("A selected SVG image can't be cropped to fill its frame.");
const SVG_STRETCH_REASON = uiText('A selected SVG image can\u2019t be stretched.');

/** An image or video frame: its source, cover, fit, playback and alt text. */
export function ImageSection({ target }: { target: Target }): ReactNode {
  const allowed = useExportAllowed(maybeSession()?.downloads);
  const first = target.nodes[0];
  if (first?.kind === 'svg' && target.nodes.every(n => n.kind === 'svg')) {
    return (
      <Section title={uiText('Drawing')}>
        <AltTextRows node={first} path={target.paths[0]!} single={target.nodes.length === 1} />
      </Section>
    );
  }
  if (target.nodes.length === 0 || !target.nodes.every((n) => n.kind === 'image')) return null;
  const images = target.nodes as ImageNode[];
  const single = images.length === 1;
  const node = images[0]!;
  const path = target.paths[0]!;
  const video = single ? node.video : undefined;
  const isSound = Boolean(video?.src && isSoundFile(video.src));
  const empty = !images.some(hasMedia);
  const isSvg = images.some((n) => /\.svg($|\?)/i.test(n.src ?? ''));
  const noCrop = single ? cropRefusal(target.slide, path) : null;
  const fits = images.map((n) => {
    const f = n.style['object-fit'];
    return f === 'contain' ? 'contain' : f === 'fill' ? 'fill' : 'cover';
  });
  const fit = fits.every((f) => f === fits[0]) ? fits[0]! : null;
  const canFlip = images.every(canFlipPicture);
  const flips = images.map((n) => n.flip ?? 'none');
  const flipValue: 'none' | ImageFlip | null = flips.every((f) => f === flips[0]) ? flips[0]! : null;
  const hasShadow = single && !video && node.contactShadow !== undefined;
  const hasReflection = single && !video && node.reflection !== undefined;

  const onPress = (): void => {
    if (video?.link) useUi.getState().open('videoLink');
    else void chooseReplacement(path, video ? 'video' : 'image');
  };

  const download = single && allowed ? mediaDownload(node) : undefined;

  return (
    <Section
      title={isSound ? uiText('Sound') : video ? uiText('Video') : uiText('Image')}
      actions={download ? <IconButton data-download label={downloadWords(download.kind)} icon={<Download />} onClick={() => void downloadMedia(download)} /> : undefined}
    >
      <MediaSourceRow
        label={isSound ? uiText('Sound') : video ? uiText('Video') : uiText('Image')}
        text={!single ? uiText('Mixed') : empty ? uiText('Add image') : mediaName(node)}
        thumb={video || !node.src ? undefined : resolveSrc(node.src)}
        empty={empty}
        reason={single ? undefined : uiText('Select one image to replace it')}
        tip={video?.link ? uiText('Change video link') : video ? uiText('Replace the video') : uiText('Replace the image')}
        onPress={onPress}
        removeLabel={video ? uiText('Remove video') : uiText('Remove image')}
        onRemove={() => updateImages(video ? uiText('Remove video') : uiText('Remove image'), clearMedia)}
      />
      {video && !isSound ? <CoverRow node={node} path={path} video={video} /> : null}
      {(video?.link && !node.src) || isSound || targetLocked(target) ? null : (
        <Row label={uiText('Fit')}>
          <Segmented<'cover' | 'contain' | 'fill'>
            aria-label={uiText('Image fit')}
            value={fit}
            options={[
              { value: 'cover', label: uiText('Cover'), ...(isSvg ? { disabled: true, reason: SVG_FIT_REASON } : {}) },
              { value: 'contain', label: uiText('Contain') },
              { value: 'fill', label: uiText('Stretch'), ...(isSvg ? { disabled: true, reason: SVG_STRETCH_REASON } : {}) },
            ]}
            onChange={(value) =>
              updateImages(uiText('Image fit'), (n) => {
                if ((value === 'cover' || value === 'fill') && /\.svg($|\?)/i.test(n.src ?? '')) return n;
                return setImageFit(value === 'contain' ? setImageCrop(n, undefined) : n, value);
              })
            }
          />
        </Row>
      )}
      {canFlip && !targetLocked(target) ? (
        <Row label={uiText('Flip')}>
          <Segmented<'none' | ImageFlip>
            aria-label={uiText('Flip')}
            value={flipValue}
            options={[
              { value: 'none', label: uiText('None') },
              { value: 'x', label: uiText('Horizontal') },
              { value: 'y', label: uiText('Vertical') },
              { value: 'xy', label: uiText('Both') },
            ]}
            onChange={(next) =>
              updateImages(uiText('Flip'), (n) => withImageFlip(n, next === 'none' ? undefined : next))
            }
          />
        </Row>
      ) : null}
      {single && !isSound && !targetLocked(target) ? (
        <Row label={uiText('Crop')}>
          <IconButton label={uiText('Crop picture')} icon={<Crop />} disabled={!!noCrop} reason={noCrop ?? undefined} onClick={() => beginCrop(path)} />
        </Row>
      ) : null}
      {single && !video && !empty && !targetLocked(target) ? (
        <>
          <Row label={uiText('Contact shadow')}>
            <SwitchInput
              aria-label={hasShadow ? uiText('Remove contact shadow') : uiText('Contact shadow')}
              checked={hasShadow}
              onChange={(on) =>
                updateImage(path, on ? uiText('Contact shadow') : uiText('Remove contact shadow'), (n) => {
                  const copy = { ...n };
                  if (on) copy.contactShadow = 45;
                  else delete copy.contactShadow;
                  return copy;
                })
              }
            />
          </Row>
          <Row label={uiText('Reflection')}>
            <SwitchInput
              aria-label={hasReflection ? uiText('Remove reflection') : uiText('Reflection')}
              checked={hasReflection}
              onChange={(on) =>
                updateImage(path, on ? uiText('Reflection') : uiText('Remove reflection'), (n) => {
                  const copy = { ...n };
                  if (on) copy.reflection = 35;
                  else delete copy.reflection;
                  return copy;
                })
              }
            />
          </Row>
        </>
      ) : null}
      {video ? <PlaybackRows path={path} video={video} isSound={isSound} /> : null}
      <AltTextRows node={node} path={path} single={single} />
    </Section>
  );
}

function AltTextRows({ node, path, single }: { node: ImageNode | SvgNode; path: NodePath; single: boolean }): ReactNode {
  const decorable = single && canBeDecorative(node);
  const decorative = decorable && isDecorative(node);
  const remembered = node.altKept;
  const edit = (change: string | boolean) => {
    changeCurrent(uiText('Alt text'), (slide) => updateNodeAt(slide, path, (current) => {
      if (current.kind !== node.kind) return current;
      return typeof change === 'string' ? withTypedAlt(current, change) : withDecorative(current, change);
    }), typeof change === 'string' ? { coalesce: 'alt-text' } : {});
  };
  const hintId = useId();
  const boxId = useId();
  const quiet = 'm-0 min-w-0 flex-1 self-center text-[11px] leading-[15px] text-chrome-muted';
  return (
    <>
      <Row label={uiText('Alt text')}>
        {!single ? (
          <p className={quiet}>{uiText('Select one image to edit its alt text')}</p>
        ) : decorative ? (
          <p className={quiet}>
            {remembered ? <span className="block truncate">{remembered}</span> : null}
            <span id={hintId}>{uiText('Uncheck Decorative to edit')}</span>
          </p>
        ) : (
          <TextInput
            aria-label={uiText('Alt text')}
            className="min-w-0 flex-1"
            maxLength={LIMITS.alt}
            value={node.alt ?? ''}
            onChange={(event) => edit(event.target.value)}
          />
        )}
      </Row>
      {decorable ? (
        <Row label="">
          <div className="flex min-w-0 items-start gap-2 py-1">
            <span className="pt-px">
              <CheckboxInput
                id={boxId}
                checked={decorative}
                aria-describedby={decorative ? hintId : undefined}
                onChange={edit}
              />
            </span>
            <label htmlFor={boxId} className="min-w-0 cursor-default select-none">
              <span className="block text-[12px] leading-[15px] text-chrome-fg">{uiText('Decorative')}</span>
              <span className="block text-[11px] leading-[15px] text-chrome-muted">{uiText('Screen readers skip this image.')}</span>
            </label>
          </div>
        </Row>
      ) : null}
    </>
  );
}

/** The cover image of a clip: a frame, the site's thumbnail, or a custom picture. */
function CoverRow({ node, path, video }: { node: ImageNode; path: NodePath; video: VideoSpec }): ReactNode {
  const custom = video.still === 'custom';
  const name = custom ? uiText('Custom cover image') : !node.src ? uiText('None') : video.link ? uiFormat`${VIDEO_PROVIDER_LABELS[video.link.provider]} thumbnail` : uiText('Video frame');
  return (
    <MediaSourceRow
      label={uiText('Cover image')}
      text={name}
      thumb={node.src ? resolveSrc(node.src) : ''}
      tip={uiText('Set cover image')}
      onPress={() => void chooseReplacement(path, 'poster')}
      removeLabel={uiText('Reset cover image')}
      onRemove={custom ? () => void (video.link ? posterFromSite(path) : posterFromClip(path)) : undefined}
    />
  );
}

/** How a clip plays while presenting. */
function PlaybackRows({ path, video, isSound }: { path: NodePath; video: VideoSpec; isSound: boolean }): ReactNode {
  const set = (label: string, patch: Partial<VideoSpec>, coalesce?: string): void => updateImage(path, label, (n) => setVideo(n, patch), coalesce);
  const onClick = Boolean(video.startOnClick);
  const trimmed = Boolean(video.trim);
  return (
    <>
      <Row
        label={uiText('Autoplay')}
        tip={
          isSound
            ? uiText('Automatically starts the sound when its slide appears in a presentation.')
            : uiText('Automatically starts the video when it appears in a presentation.')
        }
      >
        <SwitchInput aria-label={uiText('Autoplay')} checked={!onClick} onChange={(on) => set(uiText('Video autoplay'), on ? { startOnClick: undefined } : { startOnClick: true, delay: undefined })} />
      </Row>
      <Row label={uiText('Delay')}>
        <NumberInput
          aria-label={uiText('Delay')}
          value={onClick ? null : (video.delay ?? 0)}
          unit="s"
          min={0}
          max={60}
          step={0.5}
          disabled={onClick}
          title={onClick ? uiText('A video that starts on a click has no delay.') : uiText('Seconds to wait after the slide appears before the video starts.')}
          onCommit={(v) => set(uiText('Video delay'), { delay: v ? Math.min(60, v) : undefined }, 'video-delay')}
        />
      </Row>
      {video.src ? (
        <>
          <Row label={uiText('Loop')}>
            <SwitchInput aria-label={uiText('Loop')} checked={video.loop !== false} onChange={(on) => set(uiText('Video loop'), { loop: on ? undefined : false })} />
          </Row>
          {!isSound ? (
            <Row label={uiText('Sound')}>
              <SwitchInput aria-label={uiText('Sound')} checked={Boolean(video.sound)} onChange={(on) => set(uiText('Video sound'), { sound: on || undefined })} />
            </Row>
          ) : (
            <Row label={uiText('Hide icon')}>
              <SwitchInput aria-label={uiText('Hide icon')} checked={Boolean(video.hidden)} onChange={(on) => set(uiText('Hide icon'), { hidden: on ? true : undefined })} />
            </Row>
          )}
          <Row label={uiText('Trim')}>
            <SelectInput<'full' | 'trimmed'>
              aria-label={uiText('Trim')}
              value={trimmed ? 'trimmed' : 'full'}
              options={[
                { value: 'full', label: isSound ? uiText('Whole sound') : uiText('Whole video') },
                { value: 'trimmed', label: uiText('Trimmed') },
              ]}
              onChange={(mode) =>
                set(uiText('Trim'), mode === 'full' ? { trim: undefined } : { trim: video.trim ?? { from: 0, to: 10 } })
              }
            />
          </Row>
          {trimmed && video.trim ? (
            <Row label={uiText('Start')}>
              <NumberInput
                aria-label={uiText('From')}
                label={uiText('From')}
                value={video.trim.from}
                min={0}
                max={86400}
                step={0.5}
                unit="s"
                onCommit={(v) => set(uiText('Trim'), { trim: { ...video.trim!, from: v ?? 0 } })}
              />
              <NumberInput
                aria-label={uiText('To')}
                label={uiText('To')}
                value={video.trim.to ?? null}
                placeholder={uiText('End')}
                min={0}
                max={86400}
                step={0.5}
                unit="s"
                onCommit={(v) => set(uiText('Trim'), { trim: { from: video.trim!.from, ...(v !== null ? { to: v } : {}) } })}
              />
            </Row>
          ) : null}
        </>
      ) : null}
      {video.link && videoKeepsStart(video.link.provider) ? (
        <Row label={uiText('Start at')} tip={uiText('Seconds into the video where it starts playing.')}>
          <NumberInput
            aria-label={uiText('Start at')}
            value={video.link.start ?? 0}
            unit="s"
            min={0}
            max={86_400}
            onCommit={(v) => set(uiText('Video start time'), { link: { ...video.link!, start: v ? Math.round(v) : undefined } })}
          />
        </Row>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Table                                                                       */
/* -------------------------------------------------------------------------- */

/** Applies `fn` to the single table at `path`. */
/** Changes one table on the current slide (the panel and the floating strip). */
export function updateTable(path: NodePath, label: string, fn: (table: TableNode) => TableNode): void {
  changeCurrent(label, (slide) => updateNodeAt(slide, path, (node) => (node.kind === 'table' ? fn(node) : node)));
}

/** Sets one column's width (percent of the table) on the first row's cell; null makes it auto. */
function setColumnWidth(table: TableNode, col: number, percent: number | null): TableNode {
  return {
    ...table,
    rows: table.rows.map((row, r) =>
      r === 0
        ? {
            ...row,
            cells: row.cells.map((cell, c) => {
              if (c !== col) return cell;
              const style = { ...cell.style };
              if (percent === null) delete style.width;
              else style.width = `${percent}%`;
              return { ...cell, style };
            }),
          }
        : row,
    ),
  };
}

/** A table: columns, rows, column widths and the header row. */
export function TableSection({ target }: { target: Target }): ReactNode {
  const table = target.nodes.length === 1 && target.nodes[0]!.kind === 'table' ? (target.nodes[0] as TableNode) : null;
  if (!table) return null;
  const path = target.paths[0]!;
  const rows = table.rows.length;
  const cols = tableColumns(table);
  const widths = Array.from({ length: cols }, (_, c) => {
    const width = table.rows[0]?.cells[c]?.style.width;
    const percent = width ? /^([\d.]+)%$/.exec(width) : null;
    return { value: percent ? Number(percent[1]) : null, placeholder: width && !percent ? width : uiText('auto') };
  });

  return (
    <Section title={uiText('Table')}>
      <Row label={uiText('Columns')}>
        <NumberInput aria-label={uiText('Columns')} value={cols} min={1} max={LIMITS.tableColumns} onCommit={(v) => v && v !== cols && updateTable(path, uiText('Table columns'), (t) => resizeTable(t, rows, v))} />
      </Row>
      <Row label={uiText('Rows')}>
        <NumberInput aria-label={uiText('Rows')} value={rows} min={1} max={LIMITS.tableRows} onCommit={(v) => v && v !== rows && updateTable(path, uiText('Table rows'), (t) => resizeTable(t, v, cols))} />
      </Row>
      <div className="flex flex-col gap-1 py-1 pl-4 pr-3">
        <div className="text-[12px] text-chrome-muted">{uiText('Column widths')}</div>
        <div className="grid grid-cols-2 gap-2">
          {widths.map((width, c) => (
            <NumberInput
              key={c}
              aria-label={uiFormat`Column ${c + 1} width`}
              label={uiFormat`Col ${c + 1}`}
              value={width.value}
              placeholder={width.placeholder}
              min={1}
              max={100}
              steppers={false}
              //.
              className="[&_input]:placeholder:text-chrome-fg"
              onCommit={(v) => updateTable(path, uiText('Column width'), (t) => setColumnWidth(t, c, v))}
            />
          ))}
        </div>
      </div>
      <Row label={uiText('Header row')}>
        <CheckboxInput aria-label={uiText('Header row')} checked={hasHeaderRow(table)} onChange={(on) => updateTable(path, on ? uiText('Add header row') : uiText('Remove header row'), (t) => setHeaderRow(t, on))} />
      </Row>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Embed                                                                       */
/* -------------------------------------------------------------------------- */

/** An embed: what can (not) be changed here. */
export function EmbedSection({ target }: { target: Target }): ReactNode {
  if (target.nodes.length !== 1 || target.nodes[0]!.kind !== 'embed') return null;
  return (
    <Section title={uiText('Embed')}>
      <Note>{uiText('This embed\u2019s content is written by the agent \u2014 ask the agent in chat to change it.')}</Note>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Connector                                                                   */
/* -------------------------------------------------------------------------- */

const DIRECTIONS: Record<Corner, { label: string; Icon: typeof ArrowDownRight }> = {
  tl: { label: uiText('Down-right'), Icon: ArrowDownRight },
  tr: { label: uiText('Down-left'), Icon: ArrowDownLeft },
  bl: { label: uiText('Up-right'), Icon: ArrowUpRight },
  br: { label: uiText('Up-left'), Icon: ArrowUpLeft },
};

const HEAD_OPTIONS: { value: HeadKind; label: string }[] = [
  { value: 'none', label: uiText('None') },
  { value: 'open', label: uiText('Open') },
  { value: 'filled', label: uiText('Filled') },
  { value: 'dot', label: uiText('Dot') },
  { value: 'diamond', label: uiText('Diamond') },
];

const ROUTE_OPTIONS: { value: Route; label: string }[] = [
  { value: 'straight', label: uiText('Straight') },
  { value: 'elbow', label: uiText('Elbow') },
  { value: 'hv', label: uiText('Bend: across, then down') },
  { value: 'vh', label: uiText('Bend: down, then across') },
];

/** One value when every connector agrees, else null (mixed). */
function sharedField<K extends keyof ConnectorNode>(nodes: ConnectorNode[], key: K, fallback: NonNullable<ConnectorNode[K]>): NonNullable<ConnectorNode[K]> | null {
  const values = nodes.map((n) => n[key] ?? fallback);
  return values.every((v) => v === values[0]) ? (values[0] as NonNullable<ConnectorNode[K]>) : null;
}

function setConnector(label: string, patch: Partial<ConnectorNode>): void {
  updateSelection(label, (node) => {
    if (node.kind !== 'connector') return node;
    const next = { ...node, ...patch };
    if (next.route !== 'straight') delete next.bend;
    return next;
  });
}

/** A connector: direction, arrowheads, route and dash; then its line's look. */
export function ConnectorSection({ target }: { target: Target }): ReactNode {
  const groups = useColorGroups();
  if (target.nodes.length === 0 || !target.nodes.every((n) => n.kind === 'connector')) return null;
  const nodes = target.nodes as ConnectorNode[];
  const flow = nodes.every((n) => !n.points);
  const bendField = (axis: 'along' | 'across'): number | null => {
    const values = nodes.map((n) => (n.bend?.[axis] ?? (axis === 'along' ? 0.5 : 0)) * 100);
    return values.every((n) => n === values[0]) ? Math.round(values[0]! * 10) / 10 : null;
  };
  const bend = (axis: 'along' | 'across', value: number | null): void => {
    updateSelection(uiText('Bend line'), (n) => {
      if (n.kind !== 'connector' || n.route !== 'straight') return n;
      const along = axis === 'along' ? (value ?? 50) / 100 : n.bend?.along ?? 0.5;
      const across = axis === 'across' ? (value ?? 0) / 100 : n.bend?.across ?? 0;
      return setCurve(n, connectorBend(along, across));
    });
  };
  const style = sharedStyle(target, 'border-style');
  const width = sharedStyle(target, 'border-width');
  const color = sharedStyle(target, 'color');
  const dash = style.mixed ? null : style.value === 'dashed' ? 'dashed' : 'solid';
  const setDash = (value: string): void => {
    commitCss(target, 'border-style', value === 'dashed' ? 'dashed' : '', uiText('Line style'));
  };
  return (
    <>
      <Section title={uiText('Connector')}>
        {flow && !targetLocked(target) ? (
          <Row label={uiText('Direction')}>
            <Segmented<Corner>
              aria-label={uiText('Direction')}
              value={sharedField(nodes, 'from', 'tl')}
              options={CORNERS.map((corner) => {
                const { label, Icon } = DIRECTIONS[corner];
                return { value: corner, title: label, label: <Icon className="size-4" strokeWidth={1.5} /> };
              })}
              onChange={(corner) => updateSelection(uiText('Connector direction'), (node) => {
                if (node.kind !== 'connector') return node;
                const { from: _from, ...rest } = node;
                return corner === 'tl' ? rest : { ...rest, from: corner };
              })}
            />
          </Row>
        ) : null}
        <Row label={uiText('Start')}>
          <SelectInput<HeadKind> aria-label={uiText('Start')} value={sharedField(nodes, 'headStart', 'none')} placeholder={uiText('Mixed')} options={HEAD_OPTIONS} onChange={(head) => setConnector(uiText('Arrowhead'), { headStart: head })} />
        </Row>
        <Row label={uiText('End')}>
          <SelectInput<HeadKind> aria-label={uiText('End')} value={sharedField(nodes, 'headEnd', 'none')} placeholder={uiText('Mixed')} options={HEAD_OPTIONS} onChange={(head) => setConnector(uiText('Arrowhead'), { headEnd: head })} />
        </Row>
        <Row label={uiText('Route')}>
          <SelectInput<Route> aria-label={uiText('Route')} value={sharedField(nodes, 'route', 'straight')} placeholder={uiText('Mixed')} options={ROUTE_OPTIONS} onChange={(route) => setConnector(uiText('Connector route'), { route })} />
        </Row>
        {nodes.every((n) => n.route === 'straight') ? (
          <>
            <Row label={uiText('Bend')} tip={uiText('Distance from the straight line as a percentage of its length. Set to zero to straighten it.')}>
              <NumberInput aria-label={uiText('Bend')} value={bendField('across')} unit="%" min={-1000} max={1000} onCommit={(v) => bend('across', v)} />
            </Row>
            {nodes.some((n) => n.bend) ? (
              <Row label={uiText('Along')}>
                <NumberInput aria-label={uiText('Along')} value={bendField('along')} unit="%" min={-1000} max={1000} onCommit={(v) => bend('along', v)} />
              </Row>
            ) : null}
          </>
        ) : null}
        <Row label={uiText('Style')}>
          <Segmented<'solid' | 'dashed'>
            aria-label={uiText('Style')}
            value={dash}
            options={[
              { value: 'solid', label: uiText('Solid') },
              { value: 'dashed', label: uiText('Dashed') },
            ]}
            onChange={setDash}
          />
        </Row>
      </Section>
      <Section title={uiText('Appearance')}>
        <Row label={uiText('Line')}>
          <Segmented<'none' | 'solid' | 'dashed' | 'dotted'>
            aria-label={uiText('Line')}
            value={dash}
            options={[
              { value: 'none', title: uiText('None'), label: <Ban className="size-3.5" strokeWidth={1.5} />, disabled: true, reason: uiText('A line always draws') },
              { value: 'solid', title: uiText('Solid'), label: <StrokeSolidIcon /> },
              { value: 'dashed', title: uiText('Dashed'), label: <StrokeDashedIcon /> },
              { value: 'dotted', title: uiText('Dotted'), label: <StrokeDottedIcon />, disabled: true, reason: uiText('A line is solid or dashed') },
            ]}
            onChange={setDash}
          />
        </Row>
        <ColorRow
          label={uiText('Color')}
          aria-label={uiText('Line color')}
          value={color.mixed ? null : (color.value ?? null)}
          mixed={color.mixed}
          effective={rgbaToHex(colorsAt(target.slide, target.paths[0]!).text)}
          emptyLabel={uiText('Theme default')}
          groups={groups}
          onReset={color.value ? () => commitCss(target, 'color', '', uiText('Line color')) : undefined}
          onCommit={(value) => commitCss(target, 'color', value ?? '', uiText('Line color'), 'line-color')}
        />
        <Row label={uiText('Width')}>
          <NumberInput
            aria-label={uiText('Line width')}
            value={width.mixed ? null : (Number.parseFloat(width.value ?? '') || null)}
            placeholder={width.mixed ? uiText('Mixed') : '2'}
            unit="px"
            min={1}
            max={32}
            onCommit={(v) => commitCss(target, 'border-width', v ? `${v}px` : '', uiText('Line width'), 'line-width')}
          />
        </Row>
      </Section>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Line                                                                        */
/* -------------------------------------------------------------------------- */

/** A line shape or `<hr>`: thickness and color (lines are solid). */
export function LineSection({ target }: { target: Target }): ReactNode {
  const groups = useColorGroups();
  const isLine = (n: SlideNode): boolean => n.kind === 'rule' || (n.kind === 'shape' && n.shape === 'line');
  if (target.nodes.length === 0 || !target.nodes.every(isLine)) return null;
  const shared = sharedStyle(target, 'border');
  const parsed = shared.value && !shared.mixed ? parseBorder(shared.value, 32) : null;
  const border = parsed?.ok ? parsed.value : { width: 2, style: 'solid' as const, color: '#141413' };
  const commit = (patch: Partial<typeof border>, label: string): void => {
    commitCss(target, 'border', formatBorder({ ...border, ...patch, style: 'solid' }), label, 'line');
  };
  return (
    <Section title={uiText('Line')}>
      {targetLocked(target) ? null : (
        <Row label={uiText('Thickness')}>
          <NumberInput aria-label={uiText('Thickness')} value={shared.mixed ? null : border.width} placeholder={uiText('Mixed')} unit="px" min={1} max={32} onCommit={(v) => commit({ width: v ?? 2 }, uiText('Line thickness'))} />
        </Row>
      )}
      <ColorRow label={uiText('Color')} aria-label={uiText('Line color')} value={shared.mixed ? null : border.color} mixed={shared.mixed} groups={groups} onCommit={(color) => color && commit({ color }, uiText('Line color'))} />
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Icon                                                                        */
/* -------------------------------------------------------------------------- */

/** "CheckCircle" → "Check circle". */
function iconLabel(name: IconName): string {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words[0]!.toUpperCase() + words.slice(1);
}

/** An icon: its glyph and its color. */
export function IconSection({ target }: { target: Target }): ReactNode {
  const groups = useColorGroups();
  if (target.nodes.length === 0 || !target.nodes.every((n) => n.kind === 'icon')) return null;
  const names = target.nodes.map((n) => (n.kind === 'icon' ? n.name : null));
  const glyph = names.every((n) => n === names[0]) ? names[0]! : null;
  const color = sharedStyle(target, 'color');
  const value = color.mixed ? null : (color.value ?? null);
  const effective = rgbaToHex(colorsAt(target.slide, target.paths[0]!).text);
  return (
    <Section title={uiText('Icon')}>
      <Row label={uiText('Glyph')}>
          <SelectInput<IconName>
            aria-label={uiText('Glyph')}
            value={glyph}
            placeholder={uiText('Mixed')}
            options={ICON_NAMES.map((name) => {
              const Glyph = ICON_GLYPHS[name];
              return { value: name, label: iconLabel(name), icon: <Glyph size={14} strokeWidth={1.75} /> };
            })}
            onChange={(name) => updateSelection(uiText('Icon'), (node) => (node.kind === 'icon' ? { ...node, name } : node))}
          />
        </Row>
      <ColorRow
        label={uiText('Color')}
        aria-label={uiText('Icon color')}
        value={value}
        mixed={color.mixed}
        effective={effective}
        emptyLabel={uiText('Theme default')}
        groups={groups}
        contrast={color.mixed ? null : contrastFor(target, { kind: 'icon', color: value ?? effective })}
        onReset={value ? () => commitCss(target, 'color', '', uiText('Icon color')) : undefined}
        onCommit={(next) => commitCss(target, 'color', next ?? '', uiText('Icon color'), 'icon-color')}
      />
    </Section>
  );
}
