/**
 * Renders one slide model to DOM at canvas size (1920×1080).
 *
 * Layering follows the format: pinned children of the section are placed
 * against the section; all flow children paint as ONE layer (the flow root,
 * which carries the section's layout declarations) at the source position of
 * the first flow child. Every element carries `data-open-artifacts-path` (its path key),
 * which is how the editor hit-tests and measures what it draws.
 *
 * The same component draws the editing stage, rail thumbnails, the presenter
 * and export captures; `RenderOptions` says which.
 */

import { uiText } from '../i18n/locale.ts';
import { LinkedCard } from './LinkedCard.tsx';
import { previewAllowed } from '../lib/cards.ts';
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  isPinned,
  isSoundFile,
  pictureFlipScale,
  readPx,
  renderChartSvg,
  scaleOutlinePath,
  toRgba,
  composite,
  contrastRatio,
  pathKey,
  unicodeMathToMathMl,
  videoEmbedUrl,
  videoThumbnailUrl,
  WORDS_LOOK_PROPERTIES,
  type ChartLabelHit,
  type ChartNode,
  type ConnectorNode,
  type IconNode,
  type ImageNode,
  type ListNode,
  type NodePath,
  type Run,
  linkPhrases,
  type ShapeNode,
  type Slide,
  type SlideNode,
  type StyleMap,
  svgDescription,
  type SvgNode,
  tableCellStyles,
  type TableNode,
  type TextBoxNode,
  type TextNode,
  type EmbedNode,
  type WordsLook,
} from '@openartifactsai/slides-core';
import { Video, Volume2 } from 'lucide-react';
import type { SceneArrival } from '../code-frames/arrival.ts';
import { CodeStage } from '../code-frames/CodeStage.tsx';
import { useDeck } from '../state/deck.ts';
import { ClipPlayButton, ClipPlayer, ClipSign, soundButtonLabel } from './clip.tsx';
import { SECTION_LAYOUT, SLIDE_CLASS, buildVariables, toReactStyle, installSlideStyles, withItemMargin } from './css.ts';
import { embedDocument, mountEmbedStill } from './embed-still.ts';
import { useDrawnConnector } from './anchors.ts';
import { useTextFit } from './fit.ts';
import { guardSmil } from '../services/motion.ts';
import { ICON_GLYPHS } from './icons.tsx';
import {
  connectorGeometry,
  connectorStroke,
  dashArray,
  diamondHeadPath,
  headWings,
  parseStroke,
  polylineData,
  connectorData,
  SHAPE_POLYGONS,
} from './geometry.ts';

/* -------------------------------------------------------------------------- */
/* Options                                                                     */
/* -------------------------------------------------------------------------- */

/** Where a slide is being drawn. */
export type RenderMode = 'edit' | 'thumb' | 'present' | 'export';

/** Where a build-animated element is in its life while presenting. */
export type BuildPhase = 'before' | 'entering' | 'shown' | 'exiting' | 'gone';

/** Build state of a slide's pinned children, keyed by child index. */
export type BuildPhases = ReadonlyMap<number, BuildPhase>;

/** How a slide is drawn. */
export interface RenderOptions {
  mode: RenderMode;
  /** Live thumbnails may wait for the viewport. Snapshots also use thumb mode, but render off screen. */
  lazyImages?: boolean;
  /** Capture embeds when an export needs a static picture. */
  captureEmbeds?: boolean;
  /** Turns an asset reference (`/_blob/…`, `project/ds/…`) into a URL. */
  resolveSrc: (src: string) => string;
  /**
   * Replaces the rendering of one node (in-place text editing). Return
   * undefined to draw the node normally.
   */
  override?: (node: SlideNode, path: NodePath) => ReactNode | undefined;
  /** Present mode: the phase of each build-animated pinned child. */
  builds?: BuildPhases;
  /** Present mode: clips started by a click (keys are path keys). */
  startedClips?: ReadonlySet<string>;
  /** Present mode: called when a click-to-start clip is clicked. */
  onStartClip?: (key: string) => void;
  /** Present mode in a show window of its own: links stay inert and embeds draw as stills. */
  showWindow?: boolean;
  /** Present mode: called when an object with `data-href` is clicked (for internal slide jumps). */
  onNavigateLink?: (href: string) => void;
  /** Edit mode: called when a user double-clicks a chart label for direct inline editing. */
  onChartLabelEdit?: (path: NodePath, hit: ChartLabelHit, rect: DOMRect, width: number, height: number) => void;
  /** Current slide id (passed to code frames). */
  slideId?: string;
  /** Optional `project/scene.js` override (used in exports/thumbnails). */
  sceneJs?: string;
  sceneArrival?: SceneArrival;
  scenePaused?: boolean;
  sceneNotes?: string;
}

const identity = (src: string): string => src;

/** Links follow when clicked: while presenting in this page. */
function linksLive(options: RenderOptions): boolean {
  return options.mode === 'present' && options.showWindow !== true;
}
const DEFAULT_OPTIONS: RenderOptions = { mode: 'edit', resolveSrc: identity };
const LiveCards = createContext(false);
const OptionsContext = createContext<RenderOptions>(DEFAULT_OPTIONS);

/** Clips that may play at once on one slide (uploaded and hosted alike). */
export const LIVE_CLIP_CAPACITY = 4;

/**
 * Hands out playback slots on one slide. A clip takes a slot before it
 * mounts its player and gives it back when it unmounts; a clip that found no
 * free slot shows its poster and tries again whenever one is given back.
 */
export interface ClipCapacity {
  take(): boolean;
  give(): void;
  onFree(listener: () => void): () => void;
}

