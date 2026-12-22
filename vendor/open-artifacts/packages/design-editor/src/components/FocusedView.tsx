/**
 * The focused view: one artboard on its own, clickable ("Play"). Links to
 * other artboards navigate here; arrows step through the page's artboards.
 *
 * The top bar holds the way back and the artboard's title, the Export menu
 * (only without a Shell: a Shell exports from its Share panel), the preview width (Fill only) and Fill / Fit. Fill lays the artboard out
 * at the window's width (or a chosen screen width, scaled down when the
 * window is narrower); Fit shows it at its own size, scaled down to fit. The
 * last Fill / Fit choice is kept for every artboard and later visits; until
 * one is made, an artboard marked `expand: "fill"` opens in Fill, others in Fit.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { ChevronDown, ChevronLeft, Download } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { boardsOnPage, pageOf } from '@openartifactsai/design-core';
import { cn, toast } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { MAX_ZOOM, MIN_ZOOM, useView, type Camera } from '../state/view.ts';
import { SCREEN_WIDTHS, exportFormats, exportJob } from '../lib/export-formats.ts';
import { runJob } from '../services/export.ts';
import { exportScene } from '../services/shell.ts';
import { session } from '../services/session.ts';
import { fittedBoard, focusedFit, inspectBoard, storedFit, storeFit } from '../lib/focused-fit.ts';
import { BoardFrame, BoardViewport } from './BoardFrame.tsx';
import { watchBoardGestures } from '../services/board-gestures.ts';
import { viewportInput } from '../services/viewport-input.ts';
import { stepZoom, zoomAt, ZOOM_PRESETS } from '../services/viewport.ts';
import { ErrorNotice, useBoardProblems, useCanAskAgent } from './BoardErrors.tsx';
import { noticeClosed } from '../lib/board-errors.ts';
import { useExportAllowed, ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, MOD, Tip, TipGroup, useShellDraw, useWheelZooms } from '@openartifactsai/editor-kit/react';
import { isTextField, setWheelZooms } from '@openartifactsai/editor-kit';
import { watchSwipes } from '../services/swipe.ts';
import { useComments } from '../services/comments.ts';

/** Screen widths of the preview width menu (and of "PNG at a screen width"). */
const PRESETS = SCREEN_WIDTHS;

