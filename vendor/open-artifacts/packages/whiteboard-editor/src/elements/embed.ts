/**
 * The sandbox of HTML embeds and the `boardEmbed` bridge between an embed
 * and the board.
 *
 * An embed runs in an `<iframe sandbox="allow-scripts">` (an opaque origin)
 * whose `srcdoc` starts with a Content Security Policy that lets nothing
 * load from the network, then a small bootstrap that defines
 * `window.boardEmbed`:
 *
 * - `boardEmbed.load()` returns the embed's saved state (parsed JSON, or
 *   `null`);
 * - `boardEmbed.save(value)` saves a JSON-serializable value (at most
 *   {@link MAX_HTML_STATE_CHARS} characters as JSON) for everyone on the
 *   board, returning `false` when it cannot;
 * - `boardEmbed.onLoad(fn)` calls `fn` with the state whenever someone
 *   else's save arrives, and returns a function that stops it.
 *
 * An embed whose element has `board` also gets the open page (see
 * `embed-board.ts` in the core): `boardEmbed.read()` returns the latest
 * copy (or `null` until one comes), `boardEmbed.onRead(fn)` hears each
 * copy (at once, too, when there is one), `boardEmbed.change(edits, done)`
 * sends a list of edits and calls `done(took)` with the board's answer
 * (returning `false` when nothing was sent), and `boardEmbed.show(id)` asks
 * the board to bring an item into view.
 *
 * The board writes saves through one {@link createStateSaver} for all its
 * embeds (batched, and remembering its own writes so their echoes are not
 * sent back) and stops an embed that navigates away or floods it with
 * messages.
 *
 * The bootstrap also hands the board a private `MessagePort` (before the
 * embed's own code runs, so the embed cannot reach or fake it) and reports
 * on it ({@link EmbedPortMessage}): presses inside the frame, keys that
 * work a control, Escape, undo and redo (only where the embed can change
 * the board and no field in it has the keyboard), its requests, and echoes
 * of the board's heartbeat pings. With them the board
 * - keeps the keyboard its own: an embed that takes focus without being
 *   pressed or entered is made to give it back, and is stopped the third
 *   time ({@link createKeyboardGuard});
 * - hides an embed that stops answering pings, and stops it when it stays
 *   silent ({@link createHeartbeat});
 * - comes back to the board on Escape inside the frame.
 *
 * Until the embed is entered (a press inside it, or the board's
 * {@link EmbedEnterMessage} when Enter hands it the keyboard), the bootstrap
 * keeps typing, key chords, function keys, Delete, paste and drops from the
 * embed's page; Escape always goes through and ends the entry.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { EMBED_BOARD_LIMITS, MAX_HTML_STATE_CHARS } from '@openartifactsai/whiteboard-core';

/** The Content Security Policy of every embed: inline code only, nothing from the network. */
export const EMBED_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "worker-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/** Markup an embed may not contain: nested browsing contexts, plugins, external styles and shadow roots that could hide them. */
const REFUSED_MARKUP = /<\s*(?:iframe|frame|frameset|object|embed|portal|fencedframe|noscript|link)\b|shadowrootmode/i;

/** Why an embed's HTML is not run, or `undefined` when it may run. */
export function embedRefusal(html: string): string | undefined {
  return REFUSED_MARKUP.test(html) ? uiText('It contains frames, plugins or linked files, which embeds can\u2019t use.') : undefined;
}

/** A message from an embed: save this state. */
export interface EmbedSaveMessage {
  boardEmbed: 'save';
  /** The state as JSON text. */
  state: string;
}

/** A message to an embed: the board's state changed. */
export interface EmbedStateMessage {
  boardEmbed: 'state';
  /** The state as JSON text, or `null` when cleared. */
  state: string | null;
}

/**
 * A message from an embed's bootstrap (on `window`): its private port is attached. A page shown in place
 * of its link card sends the same offer; `want` asks the person to connect it to the board.
 */
export interface EmbedPortOffer {
  boardEmbed: 'port';
  want?: boolean;
}

/** A message from an embed's bootstrap on its private port. */
export type EmbedPortMessage =
  /** A trusted press inside the frame, `age` ms old when sent. */
  | { kind: 'press'; age: number }
  /** A trusted key that works a control (Space, Enter, an arrow, Home, End, Page Up or Down), `age` ms old. */
  | { kind: 'keypress'; age: number }
  /** A trusted Escape inside the frame. */
  | { kind: 'key'; key: 'Escape' }
  /** Undo or redo pressed in an embed that can change the board, `age` ms old. */
  | { kind: 'key'; key: 'Undo' | 'Redo'; age: number }
  /** The embed's `nth` list of edits, as JSON text. */
  | { kind: 'change'; edits: string; nth: number }
  /** The embed asks to bring item `id` into view. */
  | { kind: 'show'; id: string }
  /** The answer to heartbeat ping `n`. */
  | { kind: 'echo'; n: number }
  /** The picture asked for by shot request `shot`: `width` × `height` RGBA pixels, or `null` when the page could not be drawn. */
  | { kind: 'shot'; shot: number; width: number; height: number; pixels: ArrayBuffer | null };

