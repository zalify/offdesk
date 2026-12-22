/**
 * The pill at the top right of the board: for editors an “Undo or redo”
 * menu and the save status (when the Shell does not draw it), the board
 * timer, the zoom menu and, for viewers, a “Read-only” badge (“Comment
 * only” for commenters) saying why.
 *
 * The zoom menu also holds going to a section, Find, the keyboard
 * shortcuts sheet and the view options: follow someone, ask everyone to
 * follow you, "Scroll to zoom", the timer chime and, on a board with
 * flowing arrows, whether they move. Single-key tool shortcuts are switched
 * at the foot of the shortcuts sheet; on a touch screen, which has no sheet
 * here, the zoom menu switches them.
 */

import { useAlone } from '../state/alone.ts';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { LIVE_MESSAGES, hasFlowingArrow } from '@openartifactsai/whiteboard-core';
import { ChevronDown, CloudOff, Loader2, Lock, MessageCircle, RotateCcw, TriangleAlert } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MAX_ZOOM, ZOOM_PRESETS, zoomPercent } from '../lib/camera.ts';
import { isApplePlatform, modKey } from '../lib/tools.ts';
import { zoomKeysDescription } from '../lib/zoom-keys.ts';
import { redo, undo } from '../services/commands.ts';
import { useShellDraws } from '../services/shell.ts';
import { fitBoard, fitSelection, goToSection, titledSections } from '../services/navigation.ts';
import { readOnlyLabel } from '@openartifactsai/editor-kit';
import { useWheelZooms, WheelZoomMenuItem } from '@openartifactsai/editor-kit/react';
import { maybeSession } from '../services/session.ts';
import { announceZoom, stopCameraGlideAloud, zoomStep, zoomTo } from '../services/viewport.ts';
import { PAGE_ZOOM_HINT, PAGE_ZOOM_LABEL, pageZoomOffered, togglePageZoom } from '../services/page-zoom.ts';
import { useBoard } from '../state/board.ts';
import { useCamera, zoomRange } from '../state/camera.ts';
import { useHistory } from '../state/history.ts';
import { usePreferences } from '../state/preferences.ts';
import { usePresence } from '../state/presence.ts';
import { useSelection } from '../state/selection.ts';
import { avatarColor, avatarInk, initialsOf } from '../lib/avatar.ts';
import { FOLLOW_MESSAGES } from '../collab/follow.ts';
import { useCollabPeers } from '../collab/peers.ts';
import { BoardTimer } from './Timer.tsx';
import { useVersionHistoryEntry } from './VersionHistory.tsx';
import { toggleVersionHistory } from '../services/version-history.ts';
import { openFindBar, openReplaceBar } from '../find/FindBar.tsx';
import { setShortcutSheet } from '../services/shortcut-sheet.ts';
import { KEYBOARD_SHORTCUTS } from '../lib/shortcut-sheet.ts';
import { useCoarsePointer } from './hooks.ts';
import { Card, ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, ChromeSubmenu, Tip } from './chrome.tsx';

/** The top-right pill. */
export function BoardPill() {
  const session = maybeSession();
  const readOnly = !(session?.canEdit ?? false);
  const corner = useShellDraws((state) => state.framed && state.draws.size > 0);
  const lockLabel = readOnlyLabel(session?.viewer.role ?? 'viewer');
  return (
    <>
      <Card role="toolbar" aria-label={uiText("Board view")} data-wb-region={corner ? 'document' : 'zoom'} className="wb-pill h-9 px-1">
        {readOnly ? null : <UndoMenu />}
        {readOnly ? null : <SaveStatus />}
        <BoardTimer />
        {corner ? null : <ZoomMenu readOnly={readOnly} />}
        {lockLabel && !corner ? <ReadOnlyBadge commenter={lockLabel === 'Comment only'} /> : null}
      </Card>
      {corner && <CornerZoom readOnly={readOnly} badge={lockLabel ? <ReadOnlyBadge commenter={lockLabel === 'Comment only'} /> : null} />}
    </>
  );
}