/** A fresh capacity of `limit` slots. */
export function createClipCapacity(limit = LIVE_CLIP_CAPACITY): ClipCapacity {
  let used = 0;
  const listeners = new Set<() => void>();
  return {
    take() {
      if (used >= limit) return false;
      used++;
      return true;
    },
    give() {
      used = Math.max(0, used - 1);
      for (const listener of [...listeners]) listener();
    },
    onFree(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const ClipCapacityContext = createContext<ClipCapacity | null>(null);

/** True while this clip holds a playback slot (always true outside a capacity). */
function useClipSlot(active: boolean): boolean {
  const capacity = useContext(ClipCapacityContext);
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (!active || !capacity) return;
    let mine = false;
    const attempt = (): void => {
      if (mine || !capacity.take()) return;
      mine = true;
      setHeld(true);
    };
    attempt();
    const unsubscribe = capacity.onFree(attempt);
    return () => {
      unsubscribe();
      setHeld(false);
      if (mine) capacity.give();
    };
  }, [active, capacity]);
  return !capacity || held;
}

/** Options of the slide being drawn. */
export function useRenderOptions(): RenderOptions {
  return useContext(OptionsContext);
}

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Size of an element's content box, kept current. The ref is re-read after
 * every render, so an element mounted later (after a placeholder) or swapped
 * for another is still observed.
 */
export function useElementSize(ref: RefObject<Element | null>): { w: number; h: number } | null {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [el, setEl] = useState<Element | null>(null);
  // Runs after every render: picks up the element once it exists.
  useLayoutEffect(() => {
    if (ref.current !== el) setEl(ref.current);
  });
  useLayoutEffect(() => {
    if (!el) return;
    const read = (): void => {
      const rect = el.getBoundingClientRect();
      const box = el as HTMLElement;
      // offsetWidth is unscaled (the stage is CSS-scaled); SVG has none, fall back to the client box.
      const w = box.offsetWidth ?? (el as SVGGraphicsElement).clientWidth ?? rect.width;
      const h = box.offsetHeight ?? (el as SVGGraphicsElement).clientHeight ?? rect.height;
      setSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    read();
    // An element drawn into another window is watched by that window's observer.
    const Observer = el.ownerDocument.defaultView?.ResizeObserver ?? (typeof ResizeObserver === 'undefined' ? undefined : ResizeObserver);
    if (!Observer) return;
    const observer = new Observer(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return size;
}

/** The inline style of an `svg` element's markup: `prop:value;…`. */
function cssText(style: StyleMap): string {
  return Object.entries(style)
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
}

/** `box-shadow` layers as `drop-shadow()` filters (outer shadows only; spread is dropped). */
function dropShadows(boxShadow: string | undefined): string {
  if (!boxShadow) return '';
  const layers: string[] = [];
  for (const layer of boxShadow.split(/,(?![^(]*\))/)) {
    const text = layer.trim();
    if (!text || text.startsWith('inset')) continue;
    const lengths = text.match(/-?[\d.]+px/g) ?? [];
    const color = text.replace(/-?[\d.]+px/g, '').trim() || 'rgba(0,0,0,0.3)';
    const [x = '0px', y = '0px', blur = '0px'] = lengths;
    layers.push(`drop-shadow(${x} ${y} ${blur} ${color})`);
  }
  return layers.join(' ');
}

/** Class name of a pinned child's build state. */
function buildClass(phase: BuildPhase | undefined, node: SlideNode): string | undefined {
  const effect = node.timing && node.timing !== 'none' ? node.timing.effect : undefined;
  switch (phase) {
    case 'before':
    case 'gone':
      return 'open-artifacts-build-hidden';
    case 'entering':
      return `open-artifacts-build-in open-artifacts-fx-${effect ?? node.buildIn?.effect ?? 'fade'}`;
    case 'exiting':
      return `open-artifacts-build-out open-artifacts-fx-${effect ?? node.buildOut?.effect ?? 'fade'}`;
    default:
      return undefined;
  }
}

/** Common attributes of a rendered element. */
interface NodeFrame {
  className?: string;
  'data-open-artifacts-path': string;
  'data-open-artifacts-kind': SlideNode['kind'];
  'data-slide-anchor'?: string;
}

function frameOf(node: SlideNode, path: NodePath, className: string | undefined, phase?: BuildPhase): NodeFrame {
  const build = path.length === 1 ? buildClass(phase, node) : undefined;
  const classes = [className, build].filter(Boolean).join(' ');
  return { className: classes || undefined, 'data-open-artifacts-path': pathKey(path), 'data-open-artifacts-kind': node.kind, 'data-slide-anchor': node.kind === 'connector' ? undefined : node.id };
}

/* -------------------------------------------------------------------------- */
/* Rich text                                                                   */
/* -------------------------------------------------------------------------- */

/** Draws runs: marks as inline elements, UnicodeMath as MathML, `\n` as line breaks. */
export function RunsView({ runs, linkable }: { runs: readonly Run[]; linkable: boolean }): ReactNode {
  const out: ReactNode[] = linkPhrases(runs).map(({ href, runs }, index) => {
    const phrase = runs.map((run, part) => {
      const marks = run.marks;
      if (marks?.math) {
        const ml = unicodeMathToMathMl(run.text);
        let content: ReactNode = (
          <span data-words="math" data-math-source={run.text} style={marks.look ? wordsStyle(marks.look) : undefined} dangerouslySetInnerHTML={{ __html: ml }} />
        );
        if (marks.color) content = <span style={{ color: marks.color }}>{content}</span>;
        return <RunFragment key={part}>{content}</RunFragment>;
      }
      const lines = run.text.split('\n');
      let content: ReactNode = lines.flatMap((line, j) => (j === 0 ? [line] : [<br key={`br${j}`} />, line]));
      if (marks?.look) content = <span data-words="" style={wordsStyle(marks.look)}>{content}</span>;
      if (marks?.color || marks?.regular) content = <span style={{ color: marks.color, fontWeight: marks.regular && !marks.b ? 400 : undefined }}>{content}</span>;
      if (marks?.sup) content = <sup>{content}</sup>;
      else if (marks?.sub) content = <sub>{content}</sub>;
      if (marks?.u) content = <u>{content}</u>;
      if (marks?.i) content = <i>{content}</i>;
      if (marks?.b) content = <b>{content}</b>;
      return <RunFragment key={part}>{content}</RunFragment>;
    });
    if (!href) return <RunFragment key={index}>{phrase}</RunFragment>;
    return linkable ? (
      <a key={index} href={href} target={href.startsWith('mailto:') ? undefined : '_blank'} rel={href.startsWith('mailto:') ? undefined : 'noopener noreferrer'}>{phrase}</a>
    ) : (
      // Off the presenter a link only shows: neither a click nor a middle click follows it.
      <a key={index} href={href} onClick={(e) => e.preventDefault()} onAuxClick={(e) => e.preventDefault()} tabIndex={-1}>{phrase}</a>
    );
  });
  // A trailing line break needs something after it to show the empty line.
  const last = runs[runs.length - 1];
  if (last && last.text.endsWith('\n')) out.push(<br key="tail" />);
  if (runs.length === 0 || (runs.length === 1 && runs[0]!.text === '')) out.push(<br key="empty" />);
  return out;
}

/** The React style of a `<span data-words>`'s look. */
function wordsStyle(look: WordsLook): CSSProperties {
  const style: Record<string, string> = {};
  for (const property of WORDS_LOOK_PROPERTIES) {
    const value = look[property];
    if (value) style[property.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }
  return style;
}

function RunFragment({ children }: { children: ReactNode }): ReactNode {
  return children;
}

/* -------------------------------------------------------------------------- */
/* Node renderers                                                              */
/* -------------------------------------------------------------------------- */

interface NodeProps<N extends SlideNode = SlideNode> {
  node: N;
  path: NodePath;
}

/** Splits runs into logical lines at `\n`, keeping all inline marks intact. */
function splitRunsByLine(runs: readonly Run[]): Run[][] {
  const lines: Run[][] = [[]];
  for (const run of runs) {
    if (run.marks?.math || !run.text.includes('\n')) {
      lines[lines.length - 1]!.push(run);
      continue;
    }
    const parts = run.text.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) lines.push([]);
      if (part) lines[lines.length - 1]!.push({ ...run, text: part });
    });
  }
  return lines;
}

/** Renders one line's runs with tab-stop spacing when `data-tabs` is configured. */
function TabbedLineRuns({ runs, tabs, linkable }: { runs: readonly Run[]; tabs: readonly { at: number; to?: 'r' | 'c' | 'd' }[]; linkable: boolean }): ReactNode {
  const columns: Run[][] = [[]];
  for (const run of runs) {
    if (run.marks?.math || !run.text.includes('\t')) {
      columns[columns.length - 1]!.push(run);
      continue;
    }
    const parts = run.text.split('\t');
    parts.forEach((part, idx) => {
      if (idx > 0) columns.push([]);
      if (part) columns[columns.length - 1]!.push({ ...run, text: part });
    });
  }
  if (columns.length === 1) return <RunsView runs={runs} linkable={linkable} />;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'baseline', width: '100%' }}>
      {columns.map((col, idx) => {
        const stop = idx > 0 ? tabs[idx - 1] : undefined;
        const prev = idx > 1 ? tabs[idx - 2]?.at ?? 0 : 0;
        const gap = stop ? Math.max(16, stop.at - prev) : 48;
        const align = stop?.to === 'r' ? 'right' : stop?.to === 'c' ? 'center' : 'left';
        return (
          <span
            key={idx}
            style={
              idx === 0
                ? { flexShrink: 0 }
                : { display: 'inline-block', minWidth: `${gap}px`, textAlign: align, paddingLeft: '0.5em' }
            }
          >
            <RunsView runs={col} linkable={linkable} />
          </span>
        );
      })}
    </span>
  );
}

