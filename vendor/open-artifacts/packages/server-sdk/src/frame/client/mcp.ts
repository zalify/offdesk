/**
 * The page side of `mcp` (`use("mcp")`): loaded by the frame runtime (runtime.ts) on the page's first connector call,
 * from the page's own origin. It stays small on purpose: it checks what the page passed, carries each call to the
 * inner shell, and turns the answer into what the page gets: a result with `payload`, or a rejection (a tool that ran
 * and failed is `tool_error`, its answer on the error's `result`). The cache, the sharing of identical calls and the
 * scheduling of watches are the inner shell's (mcp-shell.ts).
 *
 * A plain script: nothing is imported but types.
 */

import type { PageMcpCacheOptions, PageMcpCallResult, PageMcpError, PageMcpErrorCode, PageMcpListResult, PageMcpToolDescription, PageMcpWatchEvent } from '@openartifactsai/protocol/page-mcp';

/** What the frame runtime hands this script. */
export interface McpPageHost {
  /** Whether the page runs inside its inner shell (else every call is refused). */
  framed: boolean;
  /** The `mcp` config of `__frame_init`: `{servers: [{server, tools}]}`. */
  config(): Record<string, unknown>;
  /** A fresh call id, with the `mcp` prefix. */
  id(): string;
  /** Posts one `__frame_cap` envelope of `mcp` (brokerGen stamped); false when it could not be posted. */
  send(id: string, method: string, args: unknown[]): boolean;
  /** Hands the shell's messages about `id` (`__frame_cap_r`, `_ack`, `_p`) to `handler`; null stops them. */
  route(id: string, handler: ((message: Record<string, unknown>) => void) | null): void;
}

/** What this script gives the frame runtime back. */
export interface McpPageModule {
  callTool(server: unknown, tool: unknown, input?: unknown, options?: unknown): Promise<PageMcpCallResult>;
  listTools(server?: unknown): Promise<PageMcpListResult>;
  describeTool(server: unknown, tool: unknown): Promise<PageMcpToolDescription>;
  watchTool(server: unknown, tool: unknown, input: unknown, handler: unknown, options?: unknown): () => void;
  invalidate(server?: unknown, tool?: unknown, input?: unknown): void;
  /** A `__frame_mcp_watch` message of the inner shell. */
  watchEvent(message: Record<string, unknown>): void;
  /** The artifact was updated under the page (`gone`: and `mcp` is no longer granted). */
  rewired(message: string, gone: boolean): void;
  /** The page is going away. */
  pagehide(): void;
}

