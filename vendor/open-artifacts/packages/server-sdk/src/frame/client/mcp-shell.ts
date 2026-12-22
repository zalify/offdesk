/**
 * The inner shell's side of `mcp`, loaded by shell.ts on the page's first connector message (`/mcp-shell.js`, the
 * shell's own origin). It carries each call to frame-host (`POST api/frame/mcp/call`, a stream that says when the call
 * waits on the person) and keeps, for this view:
 *
 * - the cache of read-only answers: used as they are for `staleTime` (default 0: every call runs), kept `gcTime`
 *   after their last use (default five minutes); a tool that is not read-only is never cached;
 * - one call for identical calls under way at once, for a tool this view knows is read-only: one that answered as
 *   read-only, or that `listTools` or `describeTool` showed marked `readOnlyHint: true` (any other tool may write, so
 *   its calls are never merged);
 * - the watches: a call now and again every `refetchInterval` (at least 30 s) while the page is visible, at most 64
 *   per view, each one with `watch: true` so it never opens a question; `invalidate` polls the matching ones now, or
 *   once more right after a poll under way.
 *
 * A plain script: nothing is imported but types.
 */

import type { PageMcpCacheOptions, PageMcpCallResult, PageMcpError, PageMcpToolResult } from '@openartifactsai/protocol/page-mcp';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** What shell.ts hands this script. */
export interface McpShellHost {
  /** This inner shell's client id (the view). */
  client: string;
  /** The broker generation now. */
  gen(): number;
  /** An address of frame-host's `api/frame/<name>`. */
  api(name: string): string;
  toPage(message: unknown): void;
  /** Shows the link to answer in Open Artifacts for `key` (`url`), or takes it away (null). */
  ask(key: string, url: string | null): void;
}

/** What this script gives shell.ts back. */
export interface McpShellModule {
  /** One `__frame_cap` message of `mcp`. */
  answer(message: Any, reply: (body: { result?: unknown; error?: unknown }) => void): void;
  /** The page went away or was rewired: calls stop unanswered, watches and cached answers go. */
  drop(): void;
}

