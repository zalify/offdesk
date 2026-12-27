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
  type DiskDoc,
  type DocState,
  type Session,
  applyOps,
  blocksToMarkdown,
  docFromDisk,
  docToDisk,
  newBlock,
  parseMarkdown,
  suggestionAsOf,
} from '@openartifactsai/docs-core';
import {
  AgentError,
  type Engine,
  type EngineSession,
  applyEdits,
  clockReading,
  describeEngine,
  engineOf,
  personId,
  recordEdits,
  workbookOf,
} from '@openartifactsai/sheets-core';
import { loadSheetsEngine } from '@openartifactsai/wasm-sheets';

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

function makeEmptyTabDoc(): DiskDoc {
  const para = newBlock('paragraph', 'init.1');
  return docToDisk({ rev: 1, blocks: [para] });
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
        order: 'V',
        rev: 1,
        content: { kind: 'node', id: 'n_t1', engine: 'prose' },
      },
    ],
    enums: [],
  };
}

/**
 * Convert a Markdown document into initial Open Artifacts `docs` files
 * (`doc/doc.json` + `doc/tabs/t1.json`) right in the browser using
 * `@openartifactsai/docs-core`'s lenient Markdown parser.
 */
export function markdownToDocFiles(opts: {
  title: string;
  markdown: string;
  actor?: HostActor;
}): Record<string, string> {
  const title = (opts.title || 'Untitled Doc').trim() || 'Untitled Doc';
  const manifest = defaultDocManifest('doc', title);
  let seq = 1;
  const ids = { take: () => `md.${seq++}` };
  let blocks: Block[] = [];
  const raw = (opts.markdown || '').trim();
  if (raw) {
    try {
      blocks = parseMarkdown(raw, ids, {}, {
        lenient: true,
        me: opts.actor ? { id: opts.actor.id, name: opts.actor.name } : undefined,
      });
    } catch {
      blocks = [];
    }
  }
  if (blocks.length === 0) {
    blocks = [newBlock('paragraph', 'init.1')];
  }
  const tabDisk = docToDisk({ rev: 1, blocks });
  return {
    'doc/doc.json': JSON.stringify(manifest, null, 2) + '\n',
    'doc/tabs/t1.json': JSON.stringify(tabDisk, null, 2) + '\n',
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
  const sessions = new Map<string, Session>();
  let sessCounter = 1;
  let seq = 1;

  async function ensureLoaded(): Promise<StoredDocManifest> {
    if (manifest) return manifest;
    const raw = await opts.store.readText('doc/doc.json');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as StoredDocManifest;
        if (parsed && Array.isArray(parsed.files) && parsed.files.length > 0) {
          manifest = {
            ...parsed,
            enums: Array.isArray(parsed.enums) ? parsed.enums : [],
          };
        } else {
          manifest = defaultDocManifest(opts.artifactId, opts.title);
        }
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
        const parsed = JSON.parse(raw) as DiskDoc;
        const state = docFromDisk(parsed);
        tabs.set(tabId, state);
        return state;
      } catch {
        // fall through to empty tab
      }
    }
    const empty = docFromDisk(makeEmptyTabDoc());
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

  function resolveSession(sessId: string): Session {
    let s = sessions.get(sessId);
    if (!s) {
      s = { sess: sessId, next: 1 };
      sessions.set(sessId, s);
    }
    return s;
  }

  function resolveRefId(raw: unknown, lids: Map<string, string>): string | undefined {
    if (typeof raw !== 'string') return undefined;
    if (raw.startsWith('$lid:')) return lids.get(raw.slice(5));
    return raw;
  }

  function extractMember(raw: Json, lids: Map<string, string>) {
    const verb = String(raw.verb ?? '');
    const ref = raw.ref && typeof raw.ref === 'object' ? (raw.ref as Json) : null;
    const object = String(raw.object ?? ref?.object ?? '');
    const target = resolveRefId(ref?.id ?? raw.target, lids);
    const payload =
      raw.payload && typeof raw.payload === 'object'
        ? (raw.payload as Json)
        : raw.body && typeof raw.body === 'object'
          ? (raw.body as Json)
          : {};
    const lid = typeof raw.$lid === 'string' ? raw.$lid : undefined;
    return { verb, object, target, payload, lid };
  }

  return {
    async session(_req?: { client?: string }) {
      const proj = await ensureLoaded();
      const sess = `u${sessCounter++}`;
      sessions.set(sess, { sess, next: 1 });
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

    async read(req: string | { tab: string }) {
      const proj = await ensureLoaded();
      const tabId = typeof req === 'string' ? req : String(req?.tab ?? proj.files[0]?.id ?? 't1');
      const state = await loadTab(tabId);
      const disk = docToDisk(state);
      return {
        tab: tabId,
        rev: state.rev,
        doc: disk,
        suggestions: listSuggestions(state),
      };
    },

    async call(req: Json) {
      const proj = await ensureLoaded();
      const sessId = typeof req.sess === 'string' && req.sess ? req.sess : 'u1';
      const opId = typeof req.opId === 'string' ? req.opId : undefined;
      const writeSession = resolveSession(sessId);
      const isBatch = Array.isArray(req.batch) || (req.verb === 'batch' && Array.isArray(req.members));
      const members: Json[] = Array.isArray(req.batch)
        ? (req.batch as Json[])
        : req.member && typeof req.member === 'object'
          ? [req.member as Json]
          : req.verb === 'batch' && Array.isArray(req.members)
            ? (req.members as Json[])
            : [req];

      const lids = new Map<string, string>([['p', proj.id]]);
      const acks: Json[] = [];
      const writes: Record<string, string> = {};
      const changedTabs = new Map<string, number>();
      let projectChanged = false;
      let enumsChanged = false;

      for (let i = 0; i < members.length; i++) {
        const m = members[i] ?? {};
        const { verb, object, target, payload, lid } = extractMember(m, lids);

        if (object === 'node' && verb === 'update') {
          const tabEntry =
            proj.files.find((f) => f.content.id === target || f.id === target) ?? proj.files[0];
          if (!tabEntry) {
            return { verdict: 'deny', reason: 'absent', detail: 'Tab not found', index: i };
          }
          const state = await loadTab(tabEntry.id);
          const ops = Array.isArray(payload.ops) ? (payload.ops as unknown[]) : [];
          let applied;
          try {
            applied = applyOps(state, ops, writeSession, {
              author: opts.actor.id,
              markdown: { me: { id: opts.actor.id, name: opts.actor.name } },
            });
          } catch (error) {
            const code =
              error && typeof error === 'object' && 'code' in error
                ? String((error as { code?: unknown }).code)
                : 'refused';
            const detail = error instanceof Error ? error.message : String(error);
            return { verdict: 'deny', reason: code, detail, index: i };
          }
          if (applied.changed) {
            applied.doc.rev = state.rev + 1;
            tabs.set(tabEntry.id, applied.doc);
            tabEntry.rev = applied.doc.rev;
            proj.head += 1;
            proj.updated = new Date().toISOString();
            const disk = docToDisk(applied.doc);
            writes[`doc/tabs/${tabEntry.id}.json`] = JSON.stringify(disk, null, 2) + '\n';
            writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
            changedTabs.set(tabEntry.id, applied.doc.rev);
            projectChanged = true;
          }
          acks.push({
            verdict: 'allow',
            diff: [],
            rev: applied.doc.rev,
            session: writeSession.sess,
            results: applied.results,
            ...(applied.changed ? {} : { noop: true }),
          });
        } else if (object === 'project' && verb === 'update') {
          const patches = Array.isArray(payload.patches) ? (payload.patches as Json[]) : [];
          if (patches.length > 0) {
            for (const p of patches) {
              const path = Array.isArray(p.path) ? p.path.map(String) : [];
              const op = String(p.op ?? '');
              if (path[0] === 'name' && op === 'set' && typeof p.value === 'string' && p.value.trim()) {
                proj.name = p.value.trim();
              } else if (path[0] === 'display') {
                const key = path[1];
                if (op === 'delete') {
                  if (key && proj.display) delete proj.display[key];
                  else if (!key) proj.display = undefined;
                } else if (op === 'set') {
                  if (key) proj.display = { ...(proj.display ?? {}), [key]: p.value };
                  else if (p.value && typeof p.value === 'object') proj.display = p.value as Json;
                }
              } else if (path[0] === 'tabs' && path[1]) {
                const tabId = resolveRefId(path[1], lids) ?? path[1];
                const entry = proj.files.find((f) => f.id === tabId);
                if (entry) {
                  const field = path[2];
                  if (op === 'delete' && field === 'subtabOf') {
                    delete entry.subtabOf;
                  } else if (op === 'set') {
                    const fields: Json =
                      field !== undefined
                        ? { [field]: p.value }
                        : p.value && typeof p.value === 'object'
                          ? (p.value as Json)
                          : {};
                    if (typeof fields.name === 'string' && fields.name.trim()) entry.name = fields.name.trim();
                    if (typeof fields.order === 'string' && fields.order) entry.order = fields.order;
                    if ('subtabOf' in fields) {
                      if (typeof fields.subtabOf === 'string' && fields.subtabOf) {
                        entry.subtabOf = resolveRefId(fields.subtabOf, lids) ?? fields.subtabOf;
                      } else {
                        delete entry.subtabOf;
                      }
                    }
                  }
                }
              }
            }
          } else {
            if (typeof payload.name === 'string' && payload.name.trim()) proj.name = payload.name.trim();
            if (payload.display && typeof payload.display === 'object') {
              proj.display = { ...(proj.display ?? {}), ...(payload.display as Json) };
            }
          }
          proj.head += 1;
          proj.updated = new Date().toISOString();
          writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
          projectChanged = true;
          acks.push({ verdict: 'allow', diff: [] });
        } else if (object === 'file' && verb === 'create') {
          const val = payload.value && typeof payload.value === 'object' ? (payload.value as Json) : payload;
          const tabId = `t${Date.now().toString(36)}${seq++}`;
          const nodeId = `n_${tabId}`;
          const rawName = val.birthName ?? val.name;
          const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : `Tab ${proj.files.length + 1}`;
          const order = typeof val.order === 'string' && val.order ? val.order : `V${seq}`;
          const entry = {
            id: tabId,
            name,
            order,
            ...(typeof val.subtabOf === 'string' ? { subtabOf: val.subtabOf } : {}),
            rev: 1,
            content: { kind: 'node' as const, id: nodeId, engine: 'prose' as const },
          };
          proj.files.push(entry);
          proj.head += 1;
          proj.updated = new Date().toISOString();
          const disk = makeEmptyTabDoc();
          tabs.set(tabId, docFromDisk(disk));
          writes[`doc/tabs/${tabId}.json`] = JSON.stringify(disk, null, 2) + '\n';
          writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
          changedTabs.set(tabId, 1);
          projectChanged = true;
          if (lid) lids.set(lid, tabId);
          acks.push({ verdict: 'allow', diff: [], minted: tabId, body: nodeId });
        } else if (object === 'node' && verb === 'create') {
          const parent = payload.parent && typeof payload.parent === 'object' ? (payload.parent as Json) : null;
          const parentId = resolveRefId(parent?.id, lids);
          const tabEntry = proj.files.find((f) => f.id === parentId) ?? proj.files[proj.files.length - 1];
          const nodeId = tabEntry?.content.id ?? `n_${Date.now().toString(36)}`;
          if (lid) lids.set(lid, nodeId);
          acks.push({ verdict: 'allow', diff: [], minted: nodeId, rev: tabEntry?.rev ?? 1 });
        } else if (object === 'file' && verb === 'update') {
          const entry = proj.files.find((f) => f.id === target);
          if (entry) {
            const val = payload.value && typeof payload.value === 'object' ? (payload.value as Json) : payload;
            if (typeof val.name === 'string' && val.name.trim()) entry.name = val.name.trim();
            if (typeof val.order === 'string' && val.order) entry.order = val.order;
            proj.head += 1;
            proj.updated = new Date().toISOString();
            writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
            projectChanged = true;
            acks.push({ verdict: 'allow', diff: [] });
          } else {
            return { verdict: 'deny', reason: 'absent', detail: 'Tab not found', index: i };
          }
        } else if (object === 'file' && verb === 'delete') {
          if (proj.files.length > 1) {
            proj.files = proj.files.filter((f) => f.id !== target);
            if (target) tabs.delete(target);
            proj.head += 1;
            proj.updated = new Date().toISOString();
            writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
            projectChanged = true;
          }
          acks.push({ verdict: 'allow', diff: [] });
        } else if (object === 'enum' && (verb === 'create' || verb === 'update')) {
          const val = payload.value && typeof payload.value === 'object' ? (payload.value as Json) : payload;
          const enumId = verb === 'update' && target ? target : `e${Date.now().toString(36)}${seq++}`;
          const options = Array.isArray(val.options)
            ? (val.options as Array<Record<string, unknown>>).map((o, idx) => ({
                name: String(o?.name ?? o ?? ''),
                order: typeof o?.order === 'number' ? o.order : idx,
                disabled: o?.disabled === true,
                ...(typeof o?.color === 'string' ? { color: o.color } : {}),
              }))
            : [];
          const nextEnum = { id: enumId, name: String(val.name ?? 'Options'), options };
          const existingIdx = proj.enums.findIndex((e) => e.id === enumId);
          if (existingIdx >= 0) proj.enums[existingIdx] = nextEnum;
          else proj.enums.push(nextEnum);
          proj.head += 1;
          proj.updated = new Date().toISOString();
          writes['doc/doc.json'] = JSON.stringify(proj, null, 2) + '\n';
          enumsChanged = true;
          if (lid) lids.set(lid, enumId);
          acks.push({ verdict: 'allow', diff: [], minted: enumId });
        } else if (object === 'project' && verb === 'read') {
          acks.push({ verdict: 'allow', diff: [], value: proj });
        } else {
          acks.push({ verdict: 'allow', diff: [] });
        }
      }

      if (Object.keys(writes).length > 0) {
        await opts.store.publish(writes);
        for (const [tabId, rev] of changedTabs.entries()) {
          opts.emitFrame({ kind: 'tab', tab: tabId, rev, by: 'person', sess: sessId, ...(opId ? { opId } : {}) });
        }
        if (projectChanged) {
          opts.emitFrame({ kind: 'project', project: proj });
        }
        if (enumsChanged) {
          opts.emitFrame({ kind: 'enums', enums: proj.enums });
        }
      }

      if (isBatch) {
        return { verdict: 'allow', diff: [], acks };
      }
      return acks[0] ?? { verdict: 'allow', diff: [] };
    },

    async history(req: string | { tab?: string }) {
      const proj = await ensureLoaded();
      const tabId = typeof req === 'string' ? req : String(req?.tab ?? proj.files[0]?.id ?? 't1');
      const state = await loadTab(tabId);
      return { tab: tabId, rev: state.rev, versions: [] };
    },

    async version(tab: string | { tab?: string; rev?: number }, revArg?: number) {
      const proj = await ensureLoaded();
      const tabId = typeof tab === 'string' ? tab : String(tab?.tab ?? proj.files[0]?.id ?? 't1');
      const state = await loadTab(tabId);
      return { tab: tabId, rev: typeof revArg === 'number' ? revArg : state.rev, doc: docToDisk(state) };
    },

    async restore(_req?: Json) {
      return { ok: true };
    },

    async importFile(_name?: unknown, _bytes?: unknown, _tabName?: unknown) {
      return { ok: false, error: 'Import is not supported in browser-only mode yet.' };
    },

    async exportFile(req: { format?: string; tab?: string }) {
      const proj = await ensureLoaded();
      const tabId = req?.tab ?? proj.files[0]?.id ?? 't1';
      const state = await loadTab(tabId);
      const md = blocksToMarkdown(state.blocks as Block[], {});
      const bytes = new TextEncoder().encode(md);
      return {
        name: `${proj.name || 'document'}.${req?.format === 'text' ? 'txt' : 'md'}`,
        mime: req?.format === 'text' ? 'text/plain; charset=utf-8' : 'text/markdown; charset=utf-8',
        bytes,
        notes: [],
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

let sharedEnginePromise: Promise<Engine> | null = null;

function getSharedSheetsEngine(wasmUrl: string): Promise<Engine> {
  if (!sharedEnginePromise) {
    sharedEnginePromise = loadSheetsEngine(wasmUrl)
      .then((raw) => engineOf(raw))
      .catch((err) => {
        sharedEnginePromise = null;
        throw err;
      });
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
  let engineRef: Engine | null = null;
  let session: EngineSession | null = null;
  let newestFormatVersion = 1;
  let localeOfANewWorkbook = 'en-US';
  let loadedPromise: Promise<{ meta: StoredSheetMeta; engine: Engine; session: EngineSession }> | null = null;
  const myPersonId = personId(opts.actor.id);

  function buildSnapshotFrame(m: StoredSheetMeta) {
    return {
      phase: 'snapshot' as const,
      workbookId: m.id,
      createdAt: m.createdAt,
      revision: edits.length,
      newestFormatVersion,
      clock: clockReading(null),
      widgets: [],
      viewer: { personId: myPersonId, canEdit: true, isOwner: true },
      takesConnectedTables: false,
    };
  }

  function buildLoadPage(from: number, revision: number) {
    const clampedFrom = Math.max(0, Math.min(from, revision));
    const slice = edits.slice(clampedFrom, revision);
    const v =
      slice.length === 0
        ? newestFormatVersion
        : slice.reduce((most, e) => Math.max(most, e.v || newestFormatVersion), 0);
    return {
      kind: 'loadPage',
      from: clampedFrom,
      revision,
      v,
      ops: slice.flatMap((e) => e.ops),
      next: null,
    };
  }

  function actorOf(by: string) {
    return by === 'agent'
      ? { personId: myPersonId, isAgent: true }
      : { personId: by === opts.actor.id ? myPersonId : personId(by), isAgent: false };
  }

  async function loadImpl(): Promise<{ meta: StoredSheetMeta; engine: Engine; session: EngineSession }> {
    const engine = await getSharedSheetsEngine(opts.wasmUrl);
    engineRef = engine;
    const described = describeEngine(engine);
    newestFormatVersion = described.newest;
    localeOfANewWorkbook = described.localeOfANewWorkbook;

    const rawMeta = await opts.store.readText('sheet/sheet.json');
    if (rawMeta) {
      try {
        const parsed = JSON.parse(rawMeta) as Partial<StoredSheetMeta>;
        meta = {
          id: typeof parsed.id === 'string' && parsed.id ? parsed.id : opts.artifactId,
          createdAt:
            typeof parsed.createdAt === 'string' && parsed.createdAt
              ? parsed.createdAt
              : new Date().toISOString(),
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : opts.title,
        };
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
      session.answer({ kind: 'apply', ops: allOps });
    }

    return { meta, engine, session };
  }

  async function ensureLoaded(): Promise<{ meta: StoredSheetMeta; engine: Engine; session: EngineSession }> {
    if (meta && engineRef && session) return { meta, engine: engineRef, session };
    if (!loadedPromise) {
      loadedPromise = loadImpl().catch((err) => {
        loadedPromise = null;
        throw err;
      });
    }
    return loadedPromise;
  }

  return {
    async read(req: Json) {
      const { meta: m, session: s } = await ensureLoaded();
      const kind = String(req?.kind ?? '');
      if (kind === 'snapshot') {
        const snap = buildSnapshotFrame(m);
        opts.emitFrame({ phase: 'clock', ...snap.clock });
        return snap;
      }
      if (kind === 'load') {
        const from = typeof req.from === 'number' && Number.isInteger(req.from) && req.from >= 0 ? req.from : 0;
        return buildLoadPage(from, edits.length);
      }
      if (kind === 'loadAtRevision') {
        const rev = typeof req.revision === 'number' && Number.isInteger(req.revision) ? req.revision : -1;
        if (rev < 0 || rev > edits.length) return { kind: 'refused', refusal: 'unknownRevision' };
        return buildLoadPage(0, rev);
      }
      if (kind === 'people') {
        return {
          kind: 'people',
          people: [{ personId: myPersonId, name: opts.actor.name }],
        };
      }
      if (kind === 'sheets') {
        const wb = workbookOf(s.answer({ kind: 'readWorkbook' }));
        return {
          kind: 'sheets',
          revision: edits.length,
          locale: wb?.locale ?? localeOfANewWorkbook,
          sheets: (wb?.sheets ?? []).map((sheet) => ({
            sheetId: sheet.sheetId,
            name: sheet.name,
            ...(sheet.filledRange ? { filledRange: sheet.filledRange } : {}),
          })),
        };
      }
      if (kind === 'versions' || kind === 'namedVersions' || kind === 'versionsWithChanges') {
        const namedOnly = kind === 'namedVersions';
        const rows = edits
          .filter((e) => !namedOnly || Boolean(versionNames[String(e.revision)]))
          .slice()
          .reverse()
          .map((e) => ({
            revision: e.revision,
            firstRevision: e.revision,
            firstSeq: e.revision,
            at: e.at,
            authors: [actorOf(e.by)],
            ...(versionNames[String(e.revision)] ? { name: versionNames[String(e.revision)] } : {}),
            ...(kind === 'versionsWithChanges' ? { content: { acts: [] } } : {}),
          }));
        return { kind, rows };
      }
      if (kind === 'cellHistory' || kind === 'rowHistory') {
        return { kind: 'cellHistory', rows: [], truncated: false };
      }
      if (kind === 'xlsxCharts') {
        return { kind: 'xlsxCharts', descriptions: [] };
      }
      if (kind === 'loadTableFile') {
        return { kind: 'tableFile', isGone: true };
      }
      return s.answer(req);
    },

    async send(req: Json) {
      const { engine, session: s } = await ensureLoaded();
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

      if (typeof req.opId === 'string') {
        const existing = edits.find((e) => e.opId === req.opId);
        if (existing) {
          return { kind: 'saved', revision: existing.revision };
        }
      }

      if (Array.isArray(req.edits)) {
        const base = typeof req.base === 'number' ? req.base : edits.length;
        if (base !== edits.length) {
          return { kind: 'refused', refusal: 'baseIsNotTheRevision', revision: edits.length };
        }
        let recorded;
        try {
          recorded = recordEdits(
            {
              engine,
              steps: edits.map((e) => e.ops),
              newest: newestFormatVersion,
              localeOfANewWorkbook,
              widgets: { exists: () => false, isPublished: () => false },
              person: myPersonId,
            },
            (ctx) => {
              applyEdits(req.edits, ctx);
            },
          );
        } catch (error) {
          if (error instanceof AgentError) {
            return { kind: 'refused', refusal: error.code, revision: edits.length };
          }
          throw error;
        }
        if (!recorded || recorded.ops.length === 0) {
          return { kind: 'refused', refusal: 'changedNothing', revision: edits.length };
        }
        const applied = s.answer({ kind: 'apply', ops: recorded.ops });
        if (applied.kind !== 'applied') {
          return {
            kind: 'refused',
            refusal: String(applied.refusal ?? 'changedSince'),
            revision: edits.length,
          };
        }
        const nextRev = edits.length + 1;
        const entry: StoredEdit = {
          revision: nextRev,
          v: recorded.v || newestFormatVersion,
          base,
          ops: recorded.ops,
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
      const ans = s.answer({ kind: 'apply', ops });
      if (ans.kind !== 'applied') {
        return { kind: 'refused', refusal: String(ans.refusal ?? 'changedSince'), revision: edits.length };
      }
      const nextRev = edits.length + 1;
      const entry: StoredEdit = {
        revision: nextRev,
        v: typeof req.v === 'number' ? req.v : newestFormatVersion,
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
      return { kind: 'refused', refusal: 'unpublished' };
    },

    async importFile(_file?: unknown, _name?: unknown) {
      return { path: '', sentToAgent: false };
    },

    dispose() {
      session?.free();
      session = null;
      loadedPromise = null;
    },
  };
}