(() => {
  'use strict';
  const register = (window as unknown as { __openArtifactsMcp?: (factory: (host: McpPageHost) => McpPageModule) => void }).__openArtifactsMcp;
  if (typeof register !== 'function') return;

  /** How long the inner shell may take to say anything about a call, ms (it acks while the person decides). */
  const ANSWER_MS = 130_000;
  /** How long a call may wait once acked (the person deciding, then the tool), ms. */
  const ACKED_MS = 900_000;
  const SHORT_MS = 70_000;
  const NAME = /^[A-Za-z0-9_.:@/-]{1,128}$/;

  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const isPlain = (v: unknown): v is Record<string, unknown> => {
    if (!isRecord(v) || Array.isArray(v)) return false;
    const proto: unknown = Object.getPrototypeOf(v);
    return proto === null || proto === Object.prototype;
  };

  /** A page's error: an `Error` carrying the code and the rest. */
  function failure(code: PageMcpErrorCode, message: string, extra: Partial<PageMcpError> = {}): Error & PageMcpError {
    return Object.assign(new Error(message), { name: 'McpError', ...extra, code, message });
  }
  /** Whatever the shell answered as an error, as one. */
  function failureOf(value: unknown, server?: string, tool?: string): Error & PageMcpError {
    const e = isRecord(value) ? value : {};
    const code = typeof e.code === 'string' ? (e.code as PageMcpErrorCode) : 'upstream_error';
    const { code: _c, message: _m, ...rest } = e;
    return failure(code, typeof e.message === 'string' ? e.message : 'The connector call failed.', { ...(server ? { server } : {}), ...(tool ? { tool } : {}), ...(rest as Partial<PageMcpError>) });
  }

  register((host) => {
    const declared = (): Array<{ server: string; tools: string[] }> => {
      const list = host.config().servers;
      return Array.isArray(list) ? list.filter((s): s is { server: string; tools: string[] } => isRecord(s) && typeof s.server === 'string' && Array.isArray(s.tools)) : [];
    };
    const isDeclared = (server: string, tool?: string): boolean => declared().some((s) => s.server === server && (tool === undefined || s.tools.includes(tool)));

    /** Checks a call's parts; the error to reject with, or the parts. */
    function parts(server: unknown, tool: unknown, input: unknown): PageMcpError | { server: string; tool: string; input: Record<string, unknown> } {
      if (typeof server !== 'string' || !NAME.test(server)) return failure('bad_request', 'mcp: server is the connector\'s name, as declared.');
      if (typeof tool !== 'string' || !NAME.test(tool)) return failure('bad_request', 'mcp: tool is the tool\'s name, as declared.', { server });
      if (input !== undefined && input !== null && !isPlain(input)) return failure('bad_request', 'mcp: input is a plain object of the tool\'s arguments.', { server, tool });
      if (!isDeclared(server, tool)) return failure('not_in_manifest', `The page does not declare ${tool} of ${server}: add it to capabilities.mcp.servers.`, { server, tool });
      let copy: Record<string, unknown>;
      try {
        copy = (input ?? {}) as Record<string, unknown>;
        JSON.stringify(copy);
      } catch {
        return failure('bad_request', 'mcp: input must be JSON (no cycles, no functions).', { server, tool });
      }
      return { server, tool, input: copy };
    }

    function cacheOf(value: unknown): PageMcpCacheOptions | undefined | PageMcpError {
      if (value === undefined || value === false) return value as PageMcpCacheOptions | undefined;
      if (!isPlain(value)) return failure('bad_request', 'cache: false, or {staleTime, gcTime, refresh}.');
      for (const key of ['staleTime', 'gcTime'] as const) {
        const n = value[key];
        if (n !== undefined && (typeof n !== 'number' || !Number.isFinite(n) || n < 0)) return failure('bad_request', `cache.${key}: ms, 0 or more.`);
      }
      if (value.refresh !== undefined && typeof value.refresh !== 'boolean') return failure('bad_request', 'cache.refresh: true or false.');
      return { ...(value.staleTime !== undefined ? { staleTime: value.staleTime as number } : {}), ...(value.gcTime !== undefined ? { gcTime: value.gcTime as number } : {}), ...(value.refresh ? { refresh: true } : {}) };
    }

    /** One answer of the inner shell turned into the page's: a tool's own failure rejects. */
    function settle(answer: unknown, server: string, tool: string): PageMcpCallResult {
      if (!isRecord(answer) || !Array.isArray(answer.content)) throw failure('upstream_error', 'The connector call answered nothing usable.', { server, tool, retryable: true });
      const result = answer as unknown as PageMcpCallResult;
      if (result.isError === true) {
        const text = result.content.find((c) => isRecord(c) && c.type === 'text' && typeof c.text === 'string');
        const { payload: _p, cache: _c, ...envelope } = result;
        throw failure('tool_error', `${tool} of ${server} failed${text ? `: ${String(text.text).slice(0, 500)}` : '.'}`, { server, tool, result: envelope });
      }
      return result;
    }

    interface Running {
      end(error: Error | null, answer?: unknown): void;
    }
    const running = new Map<string, Running>();

    function callTool(server: unknown, tool: unknown, input?: unknown, options?: unknown): Promise<PageMcpCallResult> {
      const p = parts(server, tool, input);
      if ('code' in p) return Promise.reject(p);
      if (options !== undefined && !isPlain(options)) return Promise.reject(failure('bad_request', 'callTool options: {cache, signal}.', { server: p.server, tool: p.tool }));
      const o = (options ?? {}) as Record<string, unknown>;
      const cache = cacheOf(o.cache);
      if (isRecord(cache) && 'code' in cache) return Promise.reject(Object.assign(cache, { server: p.server, tool: p.tool }));
      const signal = o.signal;
      if (signal !== undefined && !(typeof AbortSignal !== 'undefined' && signal instanceof AbortSignal)) return Promise.reject(failure('bad_request', 'callTool options.signal: an AbortSignal.', { server: p.server, tool: p.tool }));
      if (signal?.aborted) return Promise.reject(failure('cancelled', 'The call was cancelled.', { server: p.server, tool: p.tool }));
      if (!host.framed) return Promise.reject(failure('capability_disabled', 'This page is not inside its frame shell.', { server: p.server, tool: p.tool }));
      const id = host.id();
      return new Promise<PageMcpCallResult>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let over = false;
        const arm = (ms: number): void => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            host.send(host.id(), 'cancelCall', [id]);
            call.end(failure('upstream_error', `${p.tool} of ${p.server} did not answer in time.`, { server: p.server, tool: p.tool, retryable: true }));
          }, ms);
        };
        const onAbort = (): void => {
          host.send(host.id(), 'cancelCall', [id]);
          call.end(failure('cancelled', 'The call was cancelled.', { server: p.server, tool: p.tool }));
        };
        const call: Running = {
          end: (error, answer) => {
            if (over) return;
            over = true;
            if (timer) clearTimeout(timer);
            running.delete(id);
            host.route(id, null);
            signal?.removeEventListener('abort', onAbort);
            if (error) return reject(error);
            try {
              resolve(settle(answer, p.server, p.tool));
            } catch (e) {
              reject(e);
            }
          },
        };
        running.set(id, call);
        host.route(id, (m) => {
          if (m.__frame_cap_ack === true) return arm(ACKED_MS);
          if (m.__frame_cap_p === true) return arm(ACKED_MS);
          if (m.__frame_cap_r !== true) return;
          if (m.error != null) call.end(failureOf(m.error, p.server, p.tool));
          else call.end(null, m.result);
        });
        signal?.addEventListener('abort', onAbort, { once: true });
        arm(ANSWER_MS);
        if (!host.send(id, 'callTool', [p.server, p.tool, p.input, cache === undefined ? null : cache])) {
          call.end(failure('upstream_error', 'The call could not be sent.', { server: p.server, tool: p.tool, retryable: true }));
        }
      });
    }

    /** A one-answer request of the inner shell. */
    function ask<T>(method: string, args: unknown[], server?: string, tool?: string): Promise<T> {
      if (!host.framed) return Promise.reject(failure('capability_disabled', 'This page is not inside its frame shell.'));
      const id = host.id();
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          host.route(id, null);
          reject(failure('upstream_error', `mcp.${method} did not answer in time.`, { retryable: true }));
        }, SHORT_MS);
        host.route(id, (m) => {
          if (m.__frame_cap_r !== true) return;
          clearTimeout(timer);
          host.route(id, null);
          if (m.error != null) reject(failureOf(m.error, server, tool));
          else resolve(m.result as T);
        });
        if (!host.send(id, method, args)) {
          clearTimeout(timer);
          host.route(id, null);
          reject(failure('upstream_error', `mcp.${method} could not be sent.`, { retryable: true }));
        }
      });
    }

    function listTools(server?: unknown): Promise<PageMcpListResult> {
      if (server !== undefined && (typeof server !== 'string' || !NAME.test(server))) return Promise.reject(failure('bad_request', 'listTools(server?): a connector name.'));
      if (typeof server === 'string' && !isDeclared(server)) return Promise.reject(failure('not_in_manifest', `The page does not declare the connector ${server}.`, { server }));
      return ask<PageMcpListResult>('listTools', [server ?? null], server as string | undefined);
    }

    function describeTool(server: unknown, tool: unknown): Promise<PageMcpToolDescription> {
      const p = parts(server, tool, undefined);
      if ('code' in p) return Promise.reject(p);
      return ask<PageMcpToolDescription>('describeTool', [p.server, p.tool], p.server, p.tool);
    }

    interface Watch {
      server: string;
      tool: string;
      input: Record<string, unknown>;
      options: { cache?: PageMcpCacheOptions; refetchInterval?: number };
      handler: (event: PageMcpWatchEvent) => void;
    }
    const watches = new Map<string, Watch>();

    const deliver = (w: Watch, event: PageMcpWatchEvent): void => {
      try {
        w.handler(event);
      } catch (e) {
        console.error('openArtifacts.mcp.watchTool handler threw:', e);
      }
    };

    function startWatch(id: string, w: Watch): void {
      // The shell answers once (taken, or why not) and then speaks through `__frame_mcp_watch`.
      host.route(id, (m) => {
        if (m.__frame_cap_r !== true) return;
        host.route(id, null);
        if (m.error != null && watches.delete(id)) deliver(w, { type: 'error', error: failureOf(m.error, w.server, w.tool) });
      });
      if (!host.send(id, 'watch', [id, w.server, w.tool, w.input, w.options])) {
        host.route(id, null);
        watches.delete(id);
        deliver(w, { type: 'error', error: failure('upstream_error', 'The watch could not be started.', { server: w.server, tool: w.tool, retryable: true }) });
      }
    }

    function watchTool(server: unknown, tool: unknown, input: unknown, handler: unknown, options?: unknown): () => void {
      if (typeof handler !== 'function') throw failure('bad_request', 'watchTool(server, tool, input, handler, options?): handler is a function.');
      const report = (error: Error & PageMcpError): (() => void) => {
        queueMicrotask(() => deliver({ handler } as Watch, { type: 'error', error }));
        return () => undefined;
      };
      const p = parts(server, tool, input);
      if ('code' in p) return report(p as Error & PageMcpError);
      if (options !== undefined && !isPlain(options)) return report(failure('bad_request', 'watchTool options: {cache, refetchInterval}.', { server: p.server, tool: p.tool }));
      const o = (options ?? {}) as Record<string, unknown>;
      const cache = cacheOf(o.cache);
      if (isRecord(cache) && 'code' in cache) return report(Object.assign(cache as Error & PageMcpError, { server: p.server, tool: p.tool }));
      const every = o.refetchInterval;
      if (every !== undefined && (typeof every !== 'number' || !Number.isFinite(every) || every <= 0)) return report(failure('bad_request', 'refetchInterval: ms between polls.', { server: p.server, tool: p.tool }));
      if (!host.framed) return report(failure('capability_disabled', 'This page is not inside its frame shell.', { server: p.server, tool: p.tool }));
      const id = host.id();
      const w: Watch = { ...p, handler: handler as Watch['handler'], options: { ...(cache !== undefined ? { cache: cache as PageMcpCacheOptions } : {}), ...(every !== undefined ? { refetchInterval: every as number } : {}) } };
      watches.set(id, w);
      startWatch(id, w);
      return () => {
        if (!watches.delete(id)) return;
        host.route(id, null);
        host.send(host.id(), 'unwatch', [id]);
      };
    }

    function invalidate(server?: unknown, tool?: unknown, input?: unknown): void {
      if (server !== undefined && typeof server !== 'string') throw failure('bad_request', 'invalidate(server?, tool?, input?): server is a name.');
      if (tool !== undefined && typeof tool !== 'string') throw failure('bad_request', 'invalidate(server?, tool?, input?): tool is a name.');
      if (input !== undefined && !isPlain(input)) throw failure('bad_request', 'invalidate(server?, tool?, input?): input is a plain object.');
      if (!host.framed) return;
      host.send(host.id(), 'invalidate', [server ?? null, tool ?? null, input ?? null]);
    }

    return {
      callTool,
      listTools,
      describeTool,
      watchTool,
      invalidate,
      watchEvent: (m) => {
        const id = typeof m.watch === 'string' ? m.watch : '';
        const w = watches.get(id);
        const ev = isRecord(m.ev) ? m.ev : null;
        if (!w || !ev) return;
        if (ev.type === 'error') {
          // A failure the shell will not poll past (the page must change something first) ends the watch.
          if (ev.final === true) watches.delete(id);
          return deliver(w, { type: 'error', error: failureOf(ev.error, w.server, w.tool) });
        }
        if (ev.type !== 'data') return;
        try {
          deliver(w, { type: 'data', result: settle(ev.result, w.server, w.tool) });
        } catch (error) {
          deliver(w, { type: 'error', error: error as Error & PageMcpError });
        }
      },
      rewired: (message, gone) => {
        for (const r of [...running.values()]) r.end(gone ? failure('capability_removed', 'This version of the artifact no longer declares mcp.') : failure('upstream_error', message, { retryable: true }));
        for (const [id, w] of [...watches]) {
          if (gone) {
            watches.delete(id);
            deliver(w, { type: 'error', error: failure('capability_removed', 'This version of the artifact no longer declares mcp.', { server: w.server, tool: w.tool }) });
          } else if (!isDeclared(w.server, w.tool)) {
            watches.delete(id);
            deliver(w, { type: 'error', error: failure('not_in_manifest', `This version of the artifact no longer declares ${w.tool} of ${w.server}.`, { server: w.server, tool: w.tool }) });
          } else {
            // The inner shell dropped its watches with the old version: this view's start again.
            startWatch(id, w);
          }
        }
      },
      pagehide: () => {
        for (const r of [...running.values()]) r.end(failure('cancelled', 'The page was closed.'));
        for (const id of [...watches.keys()]) host.send(host.id(), 'unwatch', [id]);
        watches.clear();
      },
    };
  });
})();
