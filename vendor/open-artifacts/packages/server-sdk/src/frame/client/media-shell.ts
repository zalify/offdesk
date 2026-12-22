/**
 * The inner shell's side of `media` on a site (`session.mediaBy === 'shell'`), loaded by shell.ts on the page's first
 * media message (`/media-shell.js`, the shell's own origin; bundled with what it uses of the protocol, so it is served
 * only as built).
 *
 * The outer Shell makes the files in the viewer's browser, with the viewer's own key or the site's own source; the
 * key never comes here. This script:
 *
 * - reads the uploads a request names (`/_blob/<id>`, this origin) and hands the call to the outer Shell
 *   (`media_call`), then follows its events (`media_ev`: `wait`, `progress`, `made` or `error`);
 * - stores what was made as the artifact's uploads through the frame (`FRAME_SITE_MEDIA_ROUTES.store`, refused to a
 *   viewer who cannot edit), shapes the call's answer as on a computer (`siteMediaResult`), keeps each file's
 *   provenance (`.keep`) and answers the page; then tells the outer Shell how it went (`stored`), which records the call;
 * - answers `limits` from the outer Shell and `provenance` from the frame.
 *
 * A viewer who cannot edit the artifact is refused before anything is asked (`not_granted`, `SITE_MEDIA_EDITORS_ONLY`).
 */

import type { PageToShell } from '@openartifactsai/protocol';
import { MEDIA_BLOB_REF, pageMediaRequestProblem, type MediaRequest } from '@openartifactsai/protocol/media';
import {
  FRAME_SITE_MEDIA_ROUTES,
  SITE_MEDIA_EDITORS_ONLY,
  mediaInputRefs,
  siteMediaResult,
  type MediaMade,
  type SiteMediaInput,
  type SiteMediaMaker,
} from '@openartifactsai/protocol/media-site';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
type Reply = (body: { result?: unknown; error?: { code: string; message: string; fix?: string } }) => void;

/** What shell.ts hands this script. */
export interface MediaShellHost {
  /** An address of the frame's `api/frame/<name>`. */
  api(name: string): string;
  toPage(message: unknown): void;
  /** Sends to the outer Shell; false when there is none (the page opened on its own). */
  toOuter(message: PageToShell): boolean;
  /** This viewer may edit the artifact (only then is media made for it). */
  edits: boolean;
  /**
   * The page's document now (a count that moves as the frame shows another): a call keeps the one it was asked in,
   * so a new document's load ends only the calls of the documents before it ({@link MediaShellModule.dropBefore}).
   */
  doc?(): number;
}

/** What this script gives shell.ts back. */
export interface MediaShellModule {
  /** One `__frame_cap` message of `media`. */
  answer(message: Any, args: Any, reply: Reply): void;
  /** One `media_ev` of the outer Shell. */
  event(id: string, ev: unknown): void;
  /** The page went away or was rewired: calls stop unanswered. */
  drop(): void;
  /**
   * A document loaded in the frame: the calls of the documents before `doc` stop unanswered; its own, asked before
   * its `load` (a page reads its limits as it starts), go on.
   */
  dropBefore(doc: number): void;
}

const NO_SHELL = { code: 'capability_disabled', message: 'media is made by Open Artifacts around this page; this page was opened on its own.' };
const READ_TIMEOUT_MS = 60_000;