function lineMarkerGlyph(type: string, index: number, start?: number): string {
  const n = (start ?? 1) + index;
  switch (type) {
    case 'disc':
      return '\u2022';
    case 'circle':
      return '\u25e6';
    case 'square':
      return '\u25aa';
    case 'decimal':
      return `${n}.`;
    case 'decimal-paren':
      return `${n})`;
    case 'lower-alpha':
      return `${String.fromCharCode(97 + ((n - 1) % 26))}.`;
    case 'upper-alpha':
      return `${String.fromCharCode(65 + ((n - 1) % 26))}.`;
    case 'lower-alpha-parens':
      return `(${String.fromCharCode(97 + ((n - 1) % 26))})`;
    case 'lower-roman':
      return `${n}.`;
    default:
      return type.length <= 2 ? type : '\u2022';
  }
}

function TextView({ node, path, label }: NodeProps<TextNode> & { label?: boolean }): ReactNode {
  const ref = useRef<HTMLElement>(null);
  const options = useRenderOptions();
  useTextFit(ref, node.fit, [node]);
  const Tag = node.tag;
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc });
  if (node.fit === 'grow') style.flexShrink = 0;
  if (node.columns) {
    style.columnCount = node.columns.count;
    style.columnGap = `${node.columns.gap}px`;
  }
  const clickLink = linksLive(options) && node.link
    ? (e: React.MouseEvent) => {
        e.stopPropagation();
        options.onNavigateLink?.(node.link!);
      }
    : undefined;
  if (clickLink) style.cursor = 'pointer';
  const live = linksLive(options);
  const hasLineLayout = Boolean(node.lineSpaces?.length || node.lineLooks?.length || node.tabs?.length);
  const body = hasLineLayout ? (
    splitRunsByLine(node.runs).map((lineRuns, idx) => {
      const look = node.lineLooks?.[idx] ?? undefined;
      const gapBefore = idx > 0 && node.lineSpaces?.length ? (node.lineSpaces[idx - 1] ?? node.lineSpaces[node.lineSpaces.length - 1]) : undefined;
      const lineStyle: CSSProperties = {
        display: 'block',
        ...(gapBefore !== undefined ? { marginTop: `${gapBefore}px` } : {}),
        ...(look?.align ? { textAlign: look.align } : {}),
        ...(look?.shift !== undefined ? { paddingLeft: `${look.shift}px` } : {}),
        ...(look?.end !== undefined ? { paddingRight: `${look.end}px` } : {}),
        ...(look?.first !== undefined ? { textIndent: `${look.first}px` } : {}),
        ...(look?.line !== undefined ? { lineHeight: String(look.line) } : {}),
      };
      const markerStyle: CSSProperties | undefined = look?.type
        ? {
            display: 'inline-block',
            marginRight: `${look.font?.gap ?? 12}px`,
            ...(look.color ? { color: look.color } : {}),
            ...(look.font?.size ? { fontSize: `${look.font.size}px` } : {}),
            ...(look.font?.face ? { fontFamily: look.font.face } : {}),
          }
        : undefined;
      return (
        <span key={idx} data-open-artifacts-line={idx} style={lineStyle}>
          {look?.type ? <span aria-hidden style={markerStyle}>{lineMarkerGlyph(look.type, idx, look.start)}</span> : null}
          {node.tabs?.length ? (
            <TabbedLineRuns runs={lineRuns} tabs={node.tabs} linkable={live} />
          ) : (
            <RunsView runs={lineRuns} linkable={live} />
          )}
        </span>
      );
    })
  ) : (
    <RunsView runs={node.runs} linkable={live} />
  );
  return (
    <Tag ref={ref as RefObject<HTMLHeadingElement>} {...(label ? { className: 'open-artifacts-text' } : frameOf(node, path, 'open-artifacts-text', options.builds?.get(path[0]!)))} lang={node.lang} dir={node.dir} style={style} onClick={clickLink}>
      {body}
    </Tag>
  );
}

