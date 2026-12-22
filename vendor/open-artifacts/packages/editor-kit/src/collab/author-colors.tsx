/**
 * The colour people have in this artifact, for the avatars of comment authors (pins, cards, list rows, mentions). An
 * editor that knows them (the Design System, from presence) provides it around its comments; without it, every author
 * takes the colour their name always gets (`authorColors`).
 */

import { createContext, useContext } from 'react';

/** A person's colour in this artifact, by name; `undefined` when they have none here. */
export type AuthorColor = (name: string) => string | undefined;

export const AuthorColorContext = createContext<AuthorColor | undefined>(undefined);

/** The colours in this artifact around this component, if an editor provides them. */
export function useAuthorColor(): AuthorColor | undefined {
  return useContext(AuthorColorContext);
}