/** A message from the board to an embed's bootstrap on its private port: heartbeat ping `ping`. */
export interface EmbedPingMessage {
  ping: number;
}

/** A message from the board to an embed's bootstrap on its private port: the embed was entered (`true`) or left (`false`). */
export interface EmbedEnterMessage {
  enter: boolean;
}

/** A message from the board to an embed's bootstrap on its private port: the page's copy, or `null` when it gets none. */
export type EmbedCopyMessage = { copy: string; self: string; canChange: boolean } | { copy: null };

/** A message from the board to an embed's bootstrap on its private port: its `answered` list of edits was taken or not. */
export interface EmbedAnswerMessage {
  answered: number;
  took: boolean;
}

/** A message from the board to an embed's bootstrap on its private port: draw the page `width` × `height` pixels, after `settle` ms. */
export interface EmbedShotRequest {
  shot: number;
  width: number;
  height: number;
  settle: number;
}

/** The longest edge of an embed's picture, in pixels. */
export const MAX_EMBED_SHOT_EDGE = 8192;

/** How long an embed's page settles before it is drawn for a picture, in milliseconds. */
export const EMBED_SHOT_SETTLE_MS = 300;

/** How long the board waits for an embed's picture once its page has settled, in milliseconds. */
export const EMBED_SHOT_TIMEOUT_MS = 1500;

/** What the board sends an embed's bootstrap on its private port. */
export type EmbedBoardMessage = EmbedPingMessage | EmbedEnterMessage | EmbedCopyMessage | EmbedAnswerMessage | EmbedShotRequest;

/** Whether a posted message offers an embed's private port. */
export function isEmbedPortOffer(data: unknown): data is EmbedPortOffer {
  return typeof data === 'object' && data !== null && (data as { boardEmbed?: unknown }).boardEmbed === 'port';
}

/** The message an embed's bootstrap sent on its port, or `undefined` when it is not one. */
export function readEmbedPortMessage(data: unknown): EmbedPortMessage | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const message = data as { kind?: unknown; age?: unknown; key?: unknown; n?: unknown; edits?: unknown; nth?: unknown; id?: unknown; shot?: unknown; width?: unknown; height?: unknown; pixels?: unknown };
  const age = typeof message.age === 'number' && Number.isFinite(message.age) ? message.age : Infinity;
  switch (message.kind) {
    case 'press':
    case 'keypress':
      return { kind: message.kind, age };
    case 'key':
      if (message.key === 'Escape') return { kind: 'key', key: 'Escape' };
      if (message.key === 'Undo' || message.key === 'Redo') return { kind: 'key', key: message.key, age };
      return undefined;
    case 'change':
      return typeof message.edits === 'string' && typeof message.nth === 'number' ? { kind: 'change', edits: message.edits, nth: message.nth } : undefined;
    case 'show':
      return typeof message.id === 'string' ? { kind: 'show', id: message.id } : undefined;
    case 'echo':
      return typeof message.n === 'number' ? { kind: 'echo', n: message.n } : undefined;
    case 'shot': {
      const { shot, width, height, pixels } = message;
      if (typeof shot !== 'number' || !isShotEdge(width) || !isShotEdge(height)) return undefined;
      if (pixels === null) return { kind: 'shot', shot, width, height, pixels: null };
      return pixels instanceof ArrayBuffer && pixels.byteLength === width * height * 4 ? { kind: 'shot', shot, width, height, pixels } : undefined;
    }
    default:
      return undefined;
  }
}

/** Whether a value is a picture edge an embed may draw. */
function isShotEdge(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_EMBED_SHOT_EDGE;
}

/** Whether a posted message is a well-formed save from an embed. */
export function isEmbedSaveMessage(data: unknown): data is EmbedSaveMessage {
  return typeof data === 'object' && data !== null && (data as { boardEmbed?: unknown }).boardEmbed === 'save' && typeof (data as { state?: unknown }).state === 'string';
}