/** Undo and Redo, each with its key and why it is off. */
function UndoItems({ canUndo, canRedo }: { canUndo: boolean; canRedo: boolean }) {
  const mod = modKey();
  return (
    <>
      <ChromeMenuItem shortcut={`${mod}Z`} disabled={!canUndo} reason={canUndo ? undefined : uiText('Nothing to undo yet')} onSelect={undo} closeOnClick={false}>
        {uiText("Undo")}
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={`\u21e7${mod}Z`} disabled={!canRedo} reason={canRedo ? undefined : uiText('Nothing to redo')} onSelect={redo} closeOnClick={false}>
        {uiText("Redo")}
      </ChromeMenuItem>
    </>
  );
}

/** “Undo or redo”: always at hand for editors, on touch screens too, where there are no keys for it. */
function UndoMenu() {
  const canUndo = useHistory((state) => state.canUndo);
  const canRedo = useHistory((state) => state.canRedo);
  return (
    <ChromeMenu
      side="bottom"
      align="start"
      tip={{ label: uiText('Undo or redo') }}
      trigger={
        <ChromeButton className="px-1.5" aria-label={uiText("Undo or redo")} data-testid="wb-undo-menu">
          <RotateCcw className="size-4" aria-hidden="true" />
          <ChevronDown className="!size-3 text-chrome-muted" strokeWidth={2} aria-hidden="true" />
        </ChromeButton>
      }
    >
      <UndoItems canUndo={canUndo} canRedo={canRedo} />
    </ChromeMenu>
  );
}

/** What a viewer who cannot change the board sees in the bar: “Read-only” (or “Comment only”) and why. */
function ReadOnlyBadge({ commenter }: { commenter: boolean }) {
  const label = commenter ? uiText('Comment only') : uiText('Read-only');
  const reason = commenter ? uiText('You can add and reply to comments, but not change the board.') : uiText('You can view this board, but not change it.');
  return (
    <Tip label={reason}>
      <span role="status" aria-label={`${label}: ${reason}`} data-wb-read-only="" className="flex h-7 items-center gap-1 px-1.5 text-[12px] text-chrome-muted">
        {commenter ? <MessageCircle className="size-3.5" aria-hidden="true" /> : <Lock className="size-3.5" aria-hidden="true" />}
        {label}
      </span>
    </Tip>
  );
}

/** When the shell supplies document controls, keep zoom at the foot, clear of the active tool tray. */
function CornerZoom({ readOnly, badge }: { readOnly: boolean; badge: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const zoom = ref.current;
    const root = zoom?.closest('.wb-root');
    const foot = root?.querySelector('.wb-foot');
    if (!root || !foot || !zoom) return;
    const place = () => {
      const area = root.getBoundingClientRect();
      const bar = foot.getBoundingClientRect();
      const fits = area.right - bar.right >= zoom.offsetWidth + 20;
      zoom.style.bottom = (area.bottom - (fits ? bar.bottom : bar.top - 8)) + 'px';
    };
    const observer = new ResizeObserver(place);
    for (const node of [root, zoom, foot]) observer.observe(node);
    place();
    return () => observer.disconnect();
  }, []);
  return <Card ref={ref} role="toolbar" aria-label={uiText("Board zoom")} data-wb-region="zoom" className="wb-corner-zoom">
    <ZoomMenu readOnly={readOnly} corner />
    {badge}
  </Card>;
}

