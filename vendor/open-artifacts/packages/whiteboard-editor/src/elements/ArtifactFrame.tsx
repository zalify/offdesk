import { uiText } from '../i18n/locale.ts';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Cable, Maximize2, X } from 'lucide-react';
import { isElementLocked, type LinkElement } from '@openartifactsai/whiteboard-core';
import { connectAskScale, connectionOverlay, CONNECTED_WORDS_MIN_WIDTH } from '../lib/link-connection.ts';
import { canEditBoard } from '../services/actions.ts';
import { connectLink, declineLink, listenForPagePort } from '../services/link-connection.ts';
import { cardSource, useLinkInfo } from '../services/linked-artifacts.ts';
import { useBoardRecovery } from '../services/load-recovery.ts';
import { maybeSession } from '../services/session.ts';
import { useLinkConnections } from '../state/link-connections.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { focusBoardHome } from './embed-control.ts';
import { elementDomId } from './item.tsx';

/** The words over a shown page that can read the board. */
const CONNECT_WORDS = {
  ask: () => uiText('Let this artifact read and change this page. It can save or send what it reads, so people outside this board may see it.'),
  connect: () => uiText('Connect to board'),
  notNow: () => uiText('Not now'),
  connected: () => uiText('Connected to this board'),
};

/** The surrounding board owns pointer gestures until the person enters the frame. */
export function ArtifactFrame({ item }: { item: LinkElement }) {
  const info = useLinkInfo(item.href);
  const paused = useBoardRecovery(s => s.paused);
  const selected = useSelection(s => s.ids.length === 1 && s.ids[0] === item.id);
  const comments = useTool(s => s.commentMode);
  const asked = useLinkConnections(s => s.asked.has(item.id));
  const declined = useLinkConnections(s => s.declined.has(item.id));
  const [entered, enter] = useState<string>();
  const frame = useRef<HTMLIFrameElement>(null);
  const source = cardSource(item, info, maybeSession()?.shell, canEditBoard() && !isElementLocked(item));
  const current = !paused && !comments && !!source && source.url === entered && selected;
  const connected = item.preview?.page === true;
  const live = useRef({ connected, current });
  live.current = { connected, current };
  const port = useRef<ReturnType<typeof listenForPagePort>>(undefined);
  useEffect(() => {
    if (!current) enter(undefined);
    else frame.current?.focus({ preventScroll: true });
  }, [current]);
  const url = source?.url;
  useEffect(() => {
    if (url === undefined) return;
    const listening = listenForPagePort(item.id, () => live.current.connected, {
      frame: () => frame.current,
      entered: () => live.current.current,
      leave: () => {
        enter(undefined);
        focusBoardHome();
      },
    });
    port.current = listening;
    return () => {
      listening.stop();
      if (port.current === listening) port.current = undefined;
    };
  }, [item.id, url]);
  useEffect(() => port.current?.refresh(), [connected]);
  if (paused || !source || !info) return <div className="wb-linked-fallback">{paused ? uiText('Preview paused') : uiText('Open link to view this artifact')}</div>;
  const label = current ? uiText('Return to board') : source.editing ? uiText('Edit in page') : uiText('View in page');
  const overlay = connectionOverlay({ connected, asked, canEdit: canEditBoard(), locked: isElementLocked(item), declined });
  const width = item.preview?.w ?? 0;
  const backToCard = (): void => document.getElementById(elementDomId(item.id))?.focus({ preventScroll: true });
  return (
    <div className="wb-linked-preview" data-entered={current || undefined}>
      <iframe
        ref={frame} key={source.url} title={info.title} src={source.url} loading="lazy" referrerPolicy="no-referrer"
        tabIndex={current ? 0 : -1} inert={!current} aria-hidden={!current}
      />
      {overlay === 'ask' && (
        <div className="wb-connect-ask" data-no-pan="" data-wb-chrome="" onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
          <div style={{ zoom: connectAskScale(item.preview?.w ?? 0, item.preview?.h ?? 0) } as CSSProperties}>
            <p>{CONNECT_WORDS.ask()}</p>
            <span className="wb-connect-ask-buttons">
              <button type="button" data-wb-connect-not-now="" tabIndex={-1} onClick={() => { backToCard(); declineLink(item.id); }}>{CONNECT_WORDS.notNow()}</button>
              <button type="button" data-wb-connect="" data-primary="" tabIndex={-1} onClick={() => { backToCard(); connectLink(item.id, true); }}>{CONNECT_WORDS.connect()}</button>
            </span>
          </div>
        </div>
      )}
      {overlay === 'connected' && (
        <div className="wb-connected" data-wb-connected="" title={width < CONNECTED_WORDS_MIN_WIDTH ? CONNECT_WORDS.connected() : undefined}
          aria-label={width < CONNECTED_WORDS_MIN_WIDTH ? CONNECT_WORDS.connected() : undefined} role={width < CONNECTED_WORDS_MIN_WIDTH ? 'img' : undefined}>
          <Cable size={14} aria-hidden="true" />
          {width < CONNECTED_WORDS_MIN_WIDTH ? null : <span>{CONNECT_WORDS.connected()}</span>}
        </div>
      )}
      <button type="button" aria-label={label} disabled={comments} data-no-pan="" data-wb-chrome="" data-wb-enter-page=""
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation();
          if (current) {
            enter(undefined);
            focusBoardHome();
          } else {
            useSelection.getState().select([item.id]);
            enter(source.url);
          }
        }}>
        {current ? <X size={16} /> : <Maximize2 size={16} />}
        {label}
      </button>
    </div>
  );
}