/** JSON for an inline `<script>`: `<` escaped so the text cannot close the script. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16)}`);
}

/**
 * The bootstrap that defines `window.boardEmbed` with the given initial
 * state, and hands the board its private port (see the module comment). It
 * keeps its own references to what it calls, so the embed's code cannot
 * reroute its reports later.
 *
 * It also keeps the embed on its page, which would otherwise be stopped as
 * navigated away: links do nothing (a `#name` link scrolls to its target),
 * a click on a link or a submit button with a modifier key or another
 * button is canceled, as is a modified Enter on a link or in a form; a form
 * submits only by `method="dialog"`; and an event the embed's code fires
 * with a modifier key, or at a node outside the page, is canceled first.
 */
export function embedBootstrap(state: string | undefined): string {
  return `(function(){
var apply=Reflect.apply,send=MessagePort.prototype.postMessage,now=performance.now.bind(performance),channel=new MessageChannel(),port=channel.port1,fromJson=JSON.parse,toJson=JSON.stringify,later=setTimeout;
function tell(message){try{apply(send,port,[message]);}catch(e){}}
function age(event){return now()-event.timeStamp;}
function each(fns,value){fns.slice().forEach(function(fn){try{fn(value);}catch(error){later(function(){throw error;});}});}
var entered=false,hold=Event.prototype.preventDefault,halt=Event.prototype.stopImmediatePropagation;
var board=null,canChange=false,readers=[],asked=0,answered=0,whenAnswered;
function copied(data){if(data.copy===null){board=null;canChange=false;return;}if(typeof data.copy!=='string')return;var next;try{next=fromJson(data.copy);}catch(e){return;}if(!next||typeof next!=='object')return;canChange=data.canChange===true;next.self=data.self;next.canChange=canChange;board=next;each(readers,board);}
function answer(data){answered=data.answered;var fn=whenAnswered;whenAnswered=undefined;if(fn)each([fn],data.took===true);}
function shoot(data){var n=data.shot,w=data.width,h=data.height;function done(pixels){var message={kind:'shot',shot:n,width:w,height:h,pixels:pixels};try{apply(send,port,pixels?[message,[pixels]]:[message]);}catch(e){}}
function still(from,to){var canvas=document.createElement('canvas'),width=from.naturalWidth||from.width,height=from.naturalHeight||from.height;if(!width||!height)return;canvas.width=width;canvas.height=height;try{canvas.getContext('2d').drawImage(from,0,0);to.setAttribute('src',canvas.toDataURL());}catch(e){}}
function flatten(from,to){if(!from.width||!from.height||!to.parentNode)return;var flat=document.createElement('img'),look=getComputedStyle(from);try{flat.setAttribute('src',from.toDataURL());}catch(e){return;}flat.setAttribute('style',(to.getAttribute('style')||'')+';position:'+look.position+';left:'+look.left+';top:'+look.top+';display:'+look.display+';margin:'+look.margin+';width:'+from.offsetWidth+'px;height:'+from.offsetHeight+'px');if(to.id)flat.id=to.id;flat.className=to.className;to.parentNode.replaceChild(flat,to);}
later(function(){try{var root=document.documentElement,cw=Math.max(1,root.clientWidth||w),ch=Math.max(1,root.clientHeight||h),copy=root.cloneNode(true),i,from=root.querySelectorAll('img'),to=copy.querySelectorAll('img');
for(i=0;i<from.length&&i<to.length;i++){to[i].setAttribute('decoding','sync');if(!/^data:/i.test(to[i].getAttribute('src')||'')){to[i].removeAttribute('srcset');still(from[i],to[i]);}}
from=root.querySelectorAll('canvas');to=copy.querySelectorAll('canvas');for(i=0;i<from.length&&i<to.length;i++)flatten(from[i],to[i]);
var gone;while((gone=copy.querySelector('script')))gone.remove();
var fit=';width:'+cw+'px;height:'+ch+'px',body=copy.querySelector('body');copy.setAttribute('style',(copy.getAttribute('style')||'')+fit);if(body)body.setAttribute('style',(body.getAttribute('style')||'')+fit);
var NS='http://www.w3.org/2000/svg',outer=document.createElementNS(NS,'svg'),inner=document.createElementNS(NS,'foreignObject');outer.setAttribute('width',String(cw));outer.setAttribute('height',String(ch));inner.setAttribute('width','100%');inner.setAttribute('height','100%');inner.appendChild(copy);outer.appendChild(inner);
var picture=new Image();picture.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(outer));
picture.decode().then(function(){var canvas=document.createElement('canvas'),g;canvas.width=w;canvas.height=h;g=canvas.getContext('2d');if(!g)throw new Error('no canvas');var paint=function(){g.fillStyle='#fff';g.fillRect(0,0,w,h);g.drawImage(picture,0,0,w,h);};paint();later(function(){try{paint();done(g.getImageData(0,0,w,h).data.buffer);}catch(e){done(null);}},0);}).catch(function(){done(null);});}catch(e){done(null);}},data.settle);}
function edge(value){return typeof value==='number'&&value>0&&value<=${MAX_EMBED_SHOT_EDGE}&&value===Math.floor(value);}
port.onmessage=function(event){var data=event.data;if(!data)return;if(typeof data.ping==='number')tell({kind:'echo',n:data.ping});else if(typeof data.enter==='boolean')entered=data.enter;else if(typeof data.answered==='number')answer(data);else if('copy' in data)copied(data);else if(typeof data.shot==='number'&&edge(data.width)&&edge(data.height))shoot(data);};
parent.postMessage({boardEmbed:'port'},'*',[channel.port2]);
function keep(event){if(!event.isTrusted||entered)return;apply(hold,event,[]);apply(halt,event,[]);}
addEventListener('pointerdown',function(event){if(event.isTrusted){entered=true;tell({kind:'press',age:age(event)});}},true);
var CONTROL_KEYS=' |Enter|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown'.split('|');
function history(event){if(event.altKey||!(event.ctrlKey||event.metaKey))return '';var key=String(event.key),code=key.charCodeAt(0)>127?event.keyCode:0,letter=code===90?'z':code===89?'y':key.toLowerCase();if(letter==='z')return event.shiftKey?'Redo':'Undo';return letter==='y'&&event.ctrlKey&&!event.metaKey&&!event.shiftKey?'Redo':'';}
var FIELD='textarea,select,[role=textbox],[role=searchbox],[role=combobox],[role=spinbutton],input:not([type=button],[type=checkbox],[type=radio],[type=range],[type=submit],[type=reset],[type=color],[type=file],[type=image])';
function typing(){if(document.designMode==='on')return true;var node=document.activeElement;while(node&&node.shadowRoot&&node.shadowRoot.activeElement)node=node.shadowRoot.activeElement;return !!node&&(node.isContentEditable===true||apply(matches,node,[FIELD]));}
function report(event){if(event.repeat||event.isComposing)return;var step=canChange?history(event):'';if(step&&!typing()){apply(hold,event,[]);tell({kind:'key',key:step,age:age(event)});return;}if(CONTROL_KEYS.indexOf(event.key)>=0&&!event.ctrlKey&&!event.metaKey&&!event.altKey)tell({kind:'keypress',age:age(event)});}
addEventListener('keydown',function(event){if(!event.isTrusted)return;if(event.key==='Escape'){entered=false;if(!event.repeat&&!event.isComposing&&event.keyCode!==229)tell({kind:'key',key:'Escape'});return;}report(event);keep(event);},true);
['keypress','keyup','beforeinput','paste','drop'].forEach(function(type){addEventListener(type,keep,true);});
addEventListener('dragover',function(event){if(event.isTrusted&&!entered){apply(hold,event,[]);apply(halt,event,[]);if(event.dataTransfer)event.dataTransfer.dropEffect='none';}},true);
var path=Event.prototype.composedPath,matches=Element.prototype.matches,attr=Element.prototype.getAttribute,byId=Document.prototype.getElementById,show=Element.prototype.scrollIntoView,fire=EventTarget.prototype.dispatchEvent,connected=Object.getOwnPropertyDescriptor(Node.prototype,'isConnected').get,Ui=UIEvent,Form=HTMLFormElement;
var LINK='a[href],area[href],a[*|href]',SUBMIT='button,input[type=submit],input[type=image]',IN_FORM='form a[href],form button,form input';
function modified(event){return event.ctrlKey||event.metaKey||event.shiftKey||event.altKey;}
function reach(event,selector){var nodes=apply(path,event,[]);for(var i=0;i<nodes.length;i++){var node=nodes[i];if(node instanceof Element&&apply(matches,node,[selector]))return node;}return null;}
function clicked(event){var link=reach(event,LINK);if(!link&&!reach(event,SUBMIT))return;var plain=!modified(event)&&event.button===0;if(link||!plain)apply(hold,event,[]);if(!link||!plain)return;var href=apply(attr,link,['href'])||'';if(href.charAt(0)!=='#'||href.length<2)return;var id=href.slice(1);try{id=decodeURIComponent(id);}catch(e){}var target=apply(byId,document,[id]);if(target)apply(show,target,[]);}
addEventListener('click',clicked,true);addEventListener('auxclick',clicked,true);
function entering(event){if(event.key==='Enter'&&modified(event)&&reach(event,LINK+','+IN_FORM))apply(hold,event,[]);}
addEventListener('keydown',entering,true);addEventListener('keypress',entering,true);
addEventListener('submit',function(event){var by=event.submitter,form=event.target;if(by instanceof Element&&apply(attr,by,['formmethod'])==='dialog')return;if(form instanceof Form&&form.method==='dialog')return;apply(hold,event,[]);},true);
function onPage(target){return target===window||target===document||(target instanceof Node&&apply(connected,target,[]));}
EventTarget.prototype.dispatchEvent=function(event){if(event instanceof Ui&&!event.isTrusted&&(modified(event)||!onPage(this))){if(!event.cancelable)event=new event.constructor(event.type,{bubbles:event.bubbles,cancelable:true,composed:event.composed,view:event.view,detail:event.detail,button:event.button,buttons:event.buttons,clientX:event.clientX,clientY:event.clientY,screenX:event.screenX,screenY:event.screenY,key:event.key,code:event.code,ctrlKey:event.ctrlKey,metaKey:event.metaKey,shiftKey:event.shiftKey,altKey:event.altKey});apply(hold,event,[]);}return apply(fire,this,[event]);};
var state=${scriptJson(state ?? null)},listeners=[],MAX=${MAX_HTML_STATE_CHARS};
function parse(text){if(text==null)return null;try{return fromJson(text);}catch(e){return null;}}
var api={
load:function(){return parse(state);},
save:function(value){var text;try{text=toJson(value);}catch(e){return false;}if(typeof text!=='string'||text.length>MAX)return false;state=text;parent.postMessage({boardEmbed:'save',state:text},'*');return true;},
onLoad:function(fn){return listen(listeners,fn,false);},
read:function(){return board;},
onRead:function(fn){return listen(readers,fn,board!==null);},
change:function(edits,done){if(!canChange||asked!==answered)return false;var text;try{text=toJson(edits);}catch(e){return false;}if(typeof text!=='string'||text.length>${EMBED_BOARD_LIMITS.requestChars})return false;asked+=1;whenAnswered=typeof done==='function'?done:undefined;tell({kind:'change',edits:text,nth:asked});return true;},
show:function(id){if(board===null||typeof id!=='string'||id.length>${EMBED_BOARD_LIMITS.idChars})return false;tell({kind:'show',id:id});return true;}
};
function listen(fns,fn,now){if(typeof fn!=='function')return function(){};fns.push(fn);if(now)each([fn],board);return function(){var i=fns.indexOf(fn);if(i>=0)fns.splice(i,1);};}
Object.defineProperty(window,'boardEmbed',{value:Object.freeze(api)});
addEventListener('message',function(event){if(event.source!==parent)return;var data=event.data;if(!data||data.boardEmbed!=='state')return;state=typeof data.state==='string'?data.state:null;each(listeners,parse(state));});
})();`;
}