function create(host: MediaShellHost): MediaShellModule {
  /** The outer Shell's answers, by the id this script gave the request. */
  const answers = new Map<string, (ev: Any) => void>();
  /** The page's calls under way, by the page's call id: their key with the outer Shell, and how to end them. */
  const calls = new Map<string, { key: string; doc: number; end(body: Parameters<Reply>[0] | null): void }>();
  /** The document each answer waited on was asked in. */
  const docs = new Map<string, number>();
  let seq = 0;
  const docNow = (): number => host.doc?.() ?? 0;

  const send = (method: 'call' | 'cancel' | 'limits' | 'stored', args: unknown[], onEvent?: (ev: Any) => boolean): string | null => {
    const key = `m${++seq}`;
    if (onEvent) {
      docs.set(key, docNow());
      answers.set(key, (ev) => {
        if (onEvent(ev)) {
          answers.delete(key);
          docs.delete(key);
        }
      });
    }
    if (!host.toOuter({ openArtifacts: 'media_call', id: key, method, args })) {
      answers.delete(key);
      docs.delete(key);
      return null;
    }
    return key;
  };

  const errorOf = (ev: Any): { code: string; message: string; fix?: string } => ({
    code: typeof ev?.code === 'string' ? ev.code : 'upstream_error',
    message: typeof ev?.message === 'string' ? ev.message : 'The media call failed.',
    ...(typeof ev?.fix === 'string' ? { fix: ev.fix } : {}),
  });

  async function readJson(url: string, init?: RequestInit): Promise<Any> {
    const r = await fetch(url, { credentials: 'same-origin', ...init });
    const out = await r.json().catch(() => null);
    if (out?.error) throw Object.assign(new Error(String(out.error.message ?? 'refused')), { code: out.error.code });
    if (!r.ok || !out) throw Object.assign(new Error(`HTTP ${r.status}`), { code: 'upstream_error' });
    return out;
  }

  /** The uploads a request names, read from this origin. */
  async function inputsOf(request: MediaRequest): Promise<SiteMediaInput[]> {
    const out: SiteMediaInput[] = [];
    for (const { name, ref } of mediaInputRefs(request)) {
      const id = MEDIA_BLOB_REF.exec(ref)?.[1];
      const r = id ? await fetch(new URL(`/_blob/${id}`, location.href).href, { credentials: 'same-origin' }) : null;
      if (!r?.ok) throw Object.assign(new Error(`${name === 'audio' ? 'audio' : 'references'}: ${ref} is not an upload of this artifact.`), { code: 'invalid_request' });
      out.push({ name, mime: (r.headers.get('content-type') ?? '').split(';')[0]!.trim(), bytes: new Uint8Array(await r.arrayBuffer()) });
    }
    return out;
  }

  /** What the outer Shell made, stored and shaped: the page's answer, and the outer Shell told. */
  async function finish(request: MediaRequest, made: MediaMade, by: SiteMediaMaker, inputs: SiteMediaInput[]): Promise<unknown> {
    const answer = await siteMediaResult({
      request,
      made,
      by,
      caller: 'page',
      at: new Date().toISOString(),
      ...(inputs.find((i) => i.name === 'audio') ? { audio: inputs.find((i) => i.name === 'audio')! } : {}),
      store: async (file) => {
        const url = new URL(host.api(FRAME_SITE_MEDIA_ROUTES.store.slice('/api/frame/'.length)));
        url.searchParams.set('type', file.mime);
        url.searchParams.set('name', file.name);
        const out = await readJson(url.href, { method: 'POST', headers: { 'Content-Type': file.mime }, body: file.bytes as BodyInit });
        return String(out.result?.url ?? '');
      },
    });
    if (answer.provenance.length) {
      await readJson(host.api(FRAME_SITE_MEDIA_ROUTES.keep.slice('/api/frame/'.length)), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records: answer.provenance }),
      });
    }
    return answer.result;
  }

  async function run(id: string, request: Any, reply: Reply): Promise<void> {
    if (calls.has(id)) return;
    host.toPage({ __frame_cap_ack: true, id });
    if (!host.edits) return reply({ error: { code: 'not_granted', message: SITE_MEDIA_EDITORS_ONLY } });
    const problem = pageMediaRequestProblem(request);
    if (problem) return reply({ error: { code: 'invalid_request', message: problem } });
    let inputs: SiteMediaInput[];
    try {
      inputs = await inputsOf(request);
    } catch (error) {
      return reply({ error: errorOf(error) });
    }
    let over = false;
    let key = '';
    const call = {
      key,
      doc: docNow(),
      end: (body: Parameters<Reply>[0] | null): void => {
        if (over) return;
        over = true;
        calls.delete(id);
        answers.delete(call.key);
        docs.delete(call.key);
        if (body) reply(body);
      },
    };
    calls.set(id, call);
    const sent = send('call', [request, inputs], (ev) => {
      if (over) return true;
      if (ev?.t === 'progress' && typeof ev.done === 'number') {
        host.toPage({ __frame_cap_p: true, id, p: { done: ev.done, ...(typeof ev.total === 'number' ? { total: ev.total } : {}), ...(typeof ev.note === 'string' ? { note: ev.note } : {}) } });
        return false;
      }
      if (ev?.t === 'error') {
        call.end({ error: errorOf(ev) });
        return true;
      }
      if (ev?.t === 'made') {
        const made = ev.made as MediaMade;
        const by = ev.by as SiteMediaMaker;
        void finish(request, made, by, inputs).then(
          (result) => {
            send('stored', [{ result }]);
            call.end({ result });
          },
          (error) => {
            const failure = errorOf(error);
            send('stored', [{ error: failure }]);
            call.end({ error: failure });
          },
        );
        return true;
      }
      return false;
    });
    if (!sent) return call.end({ error: NO_SHELL });
    key = sent;
    call.key = sent;
  }

  function ask(method: 'limits', reply: Reply): void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const key = send(method, [], (ev) => {
      if (timer) clearTimeout(timer);
      reply(ev?.t === 'error' ? { error: errorOf(ev) } : { result: ev?.value ?? null });
      return true;
    });
    if (!key) return reply({ error: NO_SHELL });
    timer = setTimeout(() => {
      answers.delete(key);
      reply({ error: { code: 'upstream_error', message: 'Open Artifacts did not answer.' } });
    }, READ_TIMEOUT_MS);
  }

  return {
    answer(m, a, reply) {
      const id = String(m.id ?? '');
      switch (m.method) {
        case 'limits':
          return ask('limits', reply);
        case 'provenance':
          void readJson(host.api(`media/provenance?ref=${encodeURIComponent(String(a?.ref ?? '').slice(0, 300))}`)).then(
            (out) => reply({ result: out }),
            (error) => reply({ error: errorOf(error) }),
          );
          return;
        case 'cancel': {
          const call = calls.get(String(a?.call ?? ''));
          if (call) {
            if (call.key) send('cancel', [call.key]);
            call.end({ error: { code: 'cancelled', message: 'The call was cancelled.' } });
          }
          return reply({ result: null });
        }
        case 'call':
          void run(id, a?.request, reply);
          return;
        default:
          return reply({ error: { code: 'capability_removed', message: `media.${String(m.method)} is not served here.` } });
      }
    },
    event(id, ev) {
      answers.get(id)?.(ev);
    },
    drop() {
      for (const call of [...calls.values()]) {
        if (call.key) send('cancel', [call.key]);
        call.end(null);
      }
      answers.clear();
      docs.clear();
    },
    dropBefore(doc) {
      for (const call of [...calls.values()]) {
        if (call.doc >= doc) continue;
        if (call.key) send('cancel', [call.key]);
        call.end(null);
      }
      for (const [key, asked] of [...docs]) {
        if (asked >= doc) continue;
        answers.delete(key);
        docs.delete(key);
      }
    },
  };
}

(window as unknown as { __openArtifactsMediaShell?: (factory: typeof create) => void }).__openArtifactsMediaShell?.(create);
