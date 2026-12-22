/**
 * The person's media sources, as the editor's buttons read them: what they offer now (a transcript with times lays
 * captions; speech records a line again) and how a stored clip was made (its provenance). Read through one lookup, so a
 * menu or a field opened again asks the daemon nothing new for a few seconds.
 */

import { useEffect, useState } from 'react';
import { createMediaLookup, remakeRoute, transcriptTimed, type MediaLookup, type MediaOffers, type MediaProvenance, type MediaRemakeRoute } from '@openartifactsai/runtime';
import { assetDocumentPath, isAssetDocument, parseAssetReference } from '@openartifactsai/motion-core';
import { maybeSession } from '../host/session.ts';
import type { FilmDocuments } from '../host/live-film.ts';

let lookup: MediaLookup | null = null;
let lookupFor: unknown = null;

/** The reader of the session's media (made again when the session changes). */
export function mediaLookup(): MediaLookup {
  const media = maybeSession()?.media ?? null;
  if (lookup === null || lookupFor !== media) {
    lookup = createMediaLookup(media);
    lookupFor = media;
  }
  return lookup;
}

/** What the sources offer now, read when a part that needs it shows: null until read, or without media. */
export function useMediaOffers(): MediaOffers | null {
  const [offers, setOffers] = useState<MediaOffers | null>(null);
  const media = maybeSession()?.media ?? null;
  useEffect(() => {
    let live = true;
    if (media === null) return;
    void mediaLookup()
      .offers()
      .then((found) => {
        if (live) setOffers(found);
      });
    return () => {
      live = false;
    };
  }, [media]);
  return media === null ? null : offers;
}

/** A transcript source that gives times answers now: the page can lay captions from a recording itself. */
export const useTimedTranscript = (): boolean => transcriptTimed(useMediaOffers());

/** An asset's upload as a media call names it (`/_blob/<id>`), or null (a `data:` URI, a file not uploaded, none). */
export function assetUpload(documents: FilmDocuments, name: string | undefined): string | null {
  if (!name) return null;
  const document = documents.get(assetDocumentPath(name));
  if (!isAssetDocument(document)) return null;
  const ref = parseAssetReference(document.ref);
  return ref.startsWith('_blob/') ? `/${ref}` : null;
}

/** How the clip of an asset was made, and the way to make it again (the agent's, where nothing says a source made it). */
export async function clipRemake(upload: string | null): Promise<{ provenance: MediaProvenance | null; route: MediaRemakeRoute }> {
  const read = mediaLookup();
  const provenance = upload === null ? null : await read.provenance(upload);
  // The agent is always there to ask: a request it cannot take is copied for the chat.
  return { provenance, route: remakeRoute(provenance, await read.offers(), true) ?? 'agent' };
}
