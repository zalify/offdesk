/**
 * "Regenerate picture": a picture that was generated (it has a provenance record) is made again from the prompt it was
 * made with, edited or not. A picture a media source made (`maker: 'source'`) is made again with the person's source,
 * from the request its record kept, and put in place of the old one; a picture the agent's app made with a tool of its
 * own goes back to the agent, so the same tool makes it again and nothing of the person's is spent behind their back.
 * An ordinary photo has no record and gets nothing new.
 */

import { create } from 'zustand';
import { useEffect, useState } from 'react';
import { MEDIA_BLOB_REF, MEDIA_MAX_PROMPT_CHARS, createMediaLookup, remakeRoute, remakeSource, type MediaLookup, type MediaProvenance, type MediaRemakeRoute } from '@openartifactsai/runtime';
import type { NodePath } from '@openartifactsai/slides-core';
import { errorToast } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { uiText } from '../i18n/locale.ts';
import { useUi } from '../state/ui.ts';
import { maybeSession } from './session.ts';
import { pictureAddress, placeMadePicture } from './assets.ts';
import { sendToAgent, useAgent } from './agent.ts';

/** What the item offers for one picture: how it was made, and the way it is made again. */
export interface RegenerateOffer {
  provenance: MediaProvenance;
  route: MediaRemakeRoute;
  /**
   * With the source: the one that makes it this time (the person's image source now, by its label) and whether it is
   * the one that made it; the dialog says which.
   */
  now?: { label: string; same: boolean };
}

let lookup: MediaLookup | null = null;
let lookupFor: unknown = null;
/** The reader of the session's media (made again when the session changes). */
function reader(): MediaLookup {
  const media = maybeSession()?.media ?? null;
  if (lookup === null || lookupFor !== media) {
    lookup = createMediaLookup(media);
    lookupFor = media;
  }
  return lookup;
}

/** The agent can be asked from here. */
const canAsk = (): boolean => !!maybeSession()?.agent;

/** The offer for a picture's `src`: null for a picture with no record (an ordinary photo), or when neither way works. */
export async function regenerateOffer(src: string | undefined): Promise<RegenerateOffer | null> {
  if (!src || !MEDIA_BLOB_REF.test(src) || !maybeSession()?.media) return null;
  const read = reader();
  const provenance = await read.provenance(src);
  if (provenance === null || provenance.kind !== 'image') return null;
  const offers = await read.offers();
  const route = remakeRoute(provenance, offers, canAsk());
  const now = route === 'source' ? remakeSource(provenance, offers) : null;
  return route === null ? null : { provenance, route, ...(now ? { now } : {}) };
}

/** {@link regenerateOffer} as a menu reads it: null until it is known. */
export function useRegenerateOffer(src: string | undefined): RegenerateOffer | null {
  const [offer, setOffer] = useState<RegenerateOffer | null>(null);
  useEffect(() => {
    let live = true;
    setOffer(null);
    void regenerateOffer(src).then(found => {
      if (live) setOffer(found);
    }, () => undefined);
    return () => {
      live = false;
    };
  }, [src]);
  return offer;
}

interface RegenerateState {
  /** The picture the dialog is about, and how it was made. */
  target: { path: NodePath; offer: RegenerateOffer } | null;
  busy: boolean;
}

export const useRegenerate = create<RegenerateState>()(() => ({ target: null, busy: false }));

/** Opens the dialog for the picture at `path`. */
export function openRegenerate(path: NodePath, offer: RegenerateOffer): void {
  useRegenerate.setState({ target: { path, offer }, busy: false });
  useUi.getState().open('regenerate');
}

/** What the agent is asked: make the selected picture again with the tool that made it, from this prompt. */
export function regenerateRequest(provenance: MediaProvenance, prompt: string): string {
  const tool = provenance.app ? `${provenance.source} (in ${provenance.app})` : provenance.source;
  const asked = prompt.trim() || provenance.request.prompt || '';
  const how = [provenance.request.aspect ? `aspect ${provenance.request.aspect}` : '', provenance.request.background === 'transparent' ? 'transparent background' : ''].filter(Boolean).join(', ');
  return [
    `Make the selected picture again with the tool that made it (${tool}), not with another source, and put the new one in its place (same frame).`,
    `Prompt: ${asked}`,
    how ? `Keep: ${how}.` : '',
    'Upload it with its provenance, as before.',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Makes the picture again: with the source (placed when it is ready), or by asking the agent. True when it is done or
 * sent; false (and said) when it failed.
 */
export async function regenerate(path: NodePath, offer: RegenerateOffer, prompt: string): Promise<boolean> {
  const text = prompt.trim().slice(0, MEDIA_MAX_PROMPT_CHARS) || offer.provenance.request.prompt || '';
  if (!text) return false;
  if (offer.route === 'agent') return (await sendToAgent(regenerateRequest(offer.provenance, text))) !== null;
  const media = maybeSession()?.media;
  const address = pictureAddress(path);
  if (!media || !address) return false;
  const asked = offer.provenance.request;
  try {
    announce(uiText('Making the picture…'));
    const made = await media.image({
      prompt: text,
      ...(asked.size ? { size: asked.size } : asked.aspect ? { aspect: asked.aspect } : {}),
      ...(asked.background ? { background: asked.background } : {}),
      ...(asked.quality ? { quality: asked.quality } : {}),
      ...(asked.references?.length ? { references: asked.references } : {}),
    });
    const picture = made.images[0];
    if (!picture) throw new Error(uiText('The source made no picture.'));
    const placed = await placeMadePicture(address, picture.ref, uiText('Regenerate image'));
    if (placed) announce(uiText('Image regenerated'));
    reader().forget();
    return placed;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'cancelled') return false;
    errorToast({ title: uiText('The picture could not be made'), description: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** The agent's name, for the dialog's words. */
export const agentNameNow = (): string => useAgent.getState().status.name || uiText('Agent');