export function FocusedView({ path }: { path: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const entry = useDocument((s) => s.canvas.boards[path]);
  const canvas = useDocument((s) => s.canvas);
  const page = useView((s) => s.page);
  const focus = useView((s) => s.focus);
  // A Shell lists the exports in its Share panel; without one, this view has its own Export menu.
  const allowed = useExportAllowed(session().downloads);
  const shellExports = useShellDraw(session().shell, 'formats');
  const only = useMemo(() => [path], [path]);
  const problem = useBoardProblems(only)[0];
  const closedNotices = useView((s) => s.closedNotices);
  const canAsk = useCanAskAgent();
  // Fill or Fit: the kept choice (null until one is made), across artboards and visits.
  const [preferred, setPreferred] = useState<boolean | null>(() => storedFit());
  // The width Fill lays the page out at (null: the window's); kept across artboards.
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    setSize({ width: element.clientWidth, height: element.clientHeight });
    return () => observer.disconnect();
  }, []);

  // Step through the artboard's own page, whichever page the canvas shows.
  const boardPage = entry ? pageOf(canvas, entry) : page;
  const siblings = boardsOnPage(canvas, boardPage);
  const index = siblings.indexOf(path);
  const step = (direction: -1 | 1): void => {
    if (siblings.length < 2) return;
    focus(siblings[(index + direction + siblings.length) % siblings.length]!);
  };

  const fit = focusedFit(preferred, entry?.expand);
  const width = entry?.w ?? 0;
  const height = entry?.h ?? 0;
  // Keep inspection out of the canvas camera, the saved Fill preference and the export size.
  // A new artboard, a new layout or leaving Fit starts again at the fitted position.
  const [inspection, setInspection] = useState<Camera | null>(null);
  const preview = useMemo(() => {
    if (!fit || !width || !height || !size.width || !size.height) return null;
    const board = { width, height };
    const home = fittedBoard(board, size, MIN_ZOOM);
    // A burst of wheel events can arrive within one React frame.
    let camera = home;
    const write = (next: Camera): void => {
      camera = inspectBoard(board, size, home, next);
      setInspection(camera.zoom > home.zoom ? camera : null);
    };
    const zoom = (value: number) => write(zoomAt(camera, value, size.width / 2, size.height / 2));
    const step = (direction: -1 | 0 | 1) => zoom(direction === 0 ? 1 : stepZoom(camera.zoom, direction));
    const input = viewportInput(box, { read: () => camera, write });
    return { home, input, step, zoom };
  }, [fit, path, width, height, size]);

  useLayoutEffect(() => {
    setInspection(null);
    if (!preview || !box.current) return;
    useView.setState({ focusedZoom: preview.step });
    const stop = watchBoardGestures(box.current, preview.input);
    return () => {
      stop();
      useView.setState({ focusedZoom: null });
    };
  }, [preview]);

  // Arrow keys step through artboards when nothing inside the frame has focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (isTextField(event.target)) return;
      if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // On touch screens a sideways swipe steps too, on the backdrop or inside the
  // frame, unless a menu, dialog or comment is open. A frame that had focus
  // hands it to the next one.
  const canSwipe = (): boolean => {
    if (inspection || siblings.length < 2) return false;
    const comments = useComments.getState();
    if (comments.on || comments.draft || comments.active) return false;
    return !document.querySelector('[role="menu"], [role="listbox"], [role="dialog"]:not([data-toast]), [role="alertdialog"]:not([data-toast])');
  };
  const refocus = useRef(false);
  const swipeTo = (direction: -1 | 1): void => {
    refocus.current = document.activeElement instanceof HTMLIFrameElement && Boolean(box.current?.contains(document.activeElement));
    step(direction);
  };
  const swipeRef = useRef({ canSwipe, swipeTo });
  swipeRef.current = { canSwipe, swipeTo };
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    return watchSwipes(element, { enabled: () => swipeRef.current.canSwipe(), onSwipe: (direction) => swipeRef.current.swipeTo(direction) });
  }, []);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    box.current?.querySelector('iframe')?.focus();
  }, [path]);

  const title = entry?.title || path.replace(/^.*\//, '').replace(/\.dc\.html$/, '');
  // The frame: its layout size, on-screen scale and position.
  let frame = { width: 0, height: 0, scale: 1, left: 0, top: 0 };
  if (entry && size.width > 0) {
    if (preview) {
      const { x, y, zoom } = inspection ?? preview.home;
      frame = { width, height, scale: zoom, left: x, top: y };
    } else if (previewWidth) {
      const scale = Math.min(1, size.width / previewWidth);
      frame = { width: previewWidth, height: Math.max(1, Math.round(size.height / scale)), scale, left: (size.width - previewWidth * scale) / 2, top: 0 };
    } else {
      frame = { width: size.width, height: size.height, scale: 1, left: 0, top: 0 };
    }
  }

  const exportWidth = !fit && frame.width > 0 && frame.width !== entry?.w ? frame.width : null;
  useLayoutEffect(() => {
    useView.setState({ focusedExportWidth: exportWidth });
    return () => useView.setState({ focusedExportWidth: null });
  }, [exportWidth]);

  const navigate = (target: string): void => {
    if (useDocument.getState().canvas.boards[target]) focus(target);
    else toast.add({ title: uiText('That artboard is not on the canvas'), description: target });
  };

  return (
    <div data-focus-region="canvas" className="relative flex size-full flex-col bg-canvas">
      <TipGroup>
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-chrome-line bg-chrome px-2 text-chrome-fg">
          <Tip label={uiText("Back to canvas")} shortcut="Esc">
            <ChromeButton data-focus-landing="" square aria-label={uiText("Back to canvas")} onClick={() => focus(null)}>
              <ChevronLeft className="size-4" />
            </ChromeButton>
          </Tip>
          <h1 className="min-w-0 flex-1 truncate px-1 text-[14px] font-medium leading-5">{entry ? title : ''}</h1>
          {entry ? (
            <>
              {shellExports || !allowed ? null : <ExportMenu />}
              {preview ? (
                <InspectionMenu zoom={frame.scale} minimum={preview.home.zoom} setZoom={preview.zoom} step={preview.step} />
              ) : null}
              {!fit ? <PreviewWidthMenu value={previewWidth} onChange={setPreviewWidth} shown={frame.width} scale={frame.scale} boardWidth={entry.w} /> : null}
              <FillFit
                fit={fit}
                onChange={(next) => {
                  if (next && preview) preview.zoom(preview.home.zoom);
                  setPreferred(next);
                  storeFit(next);
                }}
              />
            </>
          ) : null}
        </header>
      </TipGroup>
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
        {!entry ? (
          <div className="flex size-full items-center justify-center text-fg-muted">{uiText("This artboard is no longer on the canvas.")}</div>
        ) : size.width > 0 ? (
          <div
            className={cn('absolute overflow-hidden bg-white', fit && 'shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_8px_32px_rgba(0,0,0,0.12)]')}
            style={{
              width: frame.width,
              height: frame.height,
              left: frame.left,
              top: frame.top,
              transform: frame.scale === 1 ? undefined : `scale(${frame.scale})`,
              transformOrigin: '0 0',
              borderRadius: fit ? entry.radius : 0,
            }}
          >
            <BoardViewport.Provider value={preview?.input ?? null}>
              <BoardFrame key={path} path={path} mode="play" width={frame.width} height={frame.height} interactive onNavigate={navigate} canSwipe={canSwipe} onSwipe={swipeTo} />
            </BoardViewport.Provider>
          </div>
        ) : null}
        {problem && !noticeClosed(closedNotices, problem) ? <ErrorNotice problem={problem} canAsk={canAsk} className="absolute inset-x-3 bottom-3" /> : null}
      </div>
    </div>
  );
}