/** "54% ⌄": the zoom readout and its menu. */
function ZoomMenu({ readOnly, corner = false }: { readOnly: boolean; corner?: boolean }) {
  const zoom = useCamera((state) => state.camera.zoom);
  const range = zoomRange();
  const hasSelection = useSelection((state) => state.ids.length > 0);
  const empty = useBoard((state) => state.board.content.elements.length === 0);
  const canUndo = useHistory((state) => state.canUndo);
  const canRedo = useHistory((state) => state.canRedo);
  const keysOn = usePreferences((state) => state.letterKeys);
  const pageZoom = usePreferences((state) => state.pageZoom);
  const browserZooms = pageZoom && pageZoomOffered();
  const wheelZooms = useWheelZooms();
  const chime = usePreferences((state) => state.timerChime);
  const timer = useBoard((state) => state.board.content.timer !== undefined);
  const animateLines = usePreferences((state) => state.animateLines);
  const flowing = useBoard((state) => hasFlowingArrow(state.board.content.elements));
  const history = useVersionHistoryEntry();
  const touchScreen = useCoarsePointer() && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  const mod = modKey();
  const percent = zoomPercent(zoom);
  const preset = ZOOM_PRESETS.some((value) => Math.abs(value - zoom) < 1e-4);
  // ⌘0 is the board's unless the browser's own zoom has it; ⇧0 does the same with single keys on.
  const fullSizeKey = !browserZooms ? `${mod}0` : keysOn ? '⇧0' : undefined;
  return (
    <ChromeMenu
      side={corner ? 'top' : 'bottom'}
      align="end"
      tip={{ label: <ZoomTip mod={mod} wheelZooms={wheelZooms} browserZooms={browserZooms} /> }}
      trigger={
        <ChromeButton className="pl-2 pr-1.5 tabular-nums" aria-label={uiFormat`Zoom ${percent}`} aria-description={zoomKeysDescription({ apple: isApplePlatform(), singleKeys: keysOn, browserZooms })}>
          <span className="grid">
            <span className="invisible col-start-1 row-start-1" aria-hidden="true">
              100%
            </span>
            <span className="col-start-1 row-start-1 text-right">{percent}</span>
          </span>
          <ChevronDown className="!size-3 text-chrome-muted" strokeWidth={2} aria-hidden="true" />
        </ChromeButton>
      }
    >
      <ChromeMenuItem shortcut={browserZooms ? undefined : `${mod}+`} disabled={zoom >= Math.min(MAX_ZOOM, range.max) - 1e-6} onSelect={() => (stopCameraGlideAloud(), zoomStep(1), announceZoom())} closeOnClick={false}>
        {uiText("Zoom in")}
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={browserZooms ? undefined : `${mod}−`} disabled={zoom <= range.min + 1e-6} onSelect={() => (stopCameraGlideAloud(), zoomStep(-1), announceZoom())} closeOnClick={false}>
        {uiText("Zoom out")}
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={keysOn ? '⇧1' : undefined} disabled={empty} onSelect={() => (fitBoard(), announceZoom())}>
        {uiText("Fit the board")}
      </ChromeMenuItem>
      <ChromeMenuItem
        shortcut={keysOn ? '⇧2' : undefined}
        disabled={!hasSelection}
        reason={hasSelection ? undefined : uiText('Select something to zoom to it.')}
        onSelect={() => (fitSelection(), announceZoom())}
      >
        {uiText("Zoom to selection")}
      </ChromeMenuItem>
      <SectionItems />
      <ChromeMenuSeparator />
      {preset ? null : <ChromeMenuLabel>{uiText("Now")} {percent}</ChromeMenuLabel>}
      {ZOOM_PRESETS.map((value) => (
        <ChromeMenuItem key={value} checked={Math.abs(value - zoom) < 1e-4} shortcut={value === 1 ? fullSizeKey : undefined} onSelect={() => (zoomTo(value), announceZoom())}>
          {Math.round(value * 100)}%
        </ChromeMenuItem>
      ))}
      {readOnly ? null : (
        <>
          <ChromeMenuSeparator />
          <UndoItems canUndo={canUndo} canRedo={canRedo} />
        </>
      )}
      <ChromeMenuSeparator />
      <ChromeMenuItem shortcut={`${mod}F`} onSelect={openFindBar}>
        {uiText("Find")}
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={isApplePlatform() ? '\u21e7\u2318H' : 'Ctrl+H'} onSelect={openReplaceBar}>
        {uiText("Find and replace")}
      </ChromeMenuItem>
      {touchScreen ? null : (
        <ChromeMenuItem shortcut={`${mod}/`} onSelect={() => setShortcutSheet(true)}>
          {KEYBOARD_SHORTCUTS}
        </ChromeMenuItem>
      )}
      <ChromeMenuSeparator />
      <FollowItems />
      {touchScreen ? (
        <ChromeMenuItem checked={keysOn} onSelect={() => usePreferences.getState().setLetterKeys(!keysOn)}>
          {uiText("Single-key tool shortcuts")}
        </ChromeMenuItem>
      ) : null}
      {pageZoomOffered() ? (
        <ChromeMenuItem checked={pageZoom} title={PAGE_ZOOM_HINT} onSelect={togglePageZoom}>
          {PAGE_ZOOM_LABEL}
        </ChromeMenuItem>
      ) : null}
      <WheelZoomMenuItem />
      {timer ? (
        <ChromeMenuItem checked={chime} onSelect={() => usePreferences.getState().setTimerChime(!chime)}>
          {uiText("Timer chime")}
        </ChromeMenuItem>
      ) : null}
      {flowing ? (
        <ChromeMenuItem checked={animateLines} onSelect={() => usePreferences.getState().setAnimateLines(!animateLines)}>
          {uiText("Animate lines")}
        </ChromeMenuItem>
      ) : null}
      {history.shown ? (
        <>
          <ChromeMenuSeparator />
          <ChromeMenuItem checked={history.open} onSelect={() => toggleVersionHistory()}>
            {uiText("Version history")}
          </ChromeMenuItem>
        </>
      ) : null}
    </ChromeMenu>
  );
}