function ListView({ node, path, inBox, label }: NodeProps<ListNode> & { inBox?: boolean; label?: boolean }): ReactNode {
  const ref = useRef<HTMLElement>(null);
  const options = useRenderOptions();
  useTextFit(ref, inBox ? 'none' : node.fit, [node]);
  const Tag = node.tag;
  const style = withItemMargin(toReactStyle(node.style, { resolveUrl: options.resolveSrc }), node.itemMargin);
  if (node.fit === 'grow') style.flexShrink = 0;
  return (
    <Tag ref={ref as RefObject<never>} {...(label ? { className: 'open-artifacts-list' } : frameOf(node, path, 'open-artifacts-list', options.builds?.get(path[0]!)))} lang={node.lang} style={style} start={node.start} reversed={node.reversed}>
      {listLevel(node, 0, 0, linksLive(options)).nodes}
    </Tag>
  );
}

/**
 * Items from `start` on that sit at `level` or deeper, as `<li>`s with their
 * deeper items nested in a list of the same tag. A skipped level is a
 * markerless item holding the deeper list.
 */
function listLevel(list: ListNode, start: number, level: number, linkable: boolean, offset = 0): { nodes: ReactNode[]; next: number } {
  const { items } = list;
  const Tag = list.levelTags?.[level + 1] ?? list.tag;
  const look = withItemMargin(toReactStyle(list.levels?.[level + 1] ?? {}), list.levelMargins?.[level + 1] ?? list.itemMargin);
  const color = list.markerColors?.[level];
  const marker = color ? { '--open-artifacts-marker': color } as CSSProperties : undefined;
  const nodes: ReactNode[] = [];
  let i = start;
  while (i < items.length) {
    const at = items[i]!.level ?? 0;
    if (at < level) break;
    if (at > level) {
      const inner = listLevel(list, i, level + 1, linkable, offset);
      nodes.push(
        <li key={`skip-${i}`} style={{ listStyleType: 'none', marginTop: 0, marginBottom: 0 }}>
          <Tag style={look}>{inner.nodes}</Tag>
        </li>,
      );
      i = inner.next;
      continue;
    }
    const key = i;
    const runs = items[i]!.runs;
    i++;
    let nested: ReactNode = null;
    if (i < items.length && (items[i]!.level ?? 0) > level) {
      const inner = listLevel(list, i, level + 1, linkable, offset);
      nested = <Tag style={look}>{inner.nodes}</Tag>;
      i = inner.next;
    }
    nodes.push(
      <li key={key} data-open-artifacts-item={offset + key} style={marker}>
        <RunsView runs={runs} linkable={linkable} />
        {nested}
      </li>,
    );
  }
  return { nodes, next: i };
}

function TextBoxView({ node, path }: NodeProps<TextBoxNode>): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const options = useRenderOptions();
  useTextFit(ref, node.fit, [node]);
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc }) as CSSProperties & Record<string, string | number>;
  if (node.indent !== undefined) style['--open-artifacts-indent'] = `${node.indent}px`;
  if (node.fit === 'grow') style.flexShrink = 0;
  // Items are numbered across the box's lists, as comments count them.
  let items = 0;
  const firstItem = node.blocks.map((block) => {
    const first = items;
    if (block.kind === 'list') items += block.items.length;
    return first;
  });
  return (
    <div ref={ref} {...frameOf(node, path, 'open-artifacts-textbox', options.builds?.get(path[0]!))} lang={node.lang} dir={node.dir} style={style}>
      {node.blocks.map((block, i) => {
        const blockStyle = toReactStyle(block.style);
        if (block.kind === 'text') {
          const Tag = block.tag;
          return (
            <Tag key={i} data-open-artifacts-block={i} style={blockStyle}>
              <RunsView runs={block.runs} linkable={linksLive(options)} />
            </Tag>
          );
        }
        const Tag = block.tag;
        return (
          <Tag key={i} data-open-artifacts-block={i} style={blockStyle}>
            {listLevel(block, 0, 0, linksLive(options), firstItem[i]!).nodes}
          </Tag>
        );
      })}
    </div>
  );
}

function BoxView({ node, path }: NodeProps<Extract<SlideNode, { kind: 'box' }>>): ReactNode {
  const options = useRenderOptions();
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc });
  const live = useContext(LiveCards);
  const body = node.children.map((child, i) => <NodeView key={i} node={child} path={[...path, i]} />);
  const card = node.artifact;
  return (
    <div {...frameOf(node, path, node.group ? 'open-artifacts-box open-artifacts-group' : 'open-artifacts-box', options.builds?.get(path[0]!))} style={style}>
      {card && (options.mode === 'edit' || options.mode === 'present') ? (
        <LinkedCard card={card} path={path} presenting={options.mode === 'present'} allowFrame={live && path.length === 1 && node.style.position === 'absolute'}>
          {body}
        </LinkedCard>
      ) : body}
    </div>
  );
}

/** The `<img>` inside an image frame, placed by its crop (3- or 4-value), flip, or object-fit. */
function pictureStyle(node: ImageNode): CSSProperties {
  const fit = node.style['object-fit'] ?? 'cover';
  const flipScale = pictureFlipScale(node.flip);
  const flipCss: CSSProperties = flipScale ? { transform: `scale(${flipScale})` } : {};
  if (node.crop) {
    const { zoom, down, x, y } = node.crop;
    const zy = down ?? zoom;
    return {
      position: 'absolute',
      width: `${zoom * 100}%`,
      height: `${zy * 100}%`,
      left: `${(1 - zoom) * x}%`,
      top: `${(1 - zy) * y}%`,
      objectFit: down !== undefined ? 'fill' : 'cover',
      objectPosition: `${x}% ${y}%`,
      ...flipCss,
    };
  }
  return {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: fit as CSSProperties['objectFit'],
    objectPosition: '50% 50%',
    ...flipCss,
  };
}

