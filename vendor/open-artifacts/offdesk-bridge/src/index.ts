/**
 * Browser-side Open Artifacts engine bridge for Offdesk.
 *
 * Runs `@openartifactsai/docs-core` and `@openartifactsai/wasm-sheets` right in
 * the Offdesk host window so ALL 9 Open Artifacts types (including Docs and
 * Sheets) work natively against Offdesk Hub's plain-file REST store with zero
 * external daemon and zero Node.js runtime in production.
 */

import {
  type Block,
  type DocState,
  type Session,
  applyOps,
  blocksToMarkdown,
  docFromDisk,
  docToDisk,
  newBlock,
  suggestionAsOf,
} from '@openartifactsai/docs-core';
import {
  applyEdits,
  clockReading,
  describeEngine,
  personId,
} from '@openartifactsai/sheets-core';
import { loadSheetsEngine, type EngineSession, type SheetsEngine } from '@openartifactsai/wasm-sheets';

export interface HostFileStore {
  readText(path: string): Promise<string | null>;
  publish(writes: Record<string, string>, deletes?: string[]): Promise<void>;
  onExternalFilesChanged?(listener: () => void): () => void;
}

export interface HostActor {
  id: string;
  name: string;
}

type Json = Record<string, unknown>;

// ============================================================================
// Docs Bridge (`doc` capability over `@openartifactsai/docs-core`)
// ============================================================================

interface StoredDocManifest {
  id: string;
  name: string;
  created?: string;
  head: number;
  updated: string;
  files: Array<{
    id: string;
    name: string;
    order: string;
    subtabOf?: string;
    rev: number;
    content: { kind: 'node'; id: string; engine: 'prose' };
  }>;
  enums: Array<{
    id: string;
    name: string;
    options: Array<{ name: string; order: number; disabled: boolean; color?: string }>;
  }>;
  display?: Json;
}

function makeEmptyTabDoc(): { rev: number; blocks: unknown[] } {
  const sess: Session = { id: 'init', next: 1 };
  const para = newBlock(sess, 'paragraph', [], {});
  return { rev: 1, blocks: docToDisk({ rev: 1, blocks: [para] }).blocks };
}

function defaultDocManifest(artifactId: string, title: string): StoredDocManifest {
  const now = new Date().toISOString();
  return {
    id: artifactId,
    name: title || 'Untitled Doc',
    created: now,
    head: 1,
    updated: now,
    files: [
      {
        id: 't1',
        name: 'Tab 1',
        order: 'a0',
        rev: 1,
        content: { kind: 'node', id: 'n_t1', engine: 'prose' },
      },
    ],
    enums: [],
  };
}

