import { uiText } from '../i18n/locale.ts';
import { useRef } from 'react';
import { ARTIFACT_FRAME, elementLayoutBox, isElementLocked, placeResizedLink, type LinkElement } from '@openartifactsai/whiteboard-core';
import { canEditBoard, editElements } from '../services/actions.ts';
import { LOCKED_MESSAGE } from '../services/announce.ts';
import { offersConnection, withConnection } from '../lib/link-connection.ts';
import { connectLink } from '../services/link-connection.ts';
import { cardSource, useLinkInfo } from '../services/linked-artifacts.ts';
import { visibleArea } from '../services/room.ts';
import { maybeSession } from '../services/session.ts';
import { currentMeasures } from '../state/measures.ts';
import { useLinkConnections } from '../state/link-connections.ts';
import { ChromeButton, Tip, type ChromeSide } from './chrome.tsx';

/** Types shown in a page without an edit mode there: a film, and a plain page. */
const NO_EDITS_IN_PAGE = new Set(['motion', 'page']);

/** Types whose page lets people change its words in place with a double-click. */
const WORDS_IN_PLACE = new Set(['slides', 'whiteboard', 'design']);

/** What the edits switch says: whether people can edit the page here, and how. */
function editsTip(editable: boolean, type: string | undefined): string {
  if (!editable) return uiText('View only here');
  return type !== undefined && WORDS_IN_PLACE.has(type) ? uiText('People with edit access can double-click text here to change it.') : uiText('People with edit access can edit it here.');
}

/** What the connect switch says when the page is connected, and when it is not. */
const CONNECTED_TIP = (): string => uiText('This artifact can read and change this page. It can save or send what it reads, so people outside this board may see it.');
const CONNECT_TIP = (): string => uiText('Let this artifact read and change this page. It can save or send what it reads, so people outside this board may see it.');

/** Toggling the face preserves its size for the next toggle and keeps its destination. */
export function ArtifactCardControls({ link, side }: { link: LinkElement; side: ChromeSide }) {
  const info = useLinkInfo(link.href);
  const asked = useLinkConnections(s => s.asked.has(link.id));
  const declined = useLinkConnections(s => s.declined.has(link.id));
  const last = useRef<LinkElement['preview']>(undefined);
  const active = link.preview;
  const canShow = cardSource(link, info, maybeSession()?.shell, canEditBoard());
  if (!canShow && !active) return null;
  const locked = isElementLocked(link);
  const change = (preview: LinkElement['preview']): void => {
    if (!canEditBoard() || locked) return;
    // Showing the page again never connects it again by itself.
    if (active) last.current = withConnection(active, false);
    const measures = currentMeasures();
    editElements((elements) => {
      const before = elements.find((item) => item.id === link.id);
      const box = before && elementLayoutBox(before, measures);
      const next = elements.map((item) => {
        if (item.id !== link.id || item.type !== 'link' || item.href !== link.href || isElementLocked(item)) return item;
        const { preview: _, ...card } = item;
        return preview ? { ...card, preview } : card;
      });
      // A card that grew into its page, or shrank back, moves clear of what it would now cover.
      return box === undefined ? next : placeResizedLink(next, link.id, box, visibleArea(), measures);
    }, { label: uiText('Change link view') });
  };
  const label = active ? uiText('Show as card') : uiText('Show in page');
  const connected = active?.page === true;
  const connects = active !== undefined && canShow !== undefined && offersConnection(link, info?.type, asked, declined);
  return (
    <>
      <Tip side={side} label={locked ? LOCKED_MESSAGE : active ? label : uiText('Show this artifact in the page?')}>
        <ChromeButton data-wb-card-switch="" disabled={locked} onClick={() => change(active ? undefined : last.current ?? ARTIFACT_FRAME)}>
          {label}
        </ChromeButton>
      </Tip>
      {active && canShow && info?.type !== undefined && !NO_EDITS_IN_PAGE.has(info.type) && (
        <Tip side={side} label={locked ? LOCKED_MESSAGE : editsTip(active.editable === true, info?.type)}>
          <ChromeButton data-wb-card-edit="" disabled={locked} aria-pressed={active.editable} pressed={active.editable}
            onClick={() => change({ ...active, editable: !active.editable })}>
            {uiText("Allow edits")}
          </ChromeButton>
        </Tip>
      )}
      {connects && (
        <Tip side={side} label={locked ? LOCKED_MESSAGE : connected ? CONNECTED_TIP() : CONNECT_TIP()}>
          <ChromeButton data-wb-card-connect="" disabled={locked} aria-pressed={connected} pressed={connected}
            onClick={() => connectLink(link.id, !connected)}>
            {uiText('Connect to board')}
          </ChromeButton>
        </Tip>
      )}
    </>
  );
}
