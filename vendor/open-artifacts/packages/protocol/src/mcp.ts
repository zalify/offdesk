/**
 * The transport-neutral part of Open Artifacts' MCP servers: protocol versions, the JSON-RPC shapes and one function,
 * {@link serveMcp}, that answers one message. The daemon's `/mcp` (loopback, the daemon token) and the cloud host's
 * `/mcp` (OAuth) both use it, each with its own tools and its own idea of who calls.
 *
 * It lives here rather than in the daemon because the host may not import the daemon; it has no Node imports.
 *
 * Revisions: this speaks the `initialize` era of MCP (2024-11-05 to 2025-11-25). A client that names another
 * revision is told the versions it can use, so a client that also speaks the earlier era falls back to `initialize`.
 * An endpoint that sets {@link McpEndpoint.modern} also serves revision 2026-07-28 (`mcp-modern.ts`) to a request
 * that names it in `_meta`, and with {@link McpEndpoint.events} the Events extension (`mcp-events.ts`).
 */

import { RPC_ERRORS } from './harness.ts';
import { currentMcpUiUri } from './legacy-wire.ts';
import {
  MCP_EVENTS_EXTENSION,
  MCP_EVENTS_ERRORS,
  McpEventsError,
  eventsRequest,
  webhookSubscribeRequest,
  webhookUnsubscribeRequest,
  type McpEventType,
  type McpEventsPollResult,
  type McpEventsRequest,
  type McpWebhookSubscribeRequest,
  type McpWebhookSubscribeResult,
  type McpWebhookUnsubscribeRequest,
} from './mcp-events.ts';
import { MCP_META, MCP_MODERN_ERRORS, MCP_MODERN_VERSIONS, clientCapabilitiesOf, requestEra } from './mcp-modern.ts';
import type { ToolCallResult, ToolDefinition } from './tools.ts';

/** The revision answered when a client names none it shares with us. */
export const MCP_PROTOCOL = '2025-06-18';

/** Revisions understood, newest first. */
export const MCP_PROTOCOL_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** The HTTP header a client sends its revision in after `initialize` (Streamable HTTP). */
export const MCP_PROTOCOL_HEADER = 'mcp-protocol-version';

/** The revision a client is assumed to speak when it sends no {@link MCP_PROTOCOL_HEADER}. */
export const MCP_DEFAULT_HTTP_PROTOCOL = '2025-03-26';

/** Whether `version` is one of {@link MCP_PROTOCOL_VERSIONS}. */
export function isSupportedProtocol(version: unknown): version is string {
  return typeof version === 'string' && MCP_PROTOCOL_VERSIONS.includes(version);
}

/** The revision `initialize` answers: the client's when we speak it, else {@link MCP_PROTOCOL}. */
export function negotiateProtocol(requested: unknown): string {
  return isSupportedProtocol(requested) ? requested : MCP_PROTOCOL;
}

/** `_meta` fields an MCP client may pass to name its session. */
export interface McpMeta {
  harness?: string;
  sessionId?: string;
  threadId?: string;
  conversationId?: string;
  workspace?: string;
}

/** A JSON-RPC message from an MCP client. */
export interface McpMessage {
  jsonrpc?: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown> & {
    _meta?: McpMeta;
    name?: string;
    arguments?: Record<string, unknown>;
    protocolVersion?: string;
    capabilities?: unknown;
    uri?: string;
  };
}