function ImageView({ node, path }: NodeProps<ImageNode>): ReactNode {
  const options = useRenderOptions();
  const style = toReactStyle(node.style, { omit: new Set(['object-fit']), resolveUrl: options.resolveSrc });
  const sized = Boolean(node.style.height || node.style['aspect-ratio'] || node.style.flex || node.style['flex-grow'] || (node.style.top && node.style.bottom));
  const frame = frameOf(node, path, 'open-artifacts-img', options.builds?.get(path[0]!));
  const src = node.src ? options.resolveSrc(node.src) : undefined;
  const key = pathKey(path);
  const isAudio = isSoundFile(node.video?.src);
  if (node.outline) {
    style.clipPath = `path("${scaleOutlinePath(node.outline, readPx(node.style.width) ?? 100, readPx(node.style.height) ?? 100)}")`;
  }
  if (node.contactShadow && !node.video) {
    const a = Math.min(0.65, (node.contactShadow / 100) * 0.55);
    const spread = Math.round(6 + (node.contactShadow / 100) * 18);
    style.boxShadow = [style.boxShadow, `0 ${Math.round(spread * 0.8)}px ${spread * 2}px -${Math.round(spread * 0.5)}px rgba(0,0,0,${a.toFixed(2)})`].filter(Boolean).join(', ');
  }
  if (node.reflection && !node.video) {
    const opacity = (node.reflection / 100) * 0.65;
    (style as Record<string, unknown>).WebkitBoxReflect = `below 4px linear-gradient(transparent 40%, rgba(0,0,0,${opacity.toFixed(2)}))`;
  }
  const clickLink = linksLive(options) && node.link && !node.video
    ? (e: React.MouseEvent) => {
        e.stopPropagation();
        options.onNavigateLink?.(node.link!);
      }
    : undefined;
  if (clickLink) style.cursor = 'pointer';
  let media: ReactNode;
  if (node.video && options.mode === 'present') {
    media = <ClipView node={node} clipKey={key} poster={src} />;
  } else if (isAudio) {
    media = (
      <span className="open-artifacts-clip-play" aria-hidden>
        <span className="open-artifacts-clip-button" style={{ opacity: node.video?.hidden && options.mode === 'present' ? 0 : 1 }}>
          <Volume2 />
        </span>
      </span>
    );
  } else if (src) {
    media = <img loading={options.lazyImages ? 'lazy' : undefined} src={src} alt={node.alt ?? ''} draggable={false} style={sized ? pictureStyle(node) : { width: '100%', height: 'auto', position: 'static', ...(node.flip ? { transform: `scale(${pictureFlipScale(node.flip)})` } : {}) }} />;
  } else if (node.video?.link) {
    const thumb = videoThumbnailUrl(node.video.link);
    media = thumb ? <img src={thumb} alt={node.alt ?? ''} draggable={false} style={pictureStyle(node)} /> : <MediaPlaceholder video />;
  } else if ((options.mode === 'edit' || options.mode === 'thumb') && !style.background && !style.backgroundColor && !style.backgroundImage) {
    media = <MediaPlaceholder video={Boolean(node.video)} />;
  }
  if (!sized && !style.height && !src) style.height = isAudio ? 64 : 240;
  return (
    <div {...frame} style={style} role={node.alt ? (node.video && options.mode === 'present' ? 'group' : 'img') : undefined} aria-label={node.alt || undefined} onClick={clickLink}>
      {media}
      {/* A video reads as one in the editor and in thumbnails: a play sign over its poster. */}
      {node.video && !isAudio && (options.mode === 'edit' || options.mode === 'thumb') ? <ClipSign small={options.mode === 'thumb'} /> : null}
    </div>
  );
}

/** A visible stand-in for an empty picture or video frame while editing. */
function MediaPlaceholder({ video }: { video?: boolean }): ReactNode {
  return <span className="open-artifacts-media-empty">{video && <Video size={64} strokeWidth={1.5} />}</span>;
}

/**
 * A clip while presenting. An uploaded clip plays in place with its controls (after its delay, or once clicked when
 * it waits for a click). A hosted video shows its poster and the play button, and loads the provider's player,
 * playing, once clicked.
 */
function ClipView({ node, clipKey, poster }: { node: ImageNode; clipKey: string; poster?: string }): ReactNode {
  const options = useRenderOptions();
  const video = node.video!;
  const [clicked, setClicked] = useState(false);
  const started = clicked || Boolean(options.startedClips?.has(clipKey));
  const waiting = (video.startOnClick || Boolean(video.link)) && !started;
  const [delayed, setDelayed] = useState(Boolean(video.delay) && !video.startOnClick && !video.link);
  useEffect(() => {
    if (!delayed || !video.delay) return;
    const timer = setTimeout(() => setDelayed(false), video.delay * 1000);
    return () => clearTimeout(timer);
  }, [delayed, video.delay]);
  // A clip past its wait still needs a free slot: it shows its poster until one opens.
  const slot = useClipSlot(!waiting && !delayed);
  const still = poster ?? (video.link ? videoThumbnailUrl(video.link) ?? undefined : undefined);
  if (waiting || delayed || !slot) {
    return (
      <>
        {still ? <img src={still} alt="" style={pictureStyle(node)} /> : null}
        {waiting ? (
          <ClipPlayButton
            label={isSoundFile(video.src) ? soundButtonLabel(true, node.alt) : undefined}
            waiting
            onPlay={() => {
              setClicked(true);
              options.onStartClip?.(clipKey);
            }}
          />
        ) : null}
      </>
    );
  }
  if (video.src) {
    return (
      <ClipPlayer
        src={options.resolveSrc(video.src)}
        poster={poster}
        sound={Boolean(video.sound)}
        loop={video.loop !== false}
        audio={isSoundFile(video.src)}
        alt={node.alt}
        hidden={Boolean(video.hidden)}
        trim={video.trim}
        style={pictureStyle(node)}
      />
    );
  }
  const url = video.link ? videoEmbedUrl(video.link, typeof location === 'undefined' ? undefined : location.origin) : null;
  if (!url) return null;
  return (
    <iframe
      src={autoplayUrl(url)}
      title={node.alt || uiText('Video')}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      // The provider needs the page's origin to play an embed (YouTube refuses one with no Referer); the page's own
      // policy sends none across origins. The path, which holds the page's token, still stays here.
      referrerPolicy="strict-origin-when-cross-origin"
      sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
    />
  );
}