/* --------------------------------- export --------------------------------- */

/** Without a Shell, the formats its Export tab would list, for this artboard, its page and the canvas. */
function ExportMenu() {
  // The menu follows what it exports: the preview width, and the artboards on the canvas.
  useView((s) => s.focusedExportWidth);
  useDocument((s) => s.canvas.boards);
  const scene = exportScene();
  const formats = exportFormats(scene);
  const start = async (format: string, variant: string): Promise<void> => {
    const job = exportJob(exportScene(), format, variant);
    if (!job) return;
    const outcome = await runJob(job);
    if (outcome.state === 'busy') toast.add({ title: uiText('Still exporting\u2026') });
    else if (outcome.state === 'failed') toast.add({ title: uiText('Couldn\u2019t export'), description: outcome.reason });
  };
  return (
    <ChromeMenu
      align="end"
      className="max-h-[min(80vh,720px)] w-[440px] max-w-[calc(100vw-16px)] overflow-y-auto"
      tip={{ label: uiText('Export') }}
      trigger={
        <ChromeButton square aria-label={uiText("Export")}>
          <Download className="size-4" />
        </ChromeButton>
      }
    >
      {formats.map((format, index) => (
        <Fragment key={format.format}>
          {index ? <ChromeMenuSeparator /> : null}
          <ChromeMenuLabel>{format.label}</ChromeMenuLabel>
          {(format.variants ?? []).map((variant) => (
            <ChromeMenuItem key={variant.id} title={variant.label} disabled={format.disabled || variant.disabled} onSelect={() => void start(format.format, variant.id)}>
              {variant.label}
            </ChromeMenuItem>
          ))}
        </Fragment>
      ))}
    </ChromeMenu>
  );
}