/** The zoom readout's tooltip: what it opens, and how the wheel zooms and pans with Scroll to zoom on or off (the keys are in its description). */
function ZoomTip({ mod, wheelZooms, browserZooms }: { mod: string; wheelZooms: boolean; browserZooms: boolean }) {
  // With the browser's zoom on, pinching and the modified wheel enlarge the page: only plain scrolling stays the board's.
  const zoomAt = wheelZooms ? (browserZooms ? uiText('Scroll') : uiText('Scroll or pinch')) : browserZooms ? undefined : uiFormat`${mod}scroll or pinch`;
  const rows: [string, string][] = [
    ...(zoomAt === undefined ? [] : [[uiText('Zoom at the pointer'), zoomAt] as [string, string]]),
    [uiText('Pan'), wheelZooms ? uiText('Drag with the right or middle button') : uiText('Scroll, or drag with the right or middle button')],
  ];
  return (
    <span className="grid gap-0.5">
      <span>{uiText("Zoom")}</span>
      {rows.map(([label, keys]) => (
        <span key={label} className="flex justify-between gap-3 text-tip-fg/70">
          <span>{label}</span>
          <span>{keys}</span>
        </span>
      ))}
    </span>
  );
}

/** Follow someone, or ask everyone to follow you. */
function FollowItems() {
  const peers = usePresence((state) => state.peers);
  const following = usePresence((state) => state.following);
  const leading = usePresence((state) => state.leading);
  // Same color as the peer's cursor, which is keyed by user rather than tab.
  const collabPeers = useCollabPeers((state) => state.peers);
  const people = [...peers.values()];
  const alone = useAlone((state) => state.alone);
  const session = maybeSession();
  // Nothing to follow or lead on a board nobody else has.
  if (!session?.room || alone) return null;
  // Only editors ask everyone to follow them, and only with someone here to follow.
  const cannotLead = !session.canEdit ? FOLLOW_MESSAGES.viewOnly : people.length === 0 && !leading ? FOLLOW_MESSAGES.alone : undefined;
  return (
    <>
      {people.length > 0 ? (
        <ChromeSubmenu label={uiText("Follow")}>
          {people.map((peer) => (
            <ChromeMenuItem
              key={peer.id}
              checked={following === peer.id}
              icon={<PeerFace color={collabPeers.get(peer.id)?.color ?? avatarColor(peer.id)} name={peer.name} />}
              onSelect={() => usePresence.getState().follow(following === peer.id ? null : peer.id)}
            >
              {peer.name}
            </ChromeMenuItem>
          ))}
        </ChromeSubmenu>
      ) : null}
      <ChromeMenuItem
        checked={leading}
        disabled={cannotLead !== undefined}
        description={cannotLead ?? (leading ? uiText('Everyone sees what you see') : undefined)}
        onSelect={() => usePresence.getState().setLeading(!leading)}
      >
        {uiText("Follow me")}
      </ChromeMenuItem>
      <ChromeMenuSeparator />
    </>
  );
}

