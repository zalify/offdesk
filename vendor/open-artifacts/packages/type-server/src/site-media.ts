/**
 * An editor's `media` on a site that makes media in the viewer's browser (`TypeServerHosting.media`): the Shell makes
 * the files (with the viewer's own key, or the site's own source) and keeps them here, through the routes an editor
 * already has and these:
 *
 * - `_api/media/input` (`GET ?ref=/_blob/<id>`): the bytes of an upload a request names, for the Shell to send to the
 *   source. Those who may edit.
 * - `_api/media/keep` (`POST` `SiteMediaKeepRequest`): the provenance of the files a call stored (`_api/assets`), in
 *   the artifact's `_blobs/media-provenance.json`. Those who may edit (`EDIT_WRITES`).
 * - `_api/media/provenance` (`GET ?ref=`): how a stored file was made, read from that file. Anyone who opens it.
 *
 * Nothing here calls a vendor or sees a key.
 */

import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { MEDIA_BLOB_REF } from '@openartifactsai/protocol';
import { SITE_MEDIA_EDITORS_ONLY } from '@openartifactsai/protocol';
import { keepSiteMediaProvenance, mediaProvenanceAnswer } from '@openartifactsai/server-sdk/frame/media-provenance';
import { API } from '@openartifactsai/runtime/http-api';
import { HttpError, readJson, sendJson, send } from './http.ts';
import type { ArtifactStore } from './store.ts';

/** The routes. */
export const SITE_MEDIA_ROUTES: ReadonlySet<string> = new Set<string>([API.mediaInput, API.mediaKeep, API.mediaProvenance]);

const KEEP_BODY_MAX = 512 * 1024;

/** Answers one of {@link SITE_MEDIA_ROUTES} for an artifact (`edits`: the viewer may edit it). */
export async function handleSiteMedia(store: ArtifactStore, edits: boolean, route: string, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const method = req.method ?? 'GET';
  switch (route) {
    case API.mediaProvenance: {
      if (method !== 'GET') throw new HttpError(405, 'invalid', 'GET only.');
      return sendJson(res, 200, mediaProvenanceAnswer(store.root, url.searchParams.get('ref') ?? ''));
    }
    case API.mediaInput: {
      if (method !== 'GET') throw new HttpError(405, 'invalid', 'GET only.');
      if (!edits) throw new HttpError(403, 'not_granted', SITE_MEDIA_EDITORS_ONLY);
      const id = MEDIA_BLOB_REF.exec(url.searchParams.get('ref') ?? '')?.[1];
      const blob = id ? await store.findBlob(id) : null;
      if (!blob) throw new HttpError(404, 'not_found', 'ref: an upload of this artifact (/_blob/<id>).');
      return send(res, 200, await readFile(blob.file), blob.contentType, { 'cache-control': 'no-store' });
    }
    case API.mediaKeep: {
      if (method !== 'POST') throw new HttpError(405, 'invalid', 'POST only.');
      if (!edits) throw new HttpError(403, 'not_granted', SITE_MEDIA_EDITORS_ONLY);
      const body = await readJson<unknown>(req, KEEP_BODY_MAX);
      const refs = new Set<string>();
      if (body && typeof body === 'object' && Array.isArray((body as { records?: unknown }).records)) {
        for (const entry of (body as { records: unknown[] }).records) {
          const id = MEDIA_BLOB_REF.exec(String((entry as { ref?: unknown } | null)?.ref ?? ''))?.[1];
          if (id && (await store.findBlob(id))) refs.add(id);
        }
      }
      const kept = keepSiteMediaProvenance(store.root, body, 'editor', (id) => refs.has(id));
      if ('problem' in kept) throw new HttpError(400, 'invalid', kept.problem);
      return sendJson(res, 200, kept);
    }
    default:
      throw new HttpError(404, 'not_found', 'Not found.');
  }
}