/** A JSON-RPC answer. */
export interface McpReply {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** A JSON-RPC error answer with no request to name (a body that was not JSON-RPC at all). */
export function mcpError(code: number, message: string, id: string | number | null = null, data?: unknown): McpReply {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

/** A tool result as `tools/call` answers it: the result as JSON text, then each waiting message as its own text. */
export function toolCallContent(result: ToolCallResult | null | undefined, structured: boolean | 'app' = false): Record<string, unknown> {
  const isError = !!result?.error && Object.keys(result).filter((k) => k !== 'messages').length === 1;
  const { messages, ...rest } = result ?? {};
  // An app-only tool can return a large picture. Keep it out of the text transcript.
  if (structured === 'app' && !isError) return { content: [], isError, structuredContent: rest };
  const content = [{ type: 'text', text: JSON.stringify(rest, null, 2) }];
  for (const text of messages ?? []) content.push({ type: 'text', text });
  return { content, isError, ...(structured && !isError ? { structuredContent: rest } : {}) };
}

/** Where MCP `tools/list` puts each tool's action kinds (`ToolDefinition.actions`): MCP has no field of its own for them. */
export const MCP_ACTIONS_META = 'open-artifacts/actions';

/** Where MCP `tools/list` puts the actions that leave this computer for a remote type (`ToolDefinition.remoteActions`). */
export const MCP_REMOTE_ACTIONS_META = 'open-artifacts/remote-actions';

/**
 * A tool definition as MCP lists it: its `actions` and `remoteActions` move under `_meta`, so a strict client sees
 * only MCP's fields.
 */
export function mcpTool(tool: ToolDefinition | Record<string, unknown>): Record<string, unknown> {
  const { actions, remoteActions, ...rest } = tool as Record<string, unknown>;
  if (!actions && !remoteActions) return rest;
  const meta = rest._meta && typeof rest._meta === 'object' ? (rest._meta as Record<string, unknown>) : {};
  return { ...rest, _meta: { ...meta, ...(actions ? { [MCP_ACTIONS_META]: actions } : {}), ...(remoteActions ? { [MCP_REMOTE_ACTIONS_META]: remoteActions } : {}) } };
}

/** What {@link serveMcp} needs from a server. */
export interface McpEndpoint {
  /** The server's version, for `serverInfo`. */
  version: string;
  /** Whether this message's client shows MCP Apps, from its `initialize` capabilities or the transport. */
  apps(method: string, capabilities: unknown): boolean;
  instructions(apps: boolean): string;
  tools(apps: boolean): Array<ToolDefinition | Record<string, unknown>>;
  call(name: string, args: Record<string, unknown>, meta: McpMeta): Promise<ToolCallResult>;
  /** Tools whose result also goes in `structuredContent` (an MCP App reads it). */
  structured?(name: string): boolean | 'app';
  /** The server's resources (MCP Apps' views); none when absent. */
  resources?: {
    list(): unknown[];
    read(uri: string): unknown | null;
  };
  /**
   * Serves revision 2026-07-28 as well: a request that names it in `_meta` is answered by that revision (its version
   * and capabilities on each request, `server/discover`, `resultType`). Off: every request is answered as before.
   */
  modern?: boolean;
  /** The Events extension (needs {@link modern}); absent: `events/*` is not found. */
  events?: {
    list(): McpEventType[];
    /** One poll; throws {@link McpEventsError}. `meta` is the request's `_meta`. */
    poll(request: McpEventsRequest, meta: McpMeta & Record<string, unknown>): Promise<McpEventsPollResult> | McpEventsPollResult;
    /**
     * Webhook delivery: one `events/subscribe` (a new subscription or a refresh of one); throws
     * {@link McpEventsError}. Absent: `events/subscribe` and `events/unsubscribe` are Unsupported.
     */
    subscribe?(request: McpWebhookSubscribeRequest, meta: McpMeta & Record<string, unknown>): Promise<McpWebhookSubscribeResult>;
    /** One `events/unsubscribe`; throws {@link McpEventsError} (NotFound for no such subscription). */
    unsubscribe?(request: McpWebhookUnsubscribeRequest, meta: McpMeta & Record<string, unknown>): Promise<void>;
  };
}

/** One JSON-RPC message → its answer (`null` for a notification). */
export async function serveMcp(message: McpMessage, endpoint: McpEndpoint): Promise<McpReply | null> {
  const { id, method, params } = message ?? {};
  if (endpoint.modern && method !== 'initialize') {
    const era = requestEra(message, MCP_PROTOCOL_VERSIONS);
    if (era.era === 'modern') return serveModern(message, endpoint, era);
  }
  const reply = (result: unknown): McpReply | null => (id === undefined ? null : { jsonrpc: '2.0', id, result });
  const fail = (code: number, text: string): McpReply | null => (id === undefined ? null : mcpError(code, text, id));
  switch (method) {
    case 'initialize': {
      const apps = endpoint.apps(method, params?.capabilities);
      return reply({
        protocolVersion: negotiateProtocol(params?.protocolVersion),
        capabilities: { tools: { listChanged: false }, ...(apps && endpoint.resources ? { resources: {} } : {}) },
        serverInfo: { name: 'open-artifacts', version: endpoint.version },
        instructions: endpoint.instructions(apps),
      });
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null;
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: endpoint.tools(endpoint.apps(method, undefined)).map(mcpTool) });
    case 'resources/list':
      return reply({ resources: endpoint.resources?.list() ?? [] });
    case 'resources/templates/list':
      return reply({ resourceTemplates: [] });
    case 'resources/read': {
      // A client that kept a tool's view from before the rename asks for `ui://open-artifact/…`: the same resource.
      const contents = typeof params?.uri === 'string' ? (endpoint.resources?.read(currentMcpUiUri(params.uri)) ?? null) : null;
      if (!contents) return fail(RPC_ERRORS.invalidParams, `No resource ${String(params?.uri)}.`);
      // Under the address it was asked for, which the client matches its answer by.
      return reply({ contents: [{ ...contents, uri: params!.uri }] });
    }
    case 'tools/call': {
      const name = String(params?.name ?? '');
      const result = await endpoint.call(name, params?.arguments ?? {}, params?._meta ?? {});
      return reply(toolCallContent(result, endpoint.structured?.(name)));
    }
    default:
      if (id === undefined) return null;
      return fail(RPC_ERRORS.methodNotFound, `Method not found: ${method}`);
  }
}

/**
 * One request of revision 2026-07-28 → its answer. Its client capabilities are its own (`_meta`), never an earlier
 * request's; every result says `resultType` and the server's name, and the results the revision lets a client keep a
 * while (`server/discover`, the lists, `resources/read`) say for how long: not at all (`ttlMs: 0`), since what is listed
 * depends on the caller's folder and app, and only for this caller (`private`).
 */
async function serveModern(message: McpMessage, endpoint: McpEndpoint, era: { version: string; supported: boolean }): Promise<McpReply | null> {
  const { id, method, params } = message;
  const fail = (code: number, text: string, data?: unknown): McpReply | null => (id === undefined ? null : mcpError(code, text, id, data));
  if (!era.supported) return fail(MCP_MODERN_ERRORS.unsupportedVersion, 'Unsupported protocol version', { supported: [...MCP_MODERN_VERSIONS], requested: era.version });
  const complete = (result: Record<string, unknown>, cacheable = false): McpReply | null => {
    if (id === undefined) return null;
    const meta = result._meta && typeof result._meta === 'object' ? (result._meta as Record<string, unknown>) : {};
    return {
      jsonrpc: '2.0',
      id,
      result: {
        ...result,
        resultType: 'complete',
        ...(cacheable ? { ttlMs: 0, cacheScope: 'private' } : {}),
        _meta: { ...meta, [MCP_META.serverInfo]: { name: 'open-artifacts', version: endpoint.version } },
      },
    };
  };
  const capabilities = clientCapabilitiesOf(message);
  const apps = (): boolean => endpoint.apps(method ?? '', capabilities);
  const meta = (params?._meta ?? {}) as McpMeta & Record<string, unknown>;
  switch (method) {
    case 'server/discover': {
      const shows = apps();
      return complete(
        {
          supportedVersions: [...MCP_MODERN_VERSIONS],
          capabilities: {
            tools: {},
            ...(shows && endpoint.resources ? { resources: {} } : {}),
            ...(endpoint.events ? { extensions: { [MCP_EVENTS_EXTENSION]: {} } } : {}),
          },
          instructions: endpoint.instructions(shows),
        },
        true,
      );
    }
    case 'ping':
      return complete({});
    case 'tools/list':
      return complete({ tools: endpoint.tools(apps()).map(mcpTool) }, true);
    case 'resources/list':
      return complete({ resources: endpoint.resources?.list() ?? [] }, true);
    case 'resources/templates/list':
      return complete({ resourceTemplates: [] }, true);
    case 'resources/read': {
      const contents = typeof params?.uri === 'string' ? (endpoint.resources?.read(currentMcpUiUri(params.uri)) ?? null) : null;
      if (!contents) return fail(RPC_ERRORS.invalidParams, `No resource ${String(params?.uri)}.`);
      return complete({ contents: [{ ...contents, uri: params!.uri }] }, true);
    }
    case 'tools/call': {
      const name = String(params?.name ?? '');
      const result = await endpoint.call(name, params?.arguments ?? {}, meta);
      return complete(toolCallContent(result, endpoint.structured?.(name)));
    }
    case 'events/list':
      if (!endpoint.events) break;
      return complete({ events: endpoint.events.list() });
    case 'events/poll': {
      if (!endpoint.events) break;
      try {
        const request = eventsRequest(params, endpoint.events.list(), 'poll');
        return complete({ ...(await endpoint.events.poll(request, meta)) });
      } catch (error) {
        if (error instanceof McpEventsError) return fail(error.code, error.message, error.data);
        throw error;
      }
    }
    case 'events/stream':
      // The transport answers it with a stream of its own; here (in a batch, say) it cannot be.
      if (!endpoint.events) break;
      return fail(MCP_EVENTS_ERRORS.unsupported, 'events/stream needs a request of its own.', { feature: 'deliveryMode', value: 'push' });
    case 'events/subscribe':
    case 'events/unsubscribe': {
      const events = endpoint.events;
      if (!events) break;
      if (!events.subscribe || !events.unsubscribe) return fail(MCP_EVENTS_ERRORS.unsupported, 'Webhook delivery is not offered.', { feature: 'deliveryMode', value: 'webhook' });
      try {
        if (method === 'events/subscribe') return complete({ ...(await events.subscribe(webhookSubscribeRequest(params, events.list()), meta)) });
        await events.unsubscribe(webhookUnsubscribeRequest(params, events.list()), meta);
        return complete({});
      } catch (error) {
        if (error instanceof McpEventsError) return fail(error.code, error.message, error.data);
        throw error;
      }
    }
    default:
      if (method?.startsWith('notifications/') || id === undefined) return null;
  }
  return fail(RPC_ERRORS.methodNotFound, `Method not found: ${method}`);
}

/** The artifact card's resource (MCP Apps). */
export const CARD_URI = 'ui://open-artifacts/card.html';
/** MCP Apps' HTML resource type. */
export const CARD_MIME = 'text/html;profile=mcp-app';

/** `ShowArtifact`: a card in the conversation with an Open button and a button that sends the comments back. */
export function showArtifactTool(agent: string): Record<string, unknown> {
  return {
    name: 'ShowArtifact',
    title: 'Show artifact',
    description: `Show an Open Artifacts as a card in the conversation, with an Open button for its page and a button that sends the comments people left on it back to ${agent}. Call it once an artifact is filled and checked. Always include view_url in your reply too.`,
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'The artifact: open-artifacts://artifact/<id>.' } },
      required: ['url'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: CARD_URI },
      'openai/outputTemplate': CARD_URI,
      'openai/widgetAccessible': true,
      'openai/toolInvocation/invoking': 'Showing the artifact…',
      'openai/toolInvocation/invoked': 'Artifact shown',
    },
  };
}

