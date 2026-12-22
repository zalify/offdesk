import { readDashboardPosition, type DashboardPosition } from '@openartifactsai/data-core';
import { allowAutoFollow, followsBack, peerViews } from '@openartifactsai/editor-kit';
import { CHROME_PEER_KEY } from '@openartifactsai/protocol';
import type { Peer } from '@openartifactsai/runtime';

export interface Visitor extends DashboardPosition {
  id: string;
  viewer: string;
  kind: 'person';
  name: string;
  color: string;
}

export function visitors(peers: readonly Peer[], self: string): Visitor[] {
  const viewers = new Map(peers.map(peer => [peer.id, peer.state.viewer]));
  return peerViews(peers, self, 'data', value => readDashboardPosition(value)).flatMap(({ id, name, kind, color, state }) => {
    if (!state || kind !== 'person' || !CHROME_PEER_KEY.test(id)) return [];
    const viewer = viewers.get(id);
    return [{ id, name, kind, color, viewer: typeof viewer === 'string' && viewer ? viewer : id, ...state }];
  });
}

export interface Tour {
  guide: Visitor | null;
  started: number;
  byRequest: boolean;
  leading: number;
  request: Visitor | null;
  declined: boolean;
  pause: ReadonlySet<string>;
  auto: ReadonlyMap<string, number[]>;
}

export function offTour(): Tour {
  return { guide: null, started: 0, byRequest: false, leading: 0, request: null, declined: false, pause: new Set(), auto: new Map() };
}

export function accept(tour: Tour, guide: Visitor, now: number): Tour {
  const pause = new Set(tour.pause);
  const auto = new Map(tour.auto);
  pause.delete(guide.viewer);
  auto.delete(guide.viewer);
  return { ...tour, guide, started: now, byRequest: !!guide.leading, leading: 0, pause, auto, declined: false };
}

export function leave(tour: Tour): Tour {
  if (!tour.guide) return tour;
  const pause = tour.byRequest ? new Set(tour.pause).add(tour.guide.viewer) : tour.pause;
  return { ...tour, guide: null, byRequest: false, pause };
}

export function invite(tour: Tour, on: boolean, now: number): Tour {
  if (!on) return { ...tour, leading: 0 };
  return { ...tour, guide: null, byRequest: false, leading: Math.max(now, (tour.request?.leading ?? 0) + 1), pause: new Set() };
}

export function decline(tour: Tour): Tour {
  if (!tour.request) return tour;
  return { ...tour, declined: true, pause: new Set(tour.pause).add(tour.request.viewer) };
}

export function prompt(tour: Tour): Visitor | null {
  return tour.leading || tour.guide || tour.declined ? null : tour.request;
}

function wins(candidate: Visitor, serial: number, id: string): boolean {
  return !!candidate.leading && (candidate.leading > serial || (candidate.leading === serial && candidate.id > id));
}

function currentTab(guide: Visitor, tabs: readonly Visitor[], byRequest: boolean): Visitor | null {
  const tab = tabs.find(item => item.id === guide.id);
  if (byRequest) return tab?.leading ? tab : null;
  if (tab && !tab.hidden) return tab;
  return tabs.find(item => item.viewer === guide.viewer && !item.hidden) ?? tab ?? null;
}

/** A new invitation is handled once. Repeated position updates cannot steal focus after a refusal. */
export function reconcile(tour: Tour, tabs: readonly Visitor[], self: string, busy: boolean, now: number): Tour {
  const request = tabs.reduce<Visitor | null>((best, item) => wins(item, best?.leading ?? 0, best?.id ?? '') ? item : best, null);
  const fresh = request?.id !== tour.request?.id || request?.leading !== tour.request?.leading;
  const leading = request && wins(request, tour.leading, self) ? 0 : tour.leading;
  const next = { ...tour, leading, request, declined: !fresh && tour.declined };
  if (fresh && request && !leading) {
    if (tour.guide?.id === request.id) next.byRequest = true;
    else if (!busy && !tour.pause.has(request.viewer)) {
      const rate = allowAutoFollow(tour.auto.get(request.viewer) ?? [], now);
      if (rate.allowed) {
        next.auto = new Map(tour.auto).set(request.viewer, rate.times);
        return { ...next, guide: request, started: now, byRequest: true };
      }
    }
  }
  if (!tour.guide) return next;
  const current = currentTab(tour.guide, tabs, next.byRequest);
  if (current && !followsBack(current, self, tour.started, now)) return { ...next, guide: current };
  return { ...next, guide: null, byRequest: false };
}