export function createDocBridge(opts: {
  artifactId: string;
  title: string;
  actor: HostActor;
  store: HostFileStore;
  emitFrame: (frame: unknown) => void;
}) {
  let manifest: StoredDocManifest | null = null;
  const tabs = new Map<string, DocState>();
  let sessCounter = 1;
  let seq = 1;

  async function ensureLoaded(): Promise<StoredDocManifest> {
    if (manifest) return manifest;
    const raw = await opts.store.readText('doc/doc.json');
    if (raw) {
      try {
        manifest = JSON.parse(raw) as StoredDocManifest;
      } catch {
        manifest = defaultDocManifest(opts.artifactId, opts.title);
      }
    } else {
      manifest = defaultDocManifest(opts.artifactId, opts.title);
      const tabDisk = makeEmptyTabDoc();
      await opts.store.publish({
        'doc/doc.json': JSON.stringify(manifest, null, 2) + '\n',
        'doc/tabs/t1.json': JSON.stringify(tabDisk, null, 2) + '\n',
      });
    }
    return manifest;
  }

  async function loadTab(tabId: string): Promise<DocState> {
    const cached = tabs.get(tabId);
    if (cached) return cached;
    const raw = await opts.store.readText(`doc/tabs/${tabId}.json`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { rev?: number; blocks?: unknown[]; suggestions?: Record<string, unknown> };
        const state = docFromDisk(parsed as Parameters<typeof docFromDisk>[0]);
        tabs.set(tabId, state);
        return state;
      } catch {
        // fall through to empty tab
      }
    }
    const empty = docFromDisk(makeEmptyTabDoc() as Parameters<typeof docFromDisk>[0]);
    tabs.set(tabId, empty);
    return empty;
  }

  function listSuggestions(state: DocState) {
    const map = state.suggestions ?? {};
    return Object.entries(map).map(([id, info]) => ({
      id,
      by: info.by,
      name: info.by === opts.actor.id ? opts.actor.name : info.by,
      at: info.at,
      via: info.via,
      mine: info.by === opts.actor.id,
      asOf: suggestionAsOf(state, id),
    }));
  }

  return {
    async session(_req: { client: string }) {
      const proj = await ensureLoaded();
      const sess = `u${sessCounter++}`;
      return {
        sess,
        next: 1,
        writable: true,
        commentable: true,
        me: { id: opts.actor.id, name: opts.actor.name },
        project: proj,
        people: { [opts.actor.id]: opts.actor.name },
      };
    },

    async read(req: { tab: string }) {
      await ensureLoaded();
      const state = await loadTab(req.tab);
      const disk = docToDisk(state);
      return {
        tab: req.tab,
        rev: state.rev,
        doc: disk,
        suggestions: listSuggestions(state),
      };
    },

    async call(req: { verb: string; object?: string; target?: string; body?: Json; members?: Json[] }) {
      const proj = await ensureLoaded();
      const members: Json[] = req.verb === 'batch' && Array.isArray(req.members) ? req.members : [req as unknown as Json];
      const results: Json[] = [];
      const writes: Record<string, string> = {};
      const changedTabs = new Set<string>();
      let projectChanged = false;

      for (const m of members) {
        const verb = String(m.verb ?? '');
        const obj = String(m.object ?? '');
        const body = (m.body ?? {}) as Json;
        const target = typeof m.target === 'string' ? m.target : undefined;

        if (obj === 'node' && verb === 'update') {
          const tabEntry = proj.files.find((f) => f.content.id === target || f.id === target) ?? proj.files[0];
          if (!tabEntry) throw new Error('Tab not found');
          const state = await loadTab(tabEntry.id);
          const ops = Array.isArray(body.ops) ? (body.ops as unknown[]) : [];
          const sessId = typeof body.sess === 'string' ? body.sess : 'u1';
          const session: Session = { id: sessId, next: typeof body.next === 'number' ? body.next : seq++ };
          const writer = { id: opts.actor.id, name: opts.actor.name, via: 'user' as const };
          const nextState = applyOps(state, ops as Parameters<typeof applyOps>[1], session, writer);
          nextState.rev = state.rev + 1;
          tabs.set(tabEntry.id, nextState);
          tabEntry.rev = nextState.rev;
          proj.head += 1;
          proj.updated = new Date().toISOString();
          const disk = docToDisk(nextState);
          writes[`doc/tabs/${tabEntry.id}.json`] = JSON.stringify(disk, null, 2) + '\n';
          writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
          changedTabs.add(tabEntry.id);
          projectChanged = true;
          results.push({
            ok: true,
            rev: nextState.rev,
            tab: tabEntry.id,
            doc: disk,
            suggestions: listSuggestions(nextState),
          });
        } else if (obj === 'project' && verb === 'update') {
          if (typeof body.name === 'string' && body.name.trim()) proj.name = body.name.trim();
          if (body.display && typeof body.display === 'object') {
            proj.display = { ...(proj.display ?? {}), ...(body.display as Json) };
          }
          proj.head += 1;
          proj.updated = new Date().toISOString();
          writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
          projectChanged = true;
          results.push({ ok: true, project: proj });
        } else if (obj === 'file' && verb === 'create') {
          const tabId = `t${Date.now().toString(36)}${seq++}`;
          const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : `Tab ${proj.files.length + 1}`;
          const order = typeof body.order === 'string' ? body.order : `a${proj.files.length}`;
          const entry = {
            id: tabId,
            name,
            order,
            ...(typeof body.subtabOf === 'string' ? { subtabOf: body.subtabOf } : {}),
            rev: 1,
            content: { kind: 'node' as const, id: `n_${tabId}`, engine: 'prose' as const },
          };
          proj.files.push(entry);
          proj.head += 1;
          proj.updated = new Date().toISOString();
          const disk = makeEmptyTabDoc();
          tabs.set(tabId, docFromDisk(disk as Parameters<typeof docFromDisk>[0]));
          writes[`doc/tabs/${tabId}.json`] = JSON.stringify(disk, null, 2) + '\n';
          writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
          changedTabs.add(tabId);
          projectChanged = true;
          results.push({ ok: true, file: entry, project: proj });
        } else if (obj === 'file' && verb === 'update') {
          const entry = proj.files.find((f) => f.id === target);
          if (entry) {
            if (typeof body.name === 'string' && body.name.trim()) entry.name = body.name.trim();
            if (typeof body.order === 'string') entry.order = body.order;
            proj.head += 1;
            proj.updated = new Date().toISOString();
            writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
            projectChanged = true;
            results.push({ ok: true, file: entry, project: proj });
          } else {
            results.push({ ok: false, error: 'Tab not found' });
          }
        } else if (obj === 'file' && verb === 'delete') {
          proj.files = proj.files.filter((f) => f.id !== target);
          if (target) tabs.delete(target);
          proj.head += 1;
          proj.updated = new Date().toISOString();
          writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
          projectChanged = true;
          results.push({ ok: true, project: proj });
        } else {
          results.push({ ok: true, project: proj });
        }
      }

      if (Object.keys(writes).length > 0) {
        await opts.store.publish(writes);
        opts.emitFrame({
          head: proj.head,
          project: projectChanged ? proj : undefined,
          tabs: Array.from(changedTabs),
        });
      }

      return req.verb === 'batch' ? { results, head: proj.head } : (results[0] ?? { ok: true });
    },

    async history(_req: Json) {
      return { versions: [] };
    },

    async version(_req: Json) {
      return { doc: makeEmptyTabDoc() };
    },

    async restore(_req: Json) {
      return { ok: true };
    },

    async importFile(_req: Json) {
      return { ok: false, error: 'Import is not supported in browser-only mode yet.' };
    },

    async exportFile(req: { format?: string; tab?: string }) {
      const proj = await ensureLoaded();
      const tabId = req.tab ?? proj.files[0]?.id ?? 't1';
      const state = await loadTab(tabId);
      const md = blocksToMarkdown(state.blocks as Block[], { enums: proj.enums });
      const bytes = new TextEncoder().encode(md);
      return {
        name: `${proj.name || 'document'}.${req.format === 'text' ? 'txt' : 'md'}`,
        mime: req.format === 'text' ? 'text/plain; charset=utf-8' : 'text/markdown; charset=utf-8',
        bytes,
      };
    },
  };
}