/** A player URL that starts playing as it loads (the viewer has just clicked play). */
function autoplayUrl(url: string): string {
  if (/[?&#]autoplay=1\b/.test(url)) return url;
  const hash = url.indexOf('#');
  const [base, fragment] = hash < 0 ? [url, ''] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes('?') ? '&' : '?'}autoplay=1${fragment}`;
}

function TableView({ node, path }: NodeProps<TableNode>): ReactNode {
  const styles = tableCellStyles(node);
  const ref = useRef<HTMLDivElement>(null);
  const options = useRenderOptions();
  useTextFit(ref, node.fit, [node]);
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc });
  if (node.fit === 'grow') style.flexShrink = 0;
  return (
    <div ref={ref} {...frameOf(node, path, 'open-artifacts-tablebox', options.builds?.get(path[0]!))} style={style}>
      <table className="open-artifacts-table" data-cells={node.ownCells ? '' : undefined}>
        {node.colWidths?.length ? (
          <colgroup>
            {node.colWidths.map((w, i) => (
              <col key={i} style={{ width: w }} />
            ))}
          </colgroup>
        ) : null}
        <tbody>
          {node.rows.map((row, r) => {
            const rowStyle = toReactStyle(row.style);
            if (row.height) rowStyle.height = row.height;
            return (
              <tr key={r} style={rowStyle}>
                {row.cells.map((cell, c) => {
                  if (cell.covered) return null;
                  const Cell = cell.tag;
                  return (
                    <Cell
                      key={c}
                      colSpan={cell.colspan && cell.colspan > 1 ? cell.colspan : undefined}
                      rowSpan={cell.rowspan && cell.rowspan > 1 ? cell.rowspan : undefined}
                      data-open-artifacts-cell={`${r}:${c}`}
                      style={toReactStyle(styles(r, c))}
                    >
                      <RunsView runs={cell.runs} linkable={linksLive(options)} />
                    </Cell>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SvgView({ node, path }: NodeProps<SvgNode>): ReactNode {
  const options = useRenderOptions();
  const frame = frameOf(node, path, 'open-artifacts-svg', options.builds?.get(path[0]!));
  const html = useMemo(() => {
    const anchor = node.id ? ` data-slide-anchor="${node.id}"` : '';
    const attrs = `${anchor} data-open-artifacts-path="${frame['data-open-artifacts-path']}" data-open-artifacts-kind="svg"${frame.className ? ` class="${frame.className}"` : ''} style="${cssText(node.style).replace(/"/g, '&quot;')}"`;
    // SMIL plays only when presenting, with motion allowed and nothing flashing.
    const play = options.mode === 'present' && !(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    return guardSmil(node.markup, play).replace(/^<svg/i, () => `<svg${attrs}${svgDescription(node, true)}`);
  }, [node, frame['data-open-artifacts-path'], frame.className, options.mode]);
  return <span className="open-artifacts-contents" dangerouslySetInnerHTML={{ __html: html }} />;
}

const Backdrop = createContext<string | undefined>(undefined);

const INSETS: Partial<Record<ShapeNode['shape'], string>> = {
  diamond: '22%', ellipse: '14%',
  'arrow-left': '25% 4% 25% 20%', 'arrow-right': '25% 20% 25% 4%',
  'arrow-up': '20% 25% 4%', 'arrow-down': '4% 25% 20%',
};

/** Derive readable ink at paint time, including transparent shapes. */
export function shapeInk(fill?: string, background?: string): string {
  const paper = toRgba('#fff')!;
  const dark = toRgba('#000')!;
  const under = composite(toRgba(background ?? '') ?? paper, paper);
  const top = toRgba(fill ?? '');
  const surface = top ? composite(top, under) : under;
  return contrastRatio(paper, surface) >= contrastRatio(dark, surface) ? '#fff' : '#000';
}

