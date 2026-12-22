import { uiText } from '../i18n/locale.ts';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { formatConjunctionList } from '../data/util.ts';
import type { Peer } from '@openartifactsai/runtime';
import { maybeSession } from '../services/session.ts';

interface PeopleState {
  peers: readonly Peer[];
}

/** The people present on the artifact, for naming who made a draft or a version. */
export const usePeople = create<PeopleState>()(() => ({ peers: [] }));

let users = 0;
let stopPeers: () => void = () => {};

/** Follows the room's peers while anything needs names; returns a stop function. */
export function followPeople(): () => void {
  users += 1;
  if (users === 1) {
    const room = maybeSession()?.room ?? null;
    if (room !== null) {
      let waiting = true;
      const unsubscribe = room.onPeers((peers) => {
        waiting = false;
        usePeople.setState({ peers });
      });
      void room.peers().then((peers) => {
        if (waiting) usePeople.setState({ peers });
      }, () => {});
      stopPeers = () => {
        waiting = false;
        unsubscribe();
        usePeople.setState({ peers: [] });
      };
    }
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    users -= 1;
    if (users === 0) {
      stopPeers();
      stopPeers = () => {};
    }
  };
}

/** The name of the person `id`, or "" when no one present goes by it. */
export function nameOfPerson(id: string, peers: readonly Peer[] = usePeople.getState().peers): string {
  if (id === '') return '';
  const viewer = maybeSession()?.viewer;
  if (viewer !== undefined && viewer.id === id) return viewer.name;
  const peer = peers.find((item) => item.kind === 'person' && (item.id === id || item.state['viewer'] === id));
  return peer?.name ?? '';
}

/** {@link nameOfPerson} for a component. */
export function usePersonName(id: string): string {
  const peers = usePeople((state) => state.peers);
  return nameOfPerson(id, peers);
}

/** Keep the order of the edits and acknowledge contributors whose names are unavailable. */
export function editorNames(ids: readonly string[], nameOf: (id: string) => string): string | null {
  if (ids.length === 0) return null;
  const unique = [...new Set(ids)];
  const names = unique.map(nameOf).filter((name) => name.trim() !== '');
  if (names.length === 0) return '';
  if (names.length < unique.length) names.push(uiText('someone else'));
  return formatConjunctionList(names);
}

/** The room includes only those online. A draft may have editors who have already left. */
export function useEditorNames(visible: boolean, ids: readonly string[]): string | null {
  const peers = usePeople((state) => state.peers);
  const [known, setKnown] = useState<ReadonlyMap<string, string>>(() => new Map());
  const room = maybeSession()?.room;
  const missing = ids.some((id) => !nameOfPerson(id, peers));
  useEffect(() => {
    if (!visible || !missing || !room?.participants) return;
    let stale = false;
    void room.participants().then((members) => {
      if (!stale) setKnown(new Map(members.map(({ id, name }) => [id, name])));
    }, () => {});
    return () => { stale = true; };
  }, [visible, missing, room]);
  return editorNames(ids, (id) => nameOfPerson(id, peers) || known.get(id) || '');
}
