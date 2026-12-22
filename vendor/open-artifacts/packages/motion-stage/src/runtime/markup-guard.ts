/*
 * A frame's page and a <link> element can each reach a server the moment they exist (a link's preconnect or prefetch
 * does, whatever the stage's content policy says), so the stage refuses them where they are made: by element name, in
 * markup a string sets, and in a document a parser returns. Markup is set only in HTML documents (an XML one can make
 * a link with no tag in the string), no Trusted Types default policy can rewrite a string after these checks, and a
 * link made some other way is removed as soon as it is added.
 */

/** Elements the stage refuses: what can load another page, and a link. */
const REFUSED = new Set(['iframe', 'frame', 'frameset', 'object', 'embed', 'portal', 'fencedframe', 'link']);
const LINK = new Set(['link']);

/** Whether an element name is one of `kinds`: any part of it between colons counts (a qualified name's local part is the one after the first colon). */
const nameIs = (name: string, kinds: ReadonlySet<string>): boolean => name.toLowerCase().split(':').some((part) => kinds.has(part));

/** What ends a tag name's prefix, and what may follow the name. */
const PREFIX_STOPS = '\t\n\f\r /<>:';
const endsName = (char: string | undefined): boolean => char !== undefined && (char === '/' || char === '>' || char.trim() === '');

/**
 * Whether markup has a start tag of one of `kinds`, with or without a prefix. It also finds one inside script text or a
 * quoted attribute, which is the safe side.
 */
function hasTag(markup: string, kinds: ReadonlySet<string>): boolean {
  const text = markup.toLowerCase();
  const kindAt = (from: number): boolean => [...kinds].some((kind) => text.startsWith(kind, from) && endsName(text[from + kind.length]));
  for (let open = text.indexOf('<'); open !== -1; open = text.indexOf('<', open + 1)) {
    let end = open + 1;
    while (end < text.length && !PREFIX_STOPS.includes(text[end]!)) end += 1;
    if (kindAt(open + 1) || (text[end] === ':' && kindAt(end + 1))) return true;
  }
  return false;
}
const FOUND = 'iframe,frame,frameset,object,embed,portal,fencedframe,link,template';
const XHTML = 'http://www.w3.org/1999/xhtml';

export const FRAME_REFUSED = 'A film can’t make an <iframe>, <frame>, <object>, <embed> or <fencedframe>. Draw what it would show instead.';
export const LINK_REFUSED = 'A film can’t make a <link> element.';
export const LINK_REMOVED = 'A film can’t hold a <link> element, so it was removed.';
export const MARKUP_NOT_HTML = 'A film can set markup only in an HTML document.';
export const PARSED_FRAME = 'A film can’t parse markup that holds a frame or a <link> element.';
export const DEFAULT_POLICY_REFUSED = 'A film can’t make a Trusted Types default policy.';

/** Why an element of this name is refused; null when it may be made. */
export function nameRefusal(name: string): string | null {
  if (!nameIs(name, REFUSED)) return null;
  return nameIs(name, LINK) ? LINK_REFUSED : FRAME_REFUSED;
}

/** Why this markup is refused; null when it may be set. */
export function markupRefusal(markup: string): string | null {
  if (!hasTag(markup, REFUSED)) return null;
  return hasTag(markup, LINK) ? LINK_REFUSED : FRAME_REFUSED;
}

type Native = (this: unknown, ...args: unknown[]) => unknown;
type Check = (self: unknown, args: unknown[]) => void;

const apply = Reflect.apply;
const describe = Object.getOwnPropertyDescriptor;

function refuse(message: string): never {
  throw new TypeError(message);
}

/** Strings, made once before any check, so a film's toString cannot run between the check and the call. */
function asStrings(args: unknown[], upTo: number): void {
  for (let i = 0; i <= upTo && i < args.length; i += 1) if (args[i] !== null && args[i] !== undefined) args[i] = String(args[i]);
}

/** Wraps a method (or a setter) so `check` runs first. Left configurable: the guards that come after may wrap it again. */
function wrap(owner: object | null | undefined, key: string, check: Check, setter = false): void {
  const was = owner ? describe(owner, key) : undefined;
  if (owner == null || was === undefined) return;
  const guarded = (native: Native): Native =>
    function (this: unknown, ...args: unknown[]) {
      check(this, args);
      return apply(native, this, args);
    };
  if (setter && was.set) Object.defineProperty(owner, key, { get: was.get, set: guarded(was.set as Native), enumerable: was.enumerable, configurable: true });
  else if (!setter && typeof was.value === 'function') Object.defineProperty(owner, key, { value: guarded(was.value as Native), writable: true, enumerable: was.enumerable, configurable: true });
}