/** What every embed's page starts with: no margins, and nothing scrolls past the card. */
export const EMBED_CLIP_STYLE = 'html,body{margin:0;padding:0;overflow:hidden}';

/**
 * For people who turn motion down: every CSS animation in the embed plays once and lands on its last frame at once.
 * In a layer of its own, so its `!important` outranks the embed's own rules.
 */
export const EMBED_CALM_STYLE =
  '@layer{@media (prefers-reduced-motion: reduce){*,::before,::after{animation-iteration-count:1!important;animation-timing-function:step-start!important}}}';

/** The `srcdoc` of an embed: policy, clip and calm styles, bootstrap, then its HTML (without a doctype of its own). */
export function buildEmbedSrcdoc(html: string, state: string | undefined): string {
  const body = html.replace(/^\s*<!doctype[^>]*>/i, '');
  const csp = EMBED_CSP.replace(/"/g, '&quot;');
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${EMBED_CLIP_STYLE}${EMBED_CALM_STYLE}</style><script>${embedBootstrap(state)}</script>${body}`;
}

/* ------------------------------------------------------------------------ */
/* Saving                                                                   */
/* ------------------------------------------------------------------------ */

/** How long saves wait for more before writing, in milliseconds. */
export const EMBED_SAVE_DELAY_MS = 400;

/** How many embeds' states one write takes while saves are waiting. */
export const EMBED_SAVES_PER_WRITE = 16;

/** How many of its own writes the saver remembers per embed. */
export const EMBED_OWN_WRITES = 8;

/** Timer functions a saver uses (injectable for tests). */
export interface SaverClock {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The page's timers as a {@link SaverClock}. */
function systemClock(): SaverClock {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let last = 0;
  return {
    setTimeout(callback, ms) {
      const key = ++last;
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key);
          callback();
        }, ms),
      );
      return key;
    },
    clearTimeout(handle) {
      if (typeof handle !== 'number') return;
      const timer = timers.get(handle);
      if (timer !== undefined) clearTimeout(timer);
      timers.delete(handle);
    },
  };
}

/** One embed's state to write. */
export type EmbedStateWrite = readonly [id: string, state: string];

/** The board's writes of its embeds' states. */
export interface StateSaver {
  /**
   * Queues an embed's state. When nothing has been written for a while it
   * writes at once; otherwise it waits, and each pause then writes up to
   * {@link EMBED_SAVES_PER_WRITE} embeds' latest states in one board change.
   * A state that is not JSON, or is too long, is dropped.
   */
  save(id: string, state: string): void;
  /** Writes the queued state of one embed now, or of all of them. */
  flush(id?: string): void;
  /** Whether a state is one this saver wrote for the embed (an echo, not someone else's change). */
  isOwnWrite(id: string, state: string | undefined): boolean;
  /** Drops everything queued. */
  cancel(): void;
}

/** Whether a state is JSON the board can keep. */
function isKeepableState(state: string): boolean {
  if (state.length > MAX_HTML_STATE_CHARS) return false;
  try {
    JSON.parse(state);
    return true;
  } catch {
    return false;
  }
}

/** A {@link StateSaver} that writes through `write` (one call per board change). */
export function createStateSaver(write: (writes: readonly EmbedStateWrite[]) => void, delay = EMBED_SAVE_DELAY_MS, clock: SaverClock = systemClock()): StateSaver {
  const queued = new Map<string, string>();
  const own = new Map<string, string[]>();
  let timer: unknown;
  const commit = (writes: readonly EmbedStateWrite[]): void => {
    if (writes.length === 0) return;
    for (const [id, state] of writes) own.set(id, [...(own.get(id) ?? []), state].slice(-EMBED_OWN_WRITES));
    write(writes);
  };
  const take = (count: number): EmbedStateWrite[] => {
    const writes = [...queued].slice(0, count);
    for (const [id] of writes) queued.delete(id);
    return writes;
  };
  // While saves come in, a write every `delay`; quiet once a pause finds nothing queued.
  const pause = (): void => {
    timer = clock.setTimeout(() => {
      timer = undefined;
      if (queued.size === 0) return;
      commit(take(EMBED_SAVES_PER_WRITE));
      pause();
    }, delay);
  };
  return {
    save(id, state) {
      if (!isKeepableState(state)) return;
      if (timer !== undefined) {
        queued.set(id, state);
        return;
      }
      commit([[id, state]]);
      pause();
    },
    flush(id) {
      if (id === undefined) return commit(take(queued.size));
      const state = queued.get(id);
      if (state === undefined) return;
      queued.delete(id);
      commit([[id, state]]);
    },
    isOwnWrite: (id, state) => state !== undefined && (own.get(id)?.includes(state) ?? false),
    cancel() {
      if (timer !== undefined) clock.clearTimeout(timer);
      timer = undefined;
      queued.clear();
    },
  };
}

/** Most messages an embed may send per second before it is stopped. */
export const EMBED_FLOOD_LIMIT = 2000;

/** Counts an embed's messages; `hit()` returns `true` once it sent too many within a second. */
export function createFloodGuard(limit = EMBED_FLOOD_LIMIT, windowMs = 1000): { hit(now?: number): boolean } {
  let start = -Infinity;
  let count = 0;
  return {
    hit(now = Date.now()) {
      if (now - start >= windowMs) {
        start = now;
        count = 0;
      }
      count += 1;
      return count > limit;
    },
  };
}

/** What the view of a stopped embed says. */
export const EMBED_STOP_MESSAGES = {
  navigated: uiText('Web embed disabled. It navigated away from its content. Reopen the board to run it again.'),
  flooded: uiText('Web embed disabled. It sent the board more than it can handle. Reopen the board to run it again.'),
  silent: uiText('Web embed stopped. It wasn\u2019t responding.'),
  keyboard: uiText('Web embed disabled: It kept taking over the keyboard.'),
} as const;

/** What the view of an embed whose HTML is refused says. */
export const EMBED_REFUSED_MESSAGE = uiText('This embed could not be shown safely. Ask the agent to rewrite it without iframe, link or noscript elements, or the word shadowrootmode.');

/** A reason an embed was stopped. */
export type EmbedStopReason = keyof typeof EMBED_STOP_MESSAGES;

/** Whether an embed stopped for `reason` may run again in place (the others run again when the board is reopened). */
export function canRunEmbedAgain(reason: EmbedStopReason): boolean {
  return reason === 'keyboard' || reason === 'silent';
}

/** Longest embed title an announcement names whole. */
const ANNOUNCED_TITLE_CHARS = 31;

/** An embed's page title cut for an announcement, or `undefined` without one. */
export function announcedEmbedTitle(title: string | undefined): string | undefined {
  if (title === undefined || title.length <= ANNOUNCED_TITLE_CHARS) return title;
  let end = ANNOUNCED_TITLE_CHARS - 1;
  // Not between the two halves of a surrogate pair.
  const last = title.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${title.slice(0, end)}…`;
}

/** Said when an embed is stopped for taking the keyboard (`title`: its page title, if any; `key`: the Return key's name). */
export function embedKeyboardStopMessage(title: string | undefined, key: string): string {
  const name = announcedEmbedTitle(title);
  return name === undefined
    ? uiFormat`A web embed was disabled: It kept taking over the keyboard. Press ${key} on it to run it again.`
    : uiFormat`${name} was disabled: It kept taking over the keyboard. Press ${key} on it to run it again.`;
}

/** Said when a stopped embed runs again. */
export const EMBED_RUNS_AGAIN_MESSAGE = uiText('The web embed runs again.');

/** What an embed is showing now, as the keyboard and screen readers know it. */
export type EmbedShown = 'runs' | 'starting' | 'hung' | 'stopped' | 'off';

/** How long an embed run again shows that it is starting before its frame loads again, ms. */
export const EMBED_STARTING_MS = 1500;

/** How long the board waits to say how many embeds it stopped for not responding, ms (they often stop together). */
export const EMBED_SILENT_STOPS_SAY_MS = 1200;

/** What the board says and shows about an embed that stopped answering. */
export const EMBED_SILENCE_MESSAGES = {
  starting: uiText('Starting\u2026'),
  hung: uiText('This web embed isn\u2019t responding.'),
  hungLeft: uiText('The web embed isn\u2019t responding. You\u2019re back on the board.'),
  responding: uiText('The web embed is responding again.'),
  /** Said once for the embeds stopped together. */
  stopped: (count: number): string =>
    count === 1 ? uiText('The board stopped a web embed. It wasn\u2019t responding.') : uiFormat`The board stopped ${count.toLocaleString('en-US')} web embeds. They weren\u2019t responding.`,
  /** The keyboard came back from an embed that took it: on the embed (`onIt`) or elsewhere. */
  takenBack: (onIt: boolean, enter: string): string =>
    onIt ? uiFormat`Back on the board. To use the web embed, press ${enter} on it.` : uiFormat`Moved back out of the web embed. To use it, go to it on the board and press ${enter}.`,
} as const;

/** An embed item's spoken name while it is not running normally. */
export function embedItemName(name: string, shown: EmbedShown | undefined): string {
  if (shown === 'off') return uiFormat`${name}, disabled`;
  if (shown === 'hung') return uiFormat`${name}, not responding`;
  if (shown === 'stopped') return uiFormat`${name}, stopped`;
  return name;
}

/* ------------------------------------------------------------------------ */
/* Heartbeat                                                                */
/* ------------------------------------------------------------------------ */

/** How often the board pings an embed, ms. */
export const EMBED_HEARTBEAT_MS = 1000;
/** Pings in a row an embed may miss before it is hidden (silent). */
export const EMBED_MISSES_TO_SILENCE = 5;
/** The same while Enter has handed the embed the keyboard (someone is typing into it). */
export const EMBED_MISSES_TO_SILENCE_ENTERED = 3;
/** Pings in a row an embed may miss before it is stopped. */
export const EMBED_MISSES_TO_STOP = 60;

/** What a heartbeat beat found: all well, the embed just went silent (hide it), or it must stop. */
export type HeartbeatVerdict = 'ok' | 'silent' | 'stop';

/** An embed's heartbeat: a ping every beat, answered by an echo. */
export interface Heartbeat {
  /**
   * One beat: what the last ping's answer (or its absence) means, and the number of the ping to send now.
   * `entered`: Enter handed the embed the keyboard, so it goes silent sooner.
   */
  beat(entered?: boolean): { verdict: HeartbeatVerdict; ping: number };
  /** The echo of ping `n` arrived; `true` when it ends a silence (show the embed again). */
  echo(n: number): boolean;
  /** Skips a beat without counting a miss (the page is hidden, so the embed may be paused). */
  rest(): void;
  /** Whether the embed is silent now. */
  readonly silent: boolean;
  /** Whether it has missed more than one ping and the last is still unanswered (it may be holding up the page). */
  readonly late: boolean;
}

/**
 * A {@link Heartbeat}: a ping answered before
 * the next beat resets the misses; {@link EMBED_MISSES_TO_SILENCE} misses in
 * a row make the embed silent until an echo arrives;
 * {@link EMBED_MISSES_TO_STOP} stop it.
 */
export function createHeartbeat(missesToSilence = EMBED_MISSES_TO_SILENCE, missesToStop = EMBED_MISSES_TO_STOP, missesToSilenceEntered = Math.min(missesToSilence, EMBED_MISSES_TO_SILENCE_ENTERED)): Heartbeat {
  let sent = 0;
  let answered = true;
  let misses = 0;
  let silent = false;
  return {
    beat(entered = false) {
      let verdict: HeartbeatVerdict = 'ok';
      if (answered) misses = 0;
      else {
        misses += 1;
        if (misses >= missesToStop) verdict = 'stop';
        else if (misses >= (entered ? missesToSilenceEntered : missesToSilence) && !silent) {
          silent = true;
          verdict = 'silent';
        }
      }
      answered = false;
      sent += 1;
      return { verdict, ping: sent };
    },
    echo(n) {
      if (n !== sent) return false;
      answered = true;
      misses = 0;
      if (!silent) return false;
      silent = false;
      return true;
    },
    rest() {
      answered = true;
    },
    get silent() {
      return silent;
    },
    get late() {
      return misses > 1 && !answered;
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Keyboard guard                                                           */
/* ------------------------------------------------------------------------ */

/** Oldest a press inside an embed may be and still hand it the keyboard, ms. */
export const EMBED_PRESS_MAX_AGE_MS = 1000;
/** How long a press the board did not accept excuses an embed for taking focus, ms. */
export const EMBED_EXCUSE_MS = 500;
/** How long after being handed the keyboard focus elsewhere does not end an embed's hold, ms. */
export const EMBED_JUST_ALLOWED_MS = 250;
/** How long the board waits before judging an embed that took focus, ms. */
export const EMBED_FOCUS_SETTLE_MS = 50;
/** Take-backs that stop an embed (the last one stops it). */
export const EMBED_TAKE_BACKS_TO_STOP = 3;

/**
 * What to do about an embed holding the keyboard: leave it (it may), take
 * focus back without counting it (a press excuses it), take it back, or
 * stop the embed.
 */
export type KeyboardVerdict = 'keep' | 'excused' | 'take-back' | 'stop';

/** Whether an embed may hold the keyboard, and what to do when it takes it anyway. */
export interface KeyboardGuard {
  /** Whether the embed may hold the keyboard now. */
  readonly owner: boolean;
  /**
   * A press inside the embed, `age` ms old, was heard at `now`; `accepted`
   * when the board lets the press reach it (the embed is live). Returns
   * whether the embed now may hold the keyboard.
   */
  pressed(age: number, accepted: boolean, now: number): boolean;
  /** The board hands the embed the keyboard at `now` (Enter on it): it may hold it, and is forgiven. */
  allow(now: number): void;
  /** The embed may no longer hold the keyboard (Escape, a press on the board). */
  release(): void;
  /** Focus is elsewhere on the page at `now`: the hold ends, unless the embed was just handed the keyboard. */
  left(now: number): void;
  /** The embed was seen taking the keyboard a moment before `now`: what to do. */
  settle(now: number): KeyboardVerdict;
}

/**
 * A {@link KeyboardGuard}: an embed
 * may hold the keyboard after a fresh press inside it or after Enter hands
 * it over; taking it otherwise is taken back, and the
 * {@link EMBED_TAKE_BACKS_TO_STOP}th time stops the embed. A press resets
 * the count.
 */
export function createKeyboardGuard(): KeyboardGuard {
  let owner = false;
  let allowedAt = -Infinity;
  let excusedUntil = -Infinity;
  let takeBacks = 0;
  const allow = (now: number): void => {
    owner = true;
    allowedAt = now;
    excusedUntil = -Infinity;
    takeBacks = 0;
  };
  return {
    get owner() {
      return owner;
    },
    pressed(age, accepted, now) {
      if (accepted && age <= EMBED_PRESS_MAX_AGE_MS) {
        allow(now);
        return true;
      }
      excusedUntil = now + EMBED_EXCUSE_MS;
      return false;
    },
    allow,
    release() {
      owner = false;
    },
    left(now) {
      if (now - allowedAt > EMBED_JUST_ALLOWED_MS) owner = false;
    },
    settle(now) {
      if (owner) return 'keep';
      if (now <= excusedUntil) {
        excusedUntil = -Infinity;
        return 'excused';
      }
      takeBacks += 1;
      if (takeBacks < EMBED_TAKE_BACKS_TO_STOP) return 'take-back';
      takeBacks = 0;
      return 'stop';
    },
  };
}
