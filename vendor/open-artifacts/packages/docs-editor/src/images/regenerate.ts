/**
 * "Regenerate picture": a picture that was generated (it has a provenance record) is made again from the prompt it was
 * made with, edited or not. One a media source made (`maker: 'source'`) is made again with the person's source and put
 * in place of the old one, as Replace image does; one the agent's app made with a tool of its own goes back to the
 * agent, as a comment on the picture sent to it, so the same tool makes it again and nothing of the person's is spent
 * behind their back. An ordinary photo has no record and gets nothing new.
 */
import { blobRef } from '@openartifactsai/docs-core';
import { announce } from '@openartifactsai/editor-kit';
import { MEDIA_MAX_PROMPT_CHARS, createMediaLookup, remakeRoute, remakeSource, type MediaLookup, type MediaProvenance, type MediaRemakeRoute } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import { NodeSelection } from 'prosemirror-state';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { maybeSession } from '../app/session.ts';
import { getDocs } from '../app/store.ts';
import { askAgentOnSelection } from '../comments/actions.ts';
import { canAskAgent } from '../comments/store.ts';
import { schema } from '../editor/schema.ts';
import { findTarget } from './actions.ts';
import type { ImageTarget } from './store.ts';

/** What the menu offers for one picture: how it was made, and the way it is made again. */
export interface RegenerateOffer {
  provenance: MediaProvenance;
  route: MediaRemakeRoute;
  /**
   * With the source: the one that makes it this time (the person's image source now, by its label) and whether it is
   * the one that made it; the dialog says which.
   */
  now?: { label: string; same: boolean };
}

/** A picture's stored file (`blob/<id>`) as media calls name it (`/_blob/<id>`), or null. */
export function uploadOf(blob: unknown): string | null {
  return typeof blob === 'string' && /^blob\/[0-9a-f]{32}$/.test(blob) ? `/_${blob}` : null;
}

let lookup: MediaLookup | null = null;
let lookupFor: unknown = null;
function reader(): MediaLookup {
  const media = maybeSession()?.media ?? null;
  if (lookup === null || lookupFor !== media) {
    lookup = createMediaLookup(media);
    lookupFor = media;
  }
  return lookup;
}

/** The offer for a picture's file: null with no record (an ordinary photo), for a viewer who can't write, or when neither way works. */
export async function regenerateOffer(blob: unknown): Promise<RegenerateOffer | null> {
  const upload = uploadOf(blob);
  if (upload === null || !maybeSession()?.media || !getDocs().writable) return null;
  const read = reader();
  const provenance = await read.provenance(upload);
  if (provenance === null || provenance.kind !== 'image') return null;
  const offers = await read.offers();
  const route = remakeRoute(provenance, offers, canAskAgent());
  const now = route === 'source' ? remakeSource(provenance, offers) : null;
  return route === null ? null : { provenance, route, ...(now ? { now } : {}) };
}

/** {@link regenerateOffer} as a menu reads it: null until known. */
export function useRegenerateOffer(blob: unknown): RegenerateOffer | null {
  const [offer, setOffer] = useState<RegenerateOffer | null>(null);
  useEffect(() => {
    let live = true;
    setOffer(null);
    void regenerateOffer(blob).then(found => {
      if (live) setOffer(found);
    }, () => undefined);
    return () => {
      live = false;
    };
  }, [blob]);
  return offer;
}

interface RegenerateState {
  open: { target: ImageTarget; offer: RegenerateOffer } | null;
  busy: boolean;
}

export const useRegenerate = create<RegenerateState>(() => ({ open: null, busy: false }));

export function openRegenerate(target: ImageTarget, offer: RegenerateOffer): void {
  useRegenerate.setState({ open: { target, offer }, busy: false });
}

/** What the agent is asked: make this picture again with the tool that made it, from this prompt. */
export function regenerateRequest(provenance: MediaProvenance, prompt: string): string {
  const tool = provenance.app ? `${provenance.source} (in ${provenance.app})` : provenance.source;
  const keep = [provenance.request.aspect ? `aspect ${provenance.request.aspect}` : '', provenance.request.background === 'transparent' ? 'a transparent background' : ''].filter(Boolean).join(', ');
  return [
    `Make this picture again with the tool that made it (${tool}), not another source, and put the new one in its place.`,
    `Prompt: ${prompt}`,
    keep ? `Keep ${keep}.` : '',
    'Upload it with its provenance, as before.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Puts a picture the source made in place of the one `target` names, keeping its size, place and alt text. */
function place(target: ImageTarget, image: { ref: string; mime: string; w: number; h: number }): boolean {
  const found = findTarget(target);
  const id = /^\/_blob\/([0-9a-f]{32})$/.exec(image.ref)?.[1];
  if (!found || !id) {
    toast.add({ title: 'Couldn’t replace the image. It was changed or deleted.' });
    return false;
  }
  const tr = found.view.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, blob: blobRef(id), mime: image.mime || null, dims: { w: image.w, h: image.h }, src: null, url: null, crop: null });
  tr.setSelection(NodeSelection.create(tr.doc, found.pos));
  found.view.dispatch(tr);
  return true;
}

/** Makes the picture again; true when it is done (or sent to the agent), false (and said) when not. */
export async function regenerate(target: ImageTarget, offer: RegenerateOffer, prompt: string): Promise<boolean> {
  const text = prompt.trim().slice(0, MEDIA_MAX_PROMPT_CHARS);
  if (!text) return false;
  if (offer.route === 'agent') {
    const found = findTarget(target);
    if (!found || found.node.type !== schema.nodes.media) return false;
    found.view.dispatch(found.view.state.tr.setSelection(NodeSelection.create(found.view.state.doc, found.pos)));
    const sent = await askAgentOnSelection(regenerateRequest(offer.provenance, text));
    if (sent) announce('Sent to the agent');
    return sent;
  }
  const media = maybeSession()?.media;
  if (!media) return false;
  const asked = offer.provenance.request;
  try {
    announce('Making the picture…');
    const made = await media.image({
      prompt: text,
      ...(asked.size ? { size: asked.size } : asked.aspect ? { aspect: asked.aspect } : {}),
      ...(asked.background ? { background: asked.background } : {}),
      ...(asked.quality ? { quality: asked.quality } : {}),
      ...(asked.references?.length ? { references: asked.references } : {}),
    });
    const image = made.images[0];
    if (!image) throw new Error('The source made no picture.');
    if (!place(target, image)) return false;
    reader().forget();
    announce('Image regenerated');
    return true;
  } catch (error) {
    if ((error as { code?: string })?.code !== 'cancelled') toast.add({ title: 'Couldn’t make the picture', description: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