// ============================================================================
// Sheets Bridge (`sheet` capability over `@openartifactsai/wasm-sheets`)
// ============================================================================

interface StoredSheetMeta {
  id: string;
  createdAt: string;
  title: string;
}

interface StoredEdit {
  revision: number;
  v: number;
  base: number;
  ops: unknown[];
  opId?: string;
  by: string;
  at: string;
}

let sharedEnginePromise: Promise<SheetsEngine> | null = null;

function getSharedSheetsEngine(wasmUrl: string): Promise<SheetsEngine> {
  if (!sharedEnginePromise) {
    sharedEnginePromise = loadSheetsEngine(wasmUrl);
  }
  return sharedEnginePromise;
}

export function createSheetBridge(opts: {
  artifactId: string;
  title: string;
  actor: HostActor;
  wasmUrl: string;
  store: HostFileStore;
  emitFrame: (frame: unknown) => void;
}) {
  let meta: StoredSheetMeta | null = null;
  let edits: StoredEdit[] = [];
  let versionNames: Record<string, string> = {};
  let session: EngineSession | null = null;
  const myPersonId = personId(opts.actor.id);

  async function ensureLoaded(): Promise<{ meta: StoredSheetMeta; session: EngineSession }> {
    if (meta && session) return { meta, session };
    const engine = await getSharedSheetsEngine(opts.wasmUrl);
    const rawMeta = await opts.store.readText('sheet/sheet.json');
    if (rawMeta) {
      try {
        meta = JSON.parse(rawMeta) as StoredSheetMeta;
      } catch {
        meta = { id: opts.artifactId, createdAt: new Date().toISOString(), title: opts.title };
      }
    } else {
      meta = { id: opts.artifactId, createdAt: new Date().toISOString(), title: opts.title };
      await opts.store.publish({
        'sheet/sheet.json': JSON.stringify(meta, null, 2) + '\n',
        'sheet/edits.jsonl': '',
      });
    }

    const rawEdits = await opts.store.readText('sheet/edits.jsonl');
    edits = [];
    if (rawEdits) {
      for (const line of rawEdits.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          edits.push(JSON.parse(trimmed) as StoredEdit);
        } catch {
          // ignore partial trailing line
        }
      }
    }

    const rawNames = await opts.store.readText('sheet/version-names.json');
    if (rawNames) {
      try {
        versionNames = JSON.parse(rawNames) as Record<string, string>;
      } catch {
        versionNames = {};
      }
    }

    session = engine.session();
    if (edits.length > 0) {
      const allOps = edits.flatMap((e) => e.ops);
      session.answerJson(JSON.stringify({ kind: 'apply', ops: allOps }));
    }

    // Emit initial snapshot + clock frame to the editor page
    const clock = clockReading(null);
    opts.emitFrame({
      phase: 'snapshot',
      revision: edits.length,
      workbookId: meta.id,
      title: meta.title,
      clock,
      widgets: [],
      versionNames,
      viewer: { personId: myPersonId, canEdit: true, isOwner: true },
      takesConnectedTables: false,
    });
    opts.emitFrame({ phase: 'clock', ...clock });

    return { meta, session };
  }

  return {
    async read(req: Json) {
      const { session: s } = await ensureLoaded();
      const kind = String(req.kind ?? '');
      if (kind === 'loadPage') {
        const from = typeof req.from === 'number' ? req.from : 0;
        const limit = typeof req.limit === 'number' ? Math.min(req.limit, 500) : 200;
        const slice = edits.slice(from, from + limit);
        return {
          kind: 'loadPage',
          from,
          edits: slice.map((e) => ({
            revision: e.revision,
            v: e.v,
            base: e.base,
            ops: e.ops,
            actor: { personId: e.by === 'agent' ? personId('agent') : myPersonId, isAgent: e.by === 'agent' },
            at: e.at,
          })),
          done: from + slice.length >= edits.length,
          revision: edits.length,
        };
      }
      if (kind === 'describe') {
        return describeEngine(s);
      }
      const raw = s.answerJson(JSON.stringify(req));
      return JSON.parse(raw);
    },

    async send(req: Json) {
      const { session: s } = await ensureLoaded();
      if (req.kind === 'setVersionName') {
        const rev = Number(req.revision);
        const name = typeof req.name === 'string' ? req.name.trim() : '';
        if (name) versionNames[String(rev)] = name;
        else delete versionNames[String(rev)];
        await opts.store.publish({
          'sheet/version-names.json': JSON.stringify(versionNames, null, 2) + '\n',
        });
        return { kind: 'versionNamed', revision: rev, name: name || null };
      }

      if (Array.isArray(req.edits)) {
        const applied = applyEdits(s, req.edits as Parameters<typeof applyEdits>[1]);
        const ops = Array.isArray((applied as { ops?: unknown[] }).ops)
          ? (applied as { ops: unknown[] }).ops
          : [];
        const nextRev = edits.length + 1;
        const entry: StoredEdit = {
          revision: nextRev,
          v: 1,
          base: typeof req.base === 'number' ? req.base : edits.length,
          ops,
          ...(typeof req.opId === 'string' ? { opId: req.opId } : {}),
          by: opts.actor.id,
          at: new Date().toISOString(),
        };
        edits.push(entry);
        const jsonl = edits.map((e) => JSON.stringify(e)).join('\n') + '\n';
        await opts.store.publish({ 'sheet/edits.jsonl': jsonl });
        opts.emitFrame({
          phase: 'edit',
          revision: nextRev,
          v: entry.v,
          base: entry.base,
          ops: entry.ops,
          actor: { personId: myPersonId, isAgent: false },
        });
        return { kind: 'saved', revision: nextRev };
      }

      const ops = Array.isArray(req.ops) ? req.ops : [];
      const ans = JSON.parse(s.answerJson(JSON.stringify({ kind: 'apply', ops }))) as Json;
      if (ans.kind !== 'applied') {
        return { kind: 'refused', refusal: String(ans.refusal ?? 'changedSince'), revision: edits.length };
      }
      const nextRev = edits.length + 1;
      const entry: StoredEdit = {
        revision: nextRev,
        v: typeof req.v === 'number' ? req.v : 1,
        base: typeof req.base === 'number' ? req.base : edits.length,
        ops,
        ...(typeof req.opId === 'string' ? { opId: req.opId } : {}),
        by: opts.actor.id,
        at: new Date().toISOString(),
      };
      edits.push(entry);
      const jsonl = edits.map((e) => JSON.stringify(e)).join('\n') + '\n';
      await opts.store.publish({ 'sheet/edits.jsonl': jsonl });
      opts.emitFrame({
        phase: 'edit',
        revision: nextRev,
        v: entry.v,
        base: entry.base,
        ops: entry.ops,
        actor: { personId: myPersonId, isAgent: false },
      });
      return { kind: 'saved', revision: nextRev };
    },

    async widget(_req: Json) {
      return { ok: true, widgets: [] };
    },

    async importFile(_req: Json) {
      return { ok: false, error: 'File import is handled via agent or CSV paste.' };
    },

    dispose() {
      session?.free();
      session = null;
    },
  };
}