/** The card resource's `resources/list` entry. */
export const CARD_LISTING = { uri: CARD_URI, name: 'open-artifacts-card', title: 'Open Artifacts card', mimeType: CARD_MIME };

/** The card resource's `resources/read` contents; `agent` names who the comments go to. */
export function cardContents(agent: string): Record<string, unknown> {
  return {
    uri: CARD_URI,
    mimeType: CARD_MIME,
    text: artifactCardHtml(agent),
    _meta: {
      ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } },
      'openai/widgetPrefersBorder': true,
      'openai/widgetDescription': `An Open Artifacts artifact: its title and type, an Open button for its page, and a button that sends its comments to ${agent}.`,
      'openai/widgetCSP': { connect_domains: [], resource_domains: [] },
    },
  };
}

const htmlText = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The card: ChatGPT's `window.openai` when it is there, else the MCP Apps messages (`ui/initialize`,
 * `ui/notifications/tool-result`, `ui/message`, `ui/open-link`). It frames nothing, so it needs no origin: it takes messages
 * from its host frame (`window.parent`) only, so another window can't hand it an artifact to send.
 */
export function artifactCardHtml(agent: string): string {
  const name = htmlText(agent);
  const js = JSON.stringify(agent).replace(/</g, '\\u003c');
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{--bg:#fff;--fg:#1d1d1f;--muted:#6b6b70;--line:#e3e3e8;--accent:#2f5bb7;--accent-fg:#fff;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#1f1f22;--fg:#f2f2f4;--muted:#a0a0a8;--line:#36363b;--accent:#7f9fe6;--accent-fg:#111}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.card{display:flex;gap:14px;align-items:center;padding:14px 16px;flex-wrap:wrap}
.icon{width:40px;height:40px;flex:none}
.text{flex:1;min-width:160px}.title{font-weight:600;font-size:15px;overflow-wrap:anywhere}.meta{color:var(--muted);font-size:12.5px;margin-top:2px}
.actions{display:flex;gap:8px;flex-wrap:wrap}
button{font:inherit;font-weight:550;border-radius:8px;padding:7px 12px;cursor:pointer;border:1px solid var(--line);background:transparent;color:var(--fg)}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
button:disabled{opacity:.55;cursor:default}
.hint{color:var(--muted);font-size:12.5px;padding:0 16px 12px}
</style></head><body>
<div class="card">
<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="color:var(--accent)" aria-hidden="true"><path d="M8.51 17.57L8.46 17.58A2.75 2.75 0 0 1 5.27 15.35L3.89 7.47A2.75 2.75 0 0 1 6.12 4.29L11.04 3.42A2.75 2.75 0 0 1 14.23 5.65L14.41 6.71"/><path d="M12.71 6.47L17.67 7.16A2.75 2.75 0 0 1 20.01 10.27L18.89 18.19A2.75 2.75 0 0 1 15.79 20.53L10.83 19.84A2.75 2.75 0 0 1 8.49 16.73L9.61 8.81A2.75 2.75 0 0 1 12.71 6.47Z"/><circle cx="14.25" cy="13.5" r="1.5" fill="currentColor" stroke="none"/></svg>
<div class="text"><div class="title" id="title">Open Artifacts</div><div class="meta" id="meta">Loading…</div></div>
<div class="actions"><button id="open" disabled>Open</button><button id="send" class="primary" disabled>Send comments to ${name}</button></div>
</div>
<div class="hint" id="hint">Comment on the page, then press “Send comments to ${name}”.</div>
<script>
(function(){
  var agent=${js}, data=null, nextId=1, pending={};
  var oa=window.openai;
  function rpc(method,params){var id=nextId++;window.parent.postMessage({jsonrpc:'2.0',id:id,method:method,params:params||{}},'*');return new Promise(function(r){pending[id]=r;});}
  function notify(method,params){window.parent.postMessage({jsonrpc:'2.0',method:method,params:params||{}},'*');}
  function show(d){
    if(!d||!d.url)return; data=d;
    document.getElementById('title').textContent=d.title||'Untitled artifact';
    document.getElementById('meta').textContent=(d.type?d.type+' · ':'')+(d.view_url||d.url);
    document.getElementById('open').disabled=!d.view_url;
    document.getElementById('send').disabled=false;
  }
  window.addEventListener('message',function(e){
    if(e.source!==window.parent)return;
    var m=e.data; if(!m||m.jsonrpc!=='2.0')return;
    if(m.id!=null&&pending[m.id]){pending[m.id](m.result);delete pending[m.id];return;}
    if(m.method==='ui/notifications/tool-result'&&m.params)show(m.params.structuredContent);
  });
  window.addEventListener('openai:set_globals',function(){if(window.openai)show(window.openai.toolOutput);});
  if(oa){show(oa.toolOutput);}else{rpc('ui/initialize',{appInfo:{name:'open-artifacts-card',version:'1'},appCapabilities:{},protocolVersion:'2025-11-21'}).then(function(){notify('ui/notifications/initialized');});}
  document.getElementById('open').onclick=function(){
    if(!data||!data.view_url)return;
    if(window.openai&&window.openai.openExternal)window.openai.openExternal({href:data.view_url});
    else if(!window.openai)rpc('ui/open-link',{url:data.view_url});
    else window.open(data.view_url,'_blank','noopener');
  };
  document.getElementById('send').onclick=function(){
    if(!data)return;
    var text='[Artifact comments sent to '+agent+'] Read the comments and requests on the artifact "'+(data.title||data.url)+'" ('+data.url+') with ArtifactComments {action: "read", url: "'+data.url+'"}, handle them, and reply to each.';
    var b=document.getElementById('send'), label=b.textContent; b.disabled=true; b.textContent='Sent';
    if(window.openai&&window.openai.sendFollowUpMessage)window.openai.sendFollowUpMessage({prompt:text});
    else rpc('ui/message',{role:'user',content:[{type:'text',text:text}]});
    setTimeout(function(){b.disabled=false;b.textContent=label;},4000);
  };
})();
</script></body></html>`;
}