/** Zoom keeps the artboard at its design width. Fill has a layout-width menu instead. */
function InspectionMenu({ zoom, minimum, setZoom, step }: {
  zoom: number;
  minimum: number;
  setZoom(value: number): void;
  step(direction: -1 | 1): void;
}) {
  const percent = Math.round(zoom * 100);
  const scrollZoom = useWheelZooms();
  return (
    <ChromeMenu
      align="end"
      tip={{ label: uiText('Zoom') }}
      trigger={
        <ChromeButton aria-label={uiFormat`Zoom ${percent}%`} className="gap-1 tabular-nums">
          {percent}%
          <ChevronDown className="size-3.5 text-chrome-muted" />
        </ChromeButton>
      }
    >
      <ChromeMenuItem shortcut={`${MOD}+`} disabled={zoom >= MAX_ZOOM} onSelect={() => step(1)}>{uiText('Zoom in')}</ChromeMenuItem>
      <ChromeMenuItem shortcut={`${MOD}\u2212`} disabled={zoom <= minimum} onSelect={() => step(-1)}>{uiText('Zoom out')}</ChromeMenuItem>
      <ChromeMenuItem onSelect={() => setZoom(minimum)}>{uiText('Fit')}</ChromeMenuItem>
      <ChromeMenuSeparator />
      {ZOOM_PRESETS.filter((value) => value >= minimum).map((value) => (
        <ChromeMenuItem key={value} checked={Math.abs(value - zoom) < 1e-4} shortcut={value === 1 ? `${MOD}0` : undefined} onSelect={() => setZoom(value)}>
          {value * 100}%
        </ChromeMenuItem>
      ))}
      <ChromeMenuSeparator />
      <ChromeMenuItem checked={scrollZoom} description={uiText('Hold Space and drag to pan')} onSelect={() => setWheelZooms(!scrollZoom)}>
        {uiText('Scroll to zoom')}
      </ChromeMenuItem>
    </ChromeMenu>
  );
}

/* ------------------------------ preview width ------------------------------ */

/** The width Fill lays the page out at: the window's, a screen size, or the artboard's. */
function PreviewWidthMenu({ value, onChange, shown, scale, boardWidth }: { value: number | null; onChange: (width: number | null) => void; shown: number; scale: number; boardWidth: number }) {
  const readout = scale < 1 ? `${shown} px · ${Math.round(scale * 100)}%` : `${shown} px`;
  const item = (width: number, label: ReactNode) => (
    <ChromeMenuItem key={width} checked={value === width} shortcut={`${width} px`} onSelect={() => onChange(width)}>
      {label}
    </ChromeMenuItem>
  );
  return (
    <ChromeMenu
      align="end"
      className="w-[280px]"
      tip={{ label: uiText('Lay the page out at another screen width') }}
      trigger={
        <ChromeButton aria-label={uiText("Preview width")} className="min-w-[84px] gap-1 tabular-nums">
          {readout}
          <ChevronDown className="size-3.5 text-chrome-muted" />
        </ChromeButton>
      }
    >
      <ChromeMenuItem checked={value === null} description={uiText("Follows the window as you resize it")} onSelect={() => onChange(null)}>
        {uiText("Window width")}
      </ChromeMenuItem>
      <ChromeMenuSeparator />
      {PRESETS.map(([width, label]) => item(width, label))}
      {PRESETS.some(([width]) => width === boardWidth) ? null : item(boardWidth, uiText('Artboard width'))}
    </ChromeMenu>
  );
}

/* --------------------------------- fill/fit -------------------------------- */

/** Fill the window, or the artboard at its own size scaled down to fit. */
export function FillFit({ fit, onChange }: { fit: boolean; onChange: (fit: boolean) => void }) {
  const segment = (value: boolean, label: string, tip: string) => (
    <Tip label={tip}>
      <button
        type="button"
        role="radio"
        aria-checked={fit === value}
        onClick={() => onChange(value)}
        className={cn(
          'h-6 rounded-[6px] px-2.5 text-[13px] font-control leading-5 outline-none transition-colors duration-100',
          'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent',
          fit === value ? 'bg-chrome text-chrome-fg shadow-[0_0_0_0.5px_rgb(0_0_0/0.12),0_1px_2px_rgb(0_0_0/0.08)]' : 'text-chrome-muted hover:text-chrome-fg',
        )}
      >
        {label}
      </button>
    </Tip>
  );
  return (
    <div role="radiogroup" aria-label={uiText("Artboard size")} className="ml-1 flex h-7 items-center gap-0.5 rounded-[8px] bg-chrome-hover p-0.5">
      {segment(false, uiText('Fill'), uiText('Fill the window'))}
      {segment(true, uiText('Fit'), uiText('At its own size, scaled down to fit'))}
    </div>
  );
}