export function guardMarkup(): void {
  const nodeType = describe(Node.prototype, 'nodeType')!.get!;
  const ownerDocument = describe(Node.prototype, 'ownerDocument')!.get!;
  const contentType = describe(Document.prototype, 'contentType')!.get!;
  const rangeRoot = describe(Range.prototype, 'commonAncestorContainer')!.get!;
  const templateContent = describe(HTMLTemplateElement.prototype, 'content')!.get!;
  const localName = describe(Element.prototype, 'localName')!.get!;
  const namespace = describe(Element.prototype, 'namespaceURI')!.get!;
  const listLength = describe(NodeList.prototype, 'length')!.get!;
  const listItem = NodeList.prototype.item;
  const findIn: Record<number, Native> = { 9: Document.prototype.querySelectorAll as Native, 11: DocumentFragment.prototype.querySelectorAll as Native };
  const findOne = Document.prototype.querySelector as Native;
  const remove = Element.prototype.remove as Native;

  const inHtml = (node: unknown): void => {
    const doc = apply(nodeType, node, []) === 9 ? node : apply(ownerDocument, node, []);
    if (apply(contentType, doc, []) !== 'text/html') refuse(MARKUP_NOT_HTML);
  };
  const holdsFrame = (root: unknown): boolean => {
    const found = apply(findIn[apply(nodeType, root, []) as number]!, root, [FOUND]);
    const count = apply(listLength, found, []) as number;
    for (let i = 0; i < count; i += 1) {
      const element = apply(listItem, found, [i]);
      if (apply(localName, element, []) !== 'template') return true;
      // An HTML template keeps its children in a fragment of its own; any other's children are in the list already.
      if (apply(namespace, element, []) === XHTML && holdsFrame(apply(templateContent, element, []))) return true;
    }
    return false;
  };
  const byName = (at: number): Check => (_self, args) => {
    asStrings(args, at);
    const why = typeof args[at] === 'string' ? nameRefusal(args[at] as string) : null;
    if (why !== null) refuse(why);
  };
  const byMarkup = (at: number, context: 'self' | 'range' | null): Check => (self, args) => {
    asStrings(args, at);
    if (context !== null) inHtml(context === 'range' ? apply(rangeRoot, self, []) : self);
    const why = typeof args[at] === 'string' ? markupRefusal(args[at] as string) : null;
    if (why !== null) refuse(why);
  };

  wrap(Document.prototype, 'createElement', byName(0));
  wrap(Document.prototype, 'createElementNS', byName(1));
  wrap(DOMImplementation.prototype, 'createDocument', byName(1));
  wrap(Element.prototype, 'innerHTML', byMarkup(0, 'self'), true);
  wrap(Element.prototype, 'outerHTML', byMarkup(0, 'self'), true);
  wrap(Element.prototype, 'insertAdjacentHTML', byMarkup(1, 'self'));
  wrap(typeof ShadowRoot === 'undefined' ? null : ShadowRoot.prototype, 'innerHTML', byMarkup(0, 'self'), true);
  wrap(Range.prototype, 'createContextualFragment', byMarkup(0, 'range'));

  const parse = describe(DOMParser.prototype, 'parseFromString')?.value as Native | undefined;
  if (parse) {
    const check = byMarkup(0, null);
    Object.defineProperty(DOMParser.prototype, 'parseFromString', {
      value: function (this: unknown, ...args: unknown[]) {
        check(this, args);
        const parsed = apply(parse, this, args);
        if (holdsFrame(parsed)) refuse(PARSED_FRAME);
        return parsed;
      },
      writable: true,
      configurable: true,
    });
  }

  const policies = (globalThis as { TrustedTypePolicyFactory?: { prototype: object } }).TrustedTypePolicyFactory;
  wrap(policies?.prototype, 'createPolicy', (_self, args) => {
    asStrings(args, 0);
    if (args[0] === 'default') refuse(DEFAULT_POLICY_REFUSED);
  });

  let told = false;
  new MutationObserver(() => {
    let removed = false;
    for (let link = apply(findOne, document, ['link']); link !== null; link = apply(findOne, document, ['link'])) {
      apply(remove, link, []);
      removed = true;
    }
    if (removed && !told) {
      told = true;
      console.error(LINK_REMOVED);
    }
  }).observe(document, { childList: true, subtree: true });
}