function ShapeView({ node, path, editor }: NodeProps<ShapeNode> & { editor?: ReactNode }): ReactNode {
  const options = useRenderOptions();
  const frame = frameOf(node, path, 'open-artifacts-shape', options.builds?.get(path[0]!));
  const shape = node.shape;
  const background = useContext(Backdrop);
  const label = node.label;
  const content = editor ?? (label?.kind === 'text' ? <TextView node={label} path={path} label /> :
    label?.kind === 'list' ? <ListView node={label} path={path} label /> : null);
  const insetCss = node.textInset
    ? `${node.textInset.top}% ${node.textInset.right}% ${node.textInset.bottom}% ${node.textInset.left}%`
    : INSETS[shape] ?? '6%';
  const words = content ? (
    <div data-shape-label style={{ position: 'absolute', inset: insetCss, display: 'flex', justifyContent: 'center', flexDirection: 'column', color: shapeInk(node.style.background, background) }}>
      {content}
    </div>
  ) : null;
  const clickLink = linksLive(options) && node.link
    ? (e: React.MouseEvent) => {
        e.stopPropagation();
        options.onNavigateLink?.(node.link!);
      }
    : undefined;
  if (!node.outline && (shape === 'rect' || shape === 'rounded' || shape === 'ellipse')) {
    const style = toReactStyle(node.style);
    if (shape === 'ellipse') style.borderRadius = '50%';
    else if (shape === 'rounded' && !node.style['border-radius']) style.borderRadius = 24;
    if (words) style.position ??= 'relative';
    if (clickLink) style.cursor = 'pointer';
    return <div {...frame} aria-label={node.ariaLabel} style={style} onClick={clickLink}>{words}</div>;
  }
  const stroke = parseStroke(node.style.border);
  const filters = [node.style.filter, dropShadows(node.style['box-shadow'])].filter(Boolean).join(' ');
  const style = toReactStyle(node.style, { omit: new Set(['background', 'border', 'border-radius', 'box-shadow', 'filter']) });
  if (filters) style.filter = filters;
  style.overflow = 'visible';
  if (clickLink) style.cursor = 'pointer';
  if (shape === 'line' && !node.outline) {
    const color = stroke?.color ?? node.style.background ?? 'currentColor';
    const width = stroke?.width ?? 2;
    return (
      <svg {...frame} aria-label={node.ariaLabel} style={style} viewBox="0 0 100 100" preserveAspectRatio="none" onClick={clickLink}>
        <line x1="0" y1="50" x2="100" y2="50" stroke={color} strokeWidth={width} vectorEffect="non-scaling-stroke" strokeDasharray={dashArray(stroke?.line, width, node.dash)} strokeLinecap="round" />
      </svg>
    );
  }
  const glyph = (
    <svg {...(words ? { 'data-shape-face': '' } : frame)} aria-label={!words ? node.ariaLabel : undefined} style={words ? { position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible' } : style} viewBox="0 0 100 100" preserveAspectRatio="none" onClick={!words ? clickLink : undefined}>
      {node.outline ? (
        <path
          d={node.outline}
          fill={node.style.background ?? 'none'}
          stroke={stroke?.color}
          strokeWidth={stroke?.width}
          strokeDasharray={stroke ? dashArray(stroke.line, stroke.width, node.dash) : undefined}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ) : (
        <polygon
          points={SHAPE_POLYGONS[shape] ?? ''}
          fill={node.style.background ?? 'none'}
          stroke={stroke?.color}
          strokeWidth={stroke?.width}
          strokeDasharray={stroke ? dashArray(stroke.line, stroke.width, node.dash) : undefined}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {node.shades?.map((s, i) => (
        <path
          key={`sh-${i}`}
          d={s.path}
          fill={s.alpha >= 0 ? `rgba(255,255,255,${Math.min(1, s.alpha)})` : `rgba(0,0,0,${Math.min(1, -s.alpha)})`}
        />
      ))}
      {node.lines?.map((d, i) => (
        <path
          key={`ln-${i}`}
          d={d}
          fill="none"
          stroke={stroke?.color ?? 'currentColor'}
          strokeWidth={stroke?.width ?? 1}
          strokeDasharray={stroke ? dashArray(stroke.line, stroke.width, node.dash) : undefined}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
  if (!words) return glyph;
  style.position ??= 'relative';
  return <div {...frame} aria-label={node.ariaLabel} style={style} onClick={clickLink}>{glyph}{words}</div>;
}

function IconView({ node, path }: NodeProps<IconNode>): ReactNode {
  const options = useRenderOptions();
  const Glyph = ICON_GLYPHS[node.name];
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc });
  if (!node.style.width) style.width = 64;
  if (!node.style.height) style.height = 64;
  return (
    <div {...frameOf(node, path, 'open-artifacts-icon', options.builds?.get(path[0]!))} style={style}>
      <Glyph width="100%" height="100%" strokeWidth={2} aria-hidden />
    </div>
  );
}

function ConnectorView({ node, path }: NodeProps<ConnectorNode>): ReactNode {
  const options = useRenderOptions();
  const ref = useRef<SVGSVGElement>(null);
  const size = useElementSize(ref);
  const pinned = node.points !== undefined;
  const stroke = connectorStroke(node);
  const color = node.style.color ?? 'currentColor';
  const style: CSSProperties = pinned
    ? { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }
    : { ...toReactStyle(node.style, { omit: new Set(['color', 'border-width', 'border-style']) }), display: 'block', overflow: 'visible' };
  if (!pinned && !node.style.width && !node.style.flex && !node.style['flex-grow']) style.width = 96;
  if (!pinned && !node.style.height) style.height = 2 * Math.max(4, Math.ceil(2.2 * stroke) + 1);
  if (node.style.opacity) style.opacity = Number(node.style.opacity);
  const w = size?.w ?? 0;
  const h = size?.h ?? 0;
  const drawn = useDrawnConnector(ref, node, w, h);
  const geometry = w > 0 || h > 0 || pinned ? connectorGeometry(drawn, w, h) : null;
  return (
    <svg ref={ref} {...frameOf(node, path, 'open-artifacts-connector', options.builds?.get(path[0]!))} style={style} viewBox={`0 0 ${Math.max(w, 1)} ${Math.max(h, 1)}`} preserveAspectRatio="none">
      {geometry ? (
        <>
          <path d={connectorData(geometry)} fill="none" stroke="transparent" strokeWidth={Math.max(16, stroke + 12)} style={{ pointerEvents: options.mode === 'edit' ? 'stroke' : 'none' }} />
          <path
            d={connectorData(geometry, stroke)}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dashArray(node.style['border-style'], stroke, node.dash)}
          />
          {geometry.heads.map((head, i) => {
            if (head.kind === 'dot') {
              const r = stroke * 2.1 * (node.headSize?.width ?? 1);
              return <circle key={i} cx={head.tip[0]} cy={head.tip[1]} r={r} fill={color} />;
            }
            if (head.kind === 'diamond') {
              return <path key={i} d={diamondHeadPath(head, stroke, node.headSize)} fill={color} />;
            }
            const [a, b] = headWings(head, stroke, node.headSize);
            const d = polylineData([a, head.tip, b]);
            return head.kind === 'open' ? (
              <path key={i} d={d} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <path key={i} d={`${d} Z`} fill={color} />
            );
          })}
        </>
      ) : null}
    </svg>
  );
}

function ChartView({ node, path }: NodeProps<ChartNode>): ReactNode {
  const options = useRenderOptions();
  const ref = useRef<HTMLDivElement>(null);
  const size = useElementSize(ref);
  const frame = frameOf(node, path, 'open-artifacts-chart', options.builds?.get(path[0]!));
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc });
  const w = size?.w || readPx(node.style.width) || 720;
  const h = size?.h || readPx(node.style.height) || 440;
  const rendered = useMemo(
    () =>
      renderChartSvg(node.chart, {
        width: w,
        height: h,
        fontFamily: node.style['font-family'],
        ink: node.style.color,
      }),
    [node.chart, w, h, node.style['font-family'], node.style.color],
  );
  const onDoubleClick =
    options.mode === 'edit' && options.onChartLabelEdit
      ? (e: React.MouseEvent<HTMLDivElement>) => {
          const el = ref.current;
          if (!el) return;
          const rect = el.getBoundingClientRect();
          const sx = w / (rect.width || 1);
          const sy = h / (rect.height || 1);
          const cx = (e.clientX - rect.left) * sx;
          const cy = (e.clientY - rect.top) * sy;
          const hit = rendered.hits.find((b) => cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h);
          if (hit) {
            e.stopPropagation();
            options.onChartLabelEdit!(path, hit, rect, w, h);
          }
        }
      : undefined;
  return (
    <div
      ref={ref}
      {...frame}
      style={style}
      role="img"
      aria-label={node.chart.title || uiText('Chart')}
      onDoubleClick={onDoubleClick}
      dangerouslySetInnerHTML={{ __html: rendered.svg }}
    />
  );
}

function EmbedView({ node, path }: NodeProps<EmbedNode>): ReactNode {
  const options = useRenderOptions();
  const storeSceneJs = useDeck((s) => s.sceneJs);
  const frame = frameOf(node, path, 'open-artifacts-embed', options.builds?.get(path[0]!));
  const style = toReactStyle(node.style);
  const holder = useRef<HTMLDivElement>(null);
  const still = options.mode === 'thumb' || options.mode === 'export' || options.showWindow === true;
  const capture = options.mode === 'thumb' || options.captureEmbeds === true || options.showWindow === true;
  useLayoutEffect(() => {
    if (!node.scene && capture && holder.current) return mountEmbedStill(holder.current, node);
  }, [capture, node]);
  if (node.scene) {
    return (
      <CodeStage
        node={node}
        slideId={options.slideId ?? ''}
        sceneJs={options.sceneJs ?? storeSceneJs}
        arrival={options.sceneArrival}
        paused={options.scenePaused}
        notes={options.sceneNotes}
        mode={options.showWindow ? 'thumb' : options.mode}
        style={style}
        frameProps={frame}
      />
    );
  }
  if (still) {
    return <div ref={holder} {...frame} style={style} className={`${frame.className ?? ''} open-artifacts-embed-still`} />;
  }
  return (
    <iframe
      {...frame}
      title={node.ariaLabel || uiText('Embedded page')}
      sandbox="allow-scripts"
      srcDoc={embedDocument(node.html)}
      style={{ ...style, pointerEvents: 'none' }}
      tabIndex={-1}
    />
  );
}

function RuleView({ node, path }: NodeProps<Extract<SlideNode, { kind: 'rule' }>>): ReactNode {
  const options = useRenderOptions();
  return <hr {...frameOf(node, path, 'open-artifacts-rule', options.builds?.get(path[0]!))} style={toReactStyle(node.style)} />;
}

/** Draws any node (or the editor's override of it). */
export const NodeView = memo(function NodeView({ node, path }: NodeProps): ReactNode {
  const options = useRenderOptions();
  const replaced = options.override?.(node, path);
  if (replaced !== undefined) return node.kind === 'shape' ? <ShapeView node={node} path={path} editor={replaced} /> : replaced;
  switch (node.kind) {
    case 'text':
      return <TextView node={node} path={path} />;
    case 'list':
      return <ListView node={node} path={path} />;
    case 'textbox':
      return <TextBoxView node={node} path={path} />;
    case 'box':
      return <BoxView node={node} path={path} />;
    case 'image':
      return <ImageView node={node} path={path} />;
    case 'table':
      return <TableView node={node} path={path} />;
    case 'svg':
      return <SvgView node={node} path={path} />;
    case 'shape':
      return <ShapeView node={node} path={path} />;
    case 'icon':
      return <IconView node={node} path={path} />;
    case 'connector':
      return <ConnectorView node={node} path={path} />;
    case 'chart':
      return <ChartView node={node} path={path} />;
    case 'embed':
      return <EmbedView node={node} path={path} />;
    case 'rule':
      return <RuleView node={node} path={path} />;
  }
});

/* -------------------------------------------------------------------------- */
/* Slide                                                                       */
/* -------------------------------------------------------------------------- */

/** Props of {@link SlideView}. */
export interface SlideViewProps {
  slide: Slide;
  options?: RenderOptions;
  className?: string;
  style?: CSSProperties;
  /** Receives the slide's root element. */
  rootRef?: RefObject<HTMLDivElement | null>;
}

/** Path key of the flow root (the section's flow layer). */
export const FLOW_ROOT_KEY = 'flow';

/** Draws one slide at canvas size. */
export const SlideView = memo(function SlideView({ slide, options = DEFAULT_OPTIONS, className, style, rootRef }: SlideViewProps): ReactNode {
  installSlideStyles();
  // One pool of playback slots per presented slide (a new slide starts empty).
  const capacity = useMemo(() => (options.mode === 'present' ? createClipCapacity() : null), [options.mode, slide.id]);
  const sectionStyle = toReactStyle(slide.style, { omit: SECTION_LAYOUT, resolveUrl: options.resolveSrc });
  const flowStyle = toReactStyle(slide.style, { only: SECTION_LAYOUT });
  const firstFlow = slide.children.findIndex((child) => !isPinned(child));
  const flowChildren: ReactNode[] = [];
  slide.children.forEach((child, i) => {
    if (!isPinned(child)) flowChildren.push(<NodeView key={i} node={child} path={[i]} />);
  });
  const layers: ReactNode[] = [];
  slide.children.forEach((child, i) => {
    if (isPinned(child)) {
      const node = options.builds && child.timing && child.timing !== 'none'
        ? { ...child, style: { ...child.style, ...buildVariables(child.timing) } }
        : child;
      layers.push(<NodeView key={i} node={node} path={[i]} />);
    } else if (i === firstFlow) {
      layers.push(
        <div key={FLOW_ROOT_KEY} className="open-artifacts-flow" data-open-artifacts-path={FLOW_ROOT_KEY} style={flowStyle}>
          {flowChildren}
        </div>,
      );
    }
  });
  const slideOptions = useMemo<RenderOptions>(
    () => ({ ...options, slideId: slide.id, sceneNotes: slide.notes }),
    [options, slide.id, slide.notes],
  );
  return (
    <OptionsContext.Provider value={slideOptions}>
      <ClipCapacityContext.Provider value={capacity}>
        <div ref={rootRef} className={[SLIDE_CLASS, className].filter(Boolean).join(' ')} data-open-artifacts-slide={slide.id} data-open-artifacts-mode={options.mode} lang={slide.lang} dir={slide.dir} style={{ ...sectionStyle, ...style }}>
          <LiveCards.Provider value={!options.showWindow && previewAllowed(slide)}>
            <Backdrop.Provider value={slide.style.background}>{layers}</Backdrop.Provider>
          </LiveCards.Provider>
        </div>
      </ClipCapacityContext.Provider>
    </OptionsContext.Provider>
  );
});
