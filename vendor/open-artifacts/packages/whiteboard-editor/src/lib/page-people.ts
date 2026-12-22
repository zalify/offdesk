/**
 * Who is on each page of the board, for the faces in the pages list: the
 * people (not the agent), each once however many tabs they have open.
 */

import { uiFormat } from '../i18n/locale.ts';
import { FIRST_PAGE_ID, type PageId } from '@openartifactsai/whiteboard-core';

/** Faces drawn on a page row; the rest are counted. */
export const PAGE_FACES_SHOWN = 3;
/** People kept per page (their names are read out). */
export const PAGE_PEOPLE_KEPT = 7;

/** What a page row needs of a peer. */
export interface PagePeer {
  id: string;
  name: string;
  kind: 'person' | 'agent';
  user: string;
  color: string;
  page?: PageId;
}

/** A person on a page: `peer` is one of their tabs there (the one a click follows). */
export interface PagePerson {
  key: string;
  peer: string;
  name: string;
  color: string;
}

export interface PagePeople {
  people: PagePerson[];
  /** How many people are on the page in all. */
  total: number;
}

/** A person whose tabs say who they are (`user`) comes before one known only by a tab. */
const unnamed = (person: PagePerson): number => (person.key === person.peer ? 1 : 0);

/**
 * The people on each page, by page: each person once (by the tab with the
 * lowest id), those who say who they are first, then in a fixed order.
 */
export function pagePeople(peers: Iterable<PagePeer>): Map<PageId, PagePeople> {
  const byPage = new Map<PageId, Map<string, PagePerson>>();
  for (const peer of peers) {
    if (peer.kind !== 'person') continue;
    const page = peer.page ?? FIRST_PAGE_ID;
    let people = byPage.get(page);
    if (people === undefined) byPage.set(page, (people = new Map()));
    const known = people.get(peer.user);
    if (known === undefined || peer.id < known.peer) people.set(peer.user, { key: peer.user, peer: peer.id, name: peer.name, color: peer.color });
  }
  const order = (a: PagePerson, b: PagePerson): number => unnamed(a) - unnamed(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return new Map([...byPage].map(([page, people]) => [page, { people: [...people.values()].sort(order).slice(0, PAGE_PEOPLE_KEPT), total: people.size }]));
}

/** "On this page: Ada, Grace", with "and 2 more" for those not named. */
export function onThisPage({ people, total }: PagePeople): string {
  const names = new Intl.ListFormat('en', { type: 'unit' }).format(people.map((person) => person.name));
  const more = total - people.length;
  return more === 0 ? uiFormat`On this page: ${names}` : uiFormat`On this page: ${names}, and ${more} more`;
}

/** The tip of a face that follows its person. */
export function faceTip(name: string, following: boolean): string {
  return following ? uiFormat`Stop following ${name}` : uiFormat`Follow ${name}`;
}