(() => {
  'use strict';
  const register = (window as unknown as { __openArtifactsMcpShell?: (factory: (host: McpShellHost) => McpShellModule) => void }).__openArtifactsMcpShell;
  if (typeof register !== 'function') return;

  const WATCH_MIN_MS = 30_000;
  const WATCH_MAX_MS = 86_400_000;
  const WATCH_MAX = 64;
  const GC_DEFAULT_MS = 300_000;
  const GC_MAX_MS = 7 * 86_400_000;
  /** Codes after which a watch stops polling: the page has to change something first. */
  const FINAL = new Set(['not_in_manifest', 'bad_request', 'server_not_found', 'capability_disabled', 'capability_removed']);

  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const err = (code: string, message: string, extra: Partial<PageMcpError> = {}): PageMcpError => ({ code, message, ...extra }) as PageMcpError;

  /** JSON with sorted keys: identical calls have one key whatever order the page wrote. */
  function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (isRecord(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
    return JSON.stringify(value) ?? 'null';
  }
  const keyOf = (server: string, tool: string, input: unknown): string => `${server}\n${tool}\n${stable(input ?? {})}`;

  register((host) => {
    interface Done {
      result: PageMcpToolResult;
      payload: unknown;
      readOnly: boolean;
    }
    interface Flight {
      promise: Promise<Done>;
      controller: AbortController;
      /** The page's call ids waiting on it (acked when the call waits on the person). */
      waiters: Set<string>;
      waiting: boolean;
    }
    interface Stored {
      done: Done;
      storedAt: number;
      gc: ReturnType<typeof setTimeout> | null;
    }
    interface Watch {
      server: string;
      tool: string;
      input: Record<string, unknown>;
      cache: PageMcpCacheOptions | undefined;
      every: number;
      last: number;
      timer: ReturnType<typeof setTimeout> | null;
      busy: boolean;
      /** `invalidate` came while a poll was under way: one more poll follows it. */
      again: boolean;
    }

    const flights = new Map<string, Flight>();
    /** A page call id → the flight it waits on. */
    const callers = new Map<string, Flight>();
    /** Every call under way, shared or not. */
    const live = new Set<Flight>();
    const cache = new Map<string, Stored>();
    /** `server\ntool` of tools that answered as not read-only: never cached. */
    const writes = new Set<string>();
    /** `server\ntool` of tools that answered as read-only: identical calls under way at once are one call. */
    const reads = new Set<string>();
    const learn = (server: string, tool: string, readOnly: boolean): void => {
      const name = `${server}\n${tool}`;
      if (readOnly) {
        reads.add(name);
        writes.delete(name);
      } else {
        writes.add(name);
        reads.delete(name);
      }
    };
    const watches = new Map<string, Watch>();
    /**
     * What `listTools` and `describeTool` say of the tools (their hints are there once the person allowed the
     * connector): a tool marked `readOnlyHint: true` is read-only before any call of it answered, so identical calls
     * made at once are one call from the first.
     */
    const learnFrom = (server: unknown, tools: unknown): void => {
      if (typeof server !== 'string' || !Array.isArray(tools)) return;
      for (const tool of tools) if (isRecord(tool) && typeof tool.name === 'string') learn(server, tool.name, isRecord(tool.annotations) && tool.annotations.readOnlyHint === true);
    };

    /** One call through frame-host. `onWait`: it waits on the person (`url`: where, when no Shell shows the artifact). */
    async function run(server: string, tool: string, input: Record<string, unknown>, watch: boolean, signal: AbortSignal, onWait: (url: string | null) => void): Promise<Done> {
      let r: Response;
      try {
        r = await fetch(host.api('mcp/call'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ server, tool, input, client: host.client, brokerGen: host.gen(), ...(watch ? { watch: true } : {}) }),
          credentials: 'same-origin',
          signal,
        });
      } catch (e) {
        if (signal.aborted) throw err('cancelled', 'The call was cancelled.', { server, tool });
        throw err('upstream_error', `The connector call could not be sent: ${String((e as Error)?.message ?? e)}`, { server, tool, retryable: true });
      }
      if (!r.ok || !r.body) {
        const out = await r.json().catch(() => null);
        throw isRecord(out?.error) ? out.error : err('upstream_error', `HTTP ${r.status}`, { server, tool, retryable: true });
      }
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffered = '';
      const line = (text: string): Done | null => {
        let ev: Any;
        try {
          ev = JSON.parse(text);
        } catch {
          return null;
        }
        if (!isRecord(ev)) return null;
        if (ev.t === 'wait') onWait(null);
        else if (ev.t === 'ask' && typeof ev.url === 'string' && /^https?:\/\//i.test(ev.url)) onWait(ev.url);
        else if (ev.t === 'done') return { result: ev.result as PageMcpToolResult, payload: ev.payload, readOnly: ev.readOnly === true };
        else if (ev.t === 'error') {
          const { t: _t, ...rest } = ev;
          throw { ...rest, code: typeof ev.code === 'string' ? ev.code : 'upstream_error', message: typeof ev.message === 'string' ? ev.message : 'The connector call failed.' };
        }
        return null;
      };
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffered += decoder.decode(value, { stream: true });
          let at: number;
          while ((at = buffered.indexOf('\n')) >= 0) {
            const text = buffered.slice(0, at).trim();
            buffered = buffered.slice(at + 1);
            const out = text ? line(text) : null;
            if (out) return out;
          }
        }
        buffered += decoder.decode();
        const out = buffered.trim() ? line(buffered.trim()) : null;
        if (out) return out;
      } catch (e) {
        if (signal.aborted) throw err('cancelled', 'The call was cancelled.', { server, tool });
        if (isRecord(e) && typeof e.code === 'string') throw e;
        throw err('upstream_error', `The connector call broke: ${String((e as Error)?.message ?? e)}`, { server, tool, retryable: true });
      } finally {
        reader.cancel().catch(() => {});
      }
      throw err('upstream_error', 'The connector call ended without an answer.', { server, tool, retryable: true });
    }

    const gcOf = (opts: PageMcpCacheOptions | undefined): number => {
      const ms = isRecord(opts) && typeof opts.gcTime === 'number' ? opts.gcTime : GC_DEFAULT_MS;
      return Math.max(0, Math.min(ms, GC_MAX_MS));
    };

    function store(key: string, done: Done, opts: PageMcpCacheOptions | undefined): void {
      const old = cache.get(key);
      if (old?.gc) clearTimeout(old.gc);
      const entry: Stored = { done, storedAt: Date.now(), gc: null };
      cache.set(key, entry);
      touch(key, entry, opts);
    }

    /** The entry is used: it is kept `gcTime` from now. */
    function touch(key: string, entry: Stored, opts: PageMcpCacheOptions | undefined): void {
      if (entry.gc) clearTimeout(entry.gc);
      entry.gc = setTimeout(() => {
        if (cache.get(key) === entry) cache.delete(key);
      }, gcOf(opts));
    }

    const answerOf = (done: Done, from?: { storedAt: number; revalidating: boolean }): PageMcpCallResult => ({ ...done.result, payload: done.payload, ...(from ? { cache: from } : {}) });

    /** The call of `key`: the one under way, or a new one. `share`: identical calls may wait on one. */
    function flight(key: string, server: string, tool: string, input: Record<string, unknown>, watch: boolean, share: boolean): Flight {
      const have = share ? flights.get(key) : undefined;
      if (have) return have;
      const controller = new AbortController();
      const f: Flight = {
        controller,
        waiters: new Set(),
        waiting: false,
        promise: run(server, tool, input, watch, controller.signal, (url) => {
          f.waiting = true;
          for (const id of f.waiters) {
            host.toPage({ __frame_cap_ack: true, id });
            host.ask(id, url);
          }
        }),
      };
      if (share) flights.set(key, f);
      live.add(f);
      const clear = (): void => {
        live.delete(f);
        if (flights.get(key) === f) flights.delete(key);
        for (const id of f.waiters) host.ask(id, null);
      };
      f.promise.then(clear, clear);
      return f;
    }

    function callTool(id: string, args: unknown[], reply: (body: { result?: unknown; error?: unknown }) => void): void {
      const [server, tool, input, rawCache] = args as [string, string, Record<string, unknown>, unknown];
      const opts = (rawCache === false ? false : isRecord(rawCache) ? rawCache : undefined) as PageMcpCacheOptions | undefined;
      const key = keyOf(server, tool, input);
      const write = writes.has(`${server}\n${tool}`);
      if (opts !== false && !write) {
        const stored = cache.get(key);
        const stale = isRecord(opts) && typeof opts.staleTime === 'number' ? opts.staleTime : 0;
        if (stored && !(isRecord(opts) && opts.refresh) && Date.now() - stored.storedAt < stale) {
          touch(key, stored, opts);
          return reply({ result: answerOf(stored.done, { storedAt: stored.storedAt, revalidating: false }) });
        }
      }
      // A watch's call with the same input may be under way: a page call does not share with it (it may ask).
      const f = flight(`call\n${key}`, server, tool, input, false, reads.has(`${server}\n${tool}`));
      f.waiters.add(id);
      callers.set(id, f);
      if (f.waiting) host.toPage({ __frame_cap_ack: true, id });
      f.promise.then(
        (done) => {
          if (!callers.delete(id)) return;
          learn(server, tool, done.readOnly);
          if (done.readOnly && opts !== false && done.result?.isError !== true) store(key, done, opts);
          reply({ result: answerOf(done) });
        },
        (error) => {
          if (!callers.delete(id)) return;
          reply({ error });
        },
      );
    }

    /** The page stopped waiting for call `id`; the call stops once nobody waits on it. */
    function cancel(id: string): void {
      const f = callers.get(id);
      if (!f) return;
      callers.delete(id);
      host.ask(id, null);
      f.waiters.delete(id);
      if (!f.waiters.size) f.controller.abort();
    }

    // ---- watches ---------------------------------------------------------------------------------------------------

    const hidden = (): boolean => document.visibilityState === 'hidden';
    const tell = (id: string, ev: unknown): void => host.toPage({ __frame_mcp_watch: true, watch: id, ev });

    function schedule(id: string, w: Watch, ms: number): void {
      if (w.timer) clearTimeout(w.timer);
      w.timer = setTimeout(() => void poll(id, w), Math.max(0, ms));
    }

    async function poll(id: string, w: Watch, forced = false): Promise<void> {
      if (watches.get(id) !== w) return;
      w.timer = null;
      // Hidden: no call; the next one comes when the page is shown again.
      if (hidden() && !forced) return;
      if (w.busy) return;
      w.busy = true;
      // Only a watch's first poll shows a kept answer while it asks again: later ones already showed it.
      const first = w.last === 0;
      w.last = Date.now();
      const key = keyOf(w.server, w.tool, w.input);
      const stored = w.cache !== false ? cache.get(key) : undefined;
      const stale = isRecord(w.cache) && typeof w.cache.staleTime === 'number' ? w.cache.staleTime : 0;
      try {
        if (stored && Date.now() - stored.storedAt < stale && !forced) {
          touch(key, stored, w.cache);
          tell(id, { type: 'data', result: answerOf(stored.done, { storedAt: stored.storedAt, revalidating: false }) });
          return;
        }
        if (stored && first) tell(id, { type: 'data', result: answerOf(stored.done, { storedAt: stored.storedAt, revalidating: true }) });
        const done = await flight(`watch\n${key}`, w.server, w.tool, w.input, true, true).promise;
        if (watches.get(id) !== w) return;
        learn(w.server, w.tool, done.readOnly);
        if (done.readOnly && w.cache !== false && done.result?.isError !== true) store(key, done, w.cache);
        tell(id, { type: 'data', result: answerOf(done) });
      } catch (error) {
        if (watches.get(id) !== w) return;
        const code = isRecord(error) ? String(error.code) : '';
        if (code === 'cancelled') return;
        const final = FINAL.has(code);
        tell(id, { type: 'error', error, ...(final ? { final: true } : {}) });
        if (final) return void watches.delete(id);
      } finally {
        w.busy = false;
        if (watches.get(id) === w && w.again) {
          // Invalidated while this poll ran (its answer may be from before the change): poll once more now.
          w.again = false;
          if (w.timer) clearTimeout(w.timer);
          w.timer = null;
          void poll(id, w, true);
        } else if (watches.get(id) === w && !w.timer) schedule(id, w, w.every);
      }
    }

    function watch(args: unknown[], reply: (body: { result?: unknown; error?: unknown }) => void): void {
      const [id, server, tool, input, raw] = args as [string, string, string, Record<string, unknown>, Record<string, unknown> | undefined];
      if (typeof id !== 'string' || !id) return reply({ error: err('bad_request', 'watch: an id.') });
      if (watches.has(id)) return reply({ result: null });
      if (watches.size >= WATCH_MAX) return reply({ error: err('bad_request', `At most ${WATCH_MAX} watches per view: stop one before starting another.`, { server, tool }) });
      const o = isRecord(raw) ? raw : {};
      const every = Math.min(WATCH_MAX_MS, Math.max(WATCH_MIN_MS, typeof o.refetchInterval === 'number' ? o.refetchInterval : WATCH_MIN_MS));
      const w: Watch = { server, tool, input: isRecord(input) ? input : {}, cache: (o.cache === false ? false : isRecord(o.cache) ? o.cache : undefined) as PageMcpCacheOptions | undefined, every, last: 0, timer: null, busy: false, again: false };
      watches.set(id, w);
      reply({ result: null });
      void poll(id, w);
    }

    function unwatch(id: string): void {
      const w = watches.get(id);
      if (!w) return;
      if (w.timer) clearTimeout(w.timer);
      watches.delete(id);
    }

    document.addEventListener('visibilitychange', () => {
      if (hidden()) return;
      // Shown again: each watch whose poll came due while hidden runs now, the others keep their time.
      for (const [id, w] of watches) {
        if (w.busy) continue;
        const due = w.last + w.every - Date.now();
        if (due <= 0) void poll(id, w);
        else schedule(id, w, due);
      }
    });

    function invalidate(server: unknown, tool: unknown, input: unknown): void {
      const match = (s: string, t: string, i: unknown): boolean =>
        (typeof server !== 'string' || s === server) && (typeof tool !== 'string' || t === tool) && (!isRecord(input) || stable(i) === stable(input));
      for (const [key, entry] of [...cache]) {
        const [s, t, i] = key.split('\n') as [string, string, string];
        if (match(s, t, JSON.parse(i))) {
          if (entry.gc) clearTimeout(entry.gc);
          cache.delete(key);
        }
      }
      for (const [id, w] of watches) {
        if (!match(w.server, w.tool, w.input)) continue;
        if (w.busy) w.again = true;
        else void poll(id, w, true);
      }
    }

    // ---- the other methods -----------------------------------------------------------------------------------------

    async function read(path: string, body: Record<string, unknown> | null): Promise<{ result?: unknown; error?: unknown }> {
      try {
        const r = body
          ? await fetch(host.api(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, client: host.client }), credentials: 'same-origin' })
          : await fetch(host.api(`${path}?client=${encodeURIComponent(host.client)}`), { credentials: 'same-origin' });
        const out = await r.json().catch(() => null);
        if (isRecord(out) && out.error) return { error: out.error };
        if (isRecord(out) && 'result' in out) return { result: out.result };
        return { error: err('upstream_error', `HTTP ${r.status}`, { retryable: true }) };
      } catch (e) {
        return { error: err('upstream_error', String((e as Error)?.message ?? e), { retryable: true }) };
      }
    }

    return {
      answer: (m, reply) => {
        const args: unknown[] = Array.isArray(m.args) ? m.args : [];
        const id = String(m.id ?? '');
        switch (m.method) {
          case 'callTool':
            return callTool(id, args, reply);
          case 'cancelCall':
            cancel(String(args[0] ?? ''));
            return reply({ result: null });
          case 'listTools':
            return void read('mcp/tools', typeof args[0] === 'string' ? { server: args[0] } : {}).then((out) => {
              const servers = isRecord(out.result) && Array.isArray(out.result.servers) ? out.result.servers : [];
              // Before the person allowed a connector its tools are names only: nothing to learn.
              for (const s of servers) if (isRecord(s) && s.authStatus === 'connected') learnFrom(s.server, s.tools);
              reply(out);
            });
          case 'describeTool':
            return void read('mcp/describe', { server: args[0], tool: args[1] }).then((out) => {
              if (isRecord(out.result)) learnFrom(args[0], [out.result]);
              reply(out);
            });
          case 'state':
            return void read('mcp/state', null).then(reply);
          case 'watch':
            return watch(args, reply);
          case 'unwatch':
            unwatch(String(args[0] ?? ''));
            return reply({ result: null });
          case 'invalidate':
            invalidate(args[0], args[1], args[2]);
            return reply({ result: null });
          default:
            return reply({ error: err('capability_removed', `mcp.${String(m.method)} is not served here.`) });
        }
      },
      drop: () => {
        for (const f of live) f.controller.abort();
        live.clear();
        flights.clear();
        for (const id of callers.keys()) host.ask(id, null);
        callers.clear();
        for (const w of watches.values()) if (w.timer) clearTimeout(w.timer);
        watches.clear();
        for (const entry of cache.values()) if (entry.gc) clearTimeout(entry.gc);
        cache.clear();
      },
    };
  });
})();
