import { create } from 'zustand';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { announce, followerCount, FOLLOW_LOOP_GRACE_MS } from '@openartifactsai/editor-kit';
import type { ChromeReport } from '@openartifactsai/runtime';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { inField } from '../app/comment-targets.ts';
import { usePeople, followPeople } from '../drafts/people.ts';
import { hasOpenOverlay } from '../edit/marks.tsx';
import { onViewInput } from '../page/tabs.ts';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { maybeSession } from '../services/session.ts';
import { onShellCommand, setShellReport, useShellDraws } from '../services/shell.ts';
import { accept, decline, invite, leave, offTour, prompt, reconcile, visitors, type Tour, type Visitor } from './visitors.ts';
import { watchPositions } from './positions.ts';

interface DashboardRoom {
  tabs: Visitor[];
  self: string;
  canLead: boolean;
  tour: Tour;
  count: number;
  follow(id: string | null): void;
  lead(on: boolean): void;
  dismiss(): void;
}

const empty: DashboardRoom = {
  tabs: [], self: '', canLead: false, tour: offTour(), count: 0,
  follow() {}, lead() {}, dismiss() {},
};

export const useRoom = create<DashboardRoom>()(() => empty);

function hasFocusElsewhere(): boolean {
  return hasOpenOverlay() || inField(document.activeElement);
}

export function enterRoom(root: HTMLElement, canLead: boolean): () => void {
  const session = maybeSession();
  if (!session?.room) return () => {};
  const self = session.peerId;
  const events = new AbortController();
  const { signal } = events;
  const read = () => useRoom.getState().tour;
  const positions = watchPositions(root, session.room, read);
  let deadline = 0;
  let reported = '';

  function display(tour: Tour, tabs = useRoom.getState().tabs): void {
    const old = read();
    const count = followerCount(tabs, self);
    useRoom.setState({ tabs, tour, count });
    const { guide, leading } = tour;
    const report: Partial<ChromeReport> = {
      peers: tabs.map(peer => ({
        key: peer.id, color: peer.color, name: peer.name,
        self: peer.viewer === session!.viewer.id,
        followsYou: peer.follows === self,
      })),
      following: guide?.id ?? null,
      leading: canLead ? !!leading : undefined,
    };
    const text = JSON.stringify(report);
    if (text !== reported) {
      reported = text;
      setShellReport(report);
    }
    const inShell = useShellDraws.getState().draws.has('peers');
    if (guide && old.guide?.id !== guide.id && !inShell) announce(uiFormat`Following ${guide.name}. Press Escape to stop.`);
    if (old.guide && !guide && !leading) {
      if (tabs.some(tab => tab.viewer === old.guide?.viewer)) announce(uiFormat`Stopped following ${old.guide.name}.`);
      else if (!inShell) announce(uiText('The person you were following left.'));
    }
    if (!!old.leading !== !!leading) announce(leading ? uiText('You asked everyone to follow.') : uiText('Follow me is off.'));
    const invitation = prompt(tour);
    if (invitation && invitation.leading !== prompt(old)?.leading) announce(uiFormat`${invitation.name} asked everyone to follow.`);
    window.clearTimeout(deadline);
    if (guide?.follows === self) deadline = window.setTimeout(sync, Math.max(1, tour.started + FOLLOW_LOOP_GRACE_MS + 1 - Date.now()));
    positions.update();
  }

  function sync(): void {
    const tabs = visitors(usePeople.getState().peers, self);
    display(reconcile(read(), tabs, self, hasFocusElsewhere(), Date.now()), tabs);
  }

  function follow(id: string | null): void {
    if (!id) return display(leave(read()));
    const tabs = useRoom.getState().tabs;
    const picked = tabs.find(tab => tab.id === id);
    if (!picked) return;
    const visible = picked.hidden && !picked.leading && tabs.find(tab => tab.viewer === picked.viewer && !tab.hidden);
    display(accept(read(), visible || picked, Date.now()));
  }

  function lead(on: boolean): void {
    if (canLead && !!read().leading !== on) display(invite(read(), on, Date.now()));
  }

  useRoom.setState({ ...empty, self, canLead, follow, lead, dismiss: () => display(decline(read())) });
  const stops = [
    followPeople(),
    usePeople.subscribe(sync),
    onShellCommand(command => {
      if (command.cmd === 'follow') follow(command.key);
      if (command.cmd === 'lead') lead(command.on);
    }),
    useAgentActivity.subscribe(({ place }, previous) => {
      if (place && place.n !== previous.place?.n && read().guide) follow(null);
    }),
  ];
  onViewInput(signal, event => {
    if (!read().guide || (event.target instanceof Element && event.target.closest('[data-tour]'))) return;
    if (event instanceof KeyboardEvent && event.key === 'Escape') return;
    follow(null);
  });
  window.addEventListener('keydown', event => {
    if (!read().guide || event.key !== 'Escape' || event.repeat || isComposingKey(event) || event.defaultPrevented) return;
    // The selected person keeps focus until the closed menu finishes fading out.
    const leaving = document.activeElement?.closest('[role="menu"][data-closed] [data-tour="choose"]');
    if (!leaving && hasFocusElsewhere()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    follow(null);
  }, { capture: true, signal });
  sync();
  return () => {
    events.abort();
    window.clearTimeout(deadline);
    stops.reverse().forEach(stop => stop());
    positions.dispose();
    useRoom.setState(empty);
    setShellReport({ peers: undefined, following: undefined, leading: undefined });
  };
}