/** “Go to section”: the board's titled sections, in reading order; nothing when it has none. */
function SectionItems() {
  const elements = useBoard((state) => state.board.content.elements);
  const sections = useMemo(() => titledSections(elements), [elements]);
  if (sections.length === 0) return null;
  return (
    <ChromeSubmenu label={uiText("Go to section")}>
      {sections.map((section) => (
        <ChromeMenuItem key={section.id} onSelect={() => goToSection(section.id)}>
          {section.text.trim()}
        </ChromeMenuItem>
      ))}
    </ChromeSubmenu>
  );
}

/** A person's initials on their color, as a menu icon. */
function PeerFace({ color, name }: { color: string; name: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full text-[8px] font-semibold" style={{ background: color, color: avatarInk(color) }}>
      {initialsOf(name)}
    </span>
  );
}

/** Save status, only when there is something to say and the Shell does not draw it. */
function SaveStatus() {
  const status = useBoard((state) => state.status);
  const pending = useBoard((state) => state.pending);
  const refusal = useBoard((state) => state.refusal);
  const saveWhy = useBoard((state) => state.saveWhy);
  const saveOverdue = useBoard((state) => state.saveOverdue);
  const shellDraws = useShellDraws((state) => state.draws.has('saved'));
  // Saving shows only after a moment, so quick saves do not flicker.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (pending === 0) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 800);
    return () => clearTimeout(timer);
  }, [pending]);

  let shown: { label: string; icon: ReactNode } | null = null;
  if (refusal) shown = { label: refusal, icon: <TriangleAlert className="size-3.5 text-danger" aria-hidden="true" /> };
  else if (status === 'cached') shown = { label: pending > 0 ? LIVE_MESSAGES.cachedEdits : LIVE_MESSAGES.cached, icon: <CloudOff className="size-3.5" aria-hidden="true" /> };
  else if (saveWhy !== null) shown = { label: saveWhy, icon: <CloudOff className="size-3.5" aria-hidden="true" /> };
  else if (saveOverdue) shown = { label: uiText('Could not save'), icon: <TriangleAlert className="size-3.5 text-danger" aria-hidden="true" /> };
  else if (status === 'offline') shown = { label: uiText('Offline: changes will save when you reconnect'), icon: <CloudOff className="size-3.5" aria-hidden="true" /> };
  else if (status === 'error') shown = { label: uiText('Could not save'), icon: <TriangleAlert className="size-3.5 text-danger" aria-hidden="true" /> };
  else if (slow && !shellDraws) shown = { label: uiText('Saving\u2026'), icon: <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> };
  if (!shown) return null;
  return (
    <Tip label={shown.label}>
      <span role="status" aria-label={shown.label} className="flex h-7 items-center gap-1.5 px-1.5 text-[13px] text-chrome-muted">
        {shown.icon}
      </span>
    </Tip>
  );
}

