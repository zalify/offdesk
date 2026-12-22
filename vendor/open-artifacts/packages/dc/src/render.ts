/**
 * Renders a template tree with React.
 *
 * The template is walked as written; nothing is compiled to code, so a
 * template can never run anything the logic class did not return. Each DOM
 * element gets `data-dc-tpl="<tid>"` so the editor can map what the viewer
 * clicks back to the template node.
 */

import {
  Fragment,
  cloneElement,
  createContext,
  createElement,
  isValidElement,
  useContext,
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentType,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { VOID_ELEMENTS, attributeValue, type HtmlAttribute, type HtmlElement, type HtmlNode } from './html.ts';
import { evaluateHole, holeText, interpolate, splitHoles, wholeHole, type Scope } from './holes.ts';
import { camelCase, kebabCase, parseStyle, toReactStyle } from './style.ts';
import { STATE_STYLE_ATTRIBUTE, stateOfAttribute, stateStyleSheet, type StateStyle } from './pseudo-style.ts';
import type { TemplateModel } from './template.ts';
import { ImportGuard, type MountHolder } from './import-guard.ts';
import { SLOT_ATTRIBUTE, slotElements, slotLabel, slotOf, splitSlots } from './slots.ts';
import { MOUNT_TAG, mountBox, noteMountTagged, type MountTag } from './mounts.ts';
import { StyledForm } from './form-style.ts';

/** Attribute naming the template node a DOM element came from. */
export const TID_ATTRIBUTE = 'data-dc-tpl';
/** Attribute marking a `<dc-import>` / `<x-import>` boundary: clicks inside select the import. */
export const BOUNDARY_ATTRIBUTE = 'data-dc-boundary';

/** What the renderer needs from its host. */
export interface RenderHost {
  /**
   * The component for `<dc-import name>`; `undefined` while it loads,
   * `null` when it failed (the error is reported by the host).
   */
  importComponent(name: string): ComponentType<Record<string, unknown>> | null | undefined;
  /** Resolves `<x-import component-from-global-scope="Ns.Comp">`. */
  globalComponent(path: string): ComponentType<Record<string, unknown>> | null;
  /** Why a global component is still missing, once it counts as missing; `null` while it may yet arrive. */
  globalError?(path: string): string | null;
  /** Where `<helmet>` content goes; `null` drops it. */
  head: Element | null;
  /** Stamp {@link TID_ATTRIBUTE} on elements (off inside imported children). */
  stamp: boolean;
  /** Values are still arriving: unresolved loops and branches use their `hint-*` placeholders. */
  streaming: boolean;
  /** The component whose template this is, named in an import's error (`Lib.Card in Main`). */
  owner?: string;
  /** Changes when the owner's template or logic changes: a crashed import gets a fresh start. */
  version?: number;
  /** An imported component started failing (`true`), or its error went away (`false`). */
  importError?(message: string, failing: boolean): void;
  /** The component drawing: imports with content or a `ref` tell it whether they fail, so it can wait to mount. */
  holder?: MountHolder;
  /** After a draw: whether a named part handed to a component (`dc-slot`) shows up in what it drew. */
  slotSeen?(message: string, seen: boolean): void;
  /**
   * Draw a component placed directly inside another one as itself, with no box around it (see `mounts.ts`).
   * Off by default: the host must also mark the drawn elements after each draw.
   */
  directMounts?: boolean;
  /** Draws the owner again: a nest of components fell back to boxes after one of them failed. */
  redraw?(): void;
}

/** HTML attribute names React spells differently. */
const ATTRIBUTE_NAMES: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
  maxlength: 'maxLength',
  minlength: 'minLength',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  contenteditable: 'contentEditable',
  crossorigin: 'crossOrigin',
  srcset: 'srcSet',
  autoplay: 'autoPlay',
  autofocus: 'autoFocus',
  autocomplete: 'autoComplete',
  novalidate: 'noValidate',
  spellcheck: 'spellCheck',
  enterkeyhint: 'enterKeyHint',
  inputmode: 'inputMode',
  playsinline: 'playsInline',
  referrerpolicy: 'referrerPolicy',
  datetime: 'dateTime',
  usemap: 'useMap',
  frameborder: 'frameBorder',
  'accept-charset': 'acceptCharset',
  'http-equiv': 'httpEquiv',
  'xlink:href': 'xlinkHref',
  'xml:space': 'xmlSpace',
  'xml:lang': 'xmlLang',
  'xml:base': 'xmlBase',
  'xmlns:xlink': 'xmlnsXlink',
};

/** SVG tags whose camel case matters. */
const SVG_CAMEL_TAGS = new Map(
  [
    'clipPath', 'foreignObject', 'linearGradient', 'radialGradient', 'textPath', 'feBlend', 'feColorMatrix',
    'feComposite', 'feDropShadow', 'feFlood', 'feGaussianBlur', 'feMerge', 'feMergeNode', 'feOffset',
    'feTurbulence', 'feDisplacementMap', 'animateTransform', 'animateMotion', 'feImage',
    'feComponentTransfer', 'feConvolveMatrix', 'feDiffuseLighting', 'feDistantLight', 'fePointLight', 'feSpecularLighting',
    'feSpotLight', 'feTile', 'feMorphology', 'feFuncA', 'feFuncR', 'feFuncG', 'feFuncB',
  ].map((name) => [name.toLowerCase(), name]),
);

/** Parents in which whitespace text is not allowed. */
const NO_TEXT_PARENTS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'select', 'helmet', 'svg', 'g', 'defs']);

/** Template-only attributes that never reach the DOM. */
const CONTROL_ATTRIBUTES = new Set(['hint-placeholder-count', 'hint-placeholder-val', 'hint-size', SLOT_ATTRIBUTE]);

/** React prop name of an attribute. */
export function reactAttributeName(name: string): string {
  const lower = name.toLowerCase();
  if (Object.hasOwn(ATTRIBUTE_NAMES, lower)) return ATTRIBUTE_NAMES[lower]!;
  if (/^xlink:(?:title|role|arcrole|show|actuate|type)$/.test(lower)) return 'xlink' + lower[6]!.toUpperCase() + lower.slice(7);
  if (lower.startsWith('data-') || lower.startsWith('aria-')) return lower;
  if (name.includes('-')) return name.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
  return name;
}

/** The value of an attribute for React: literal string, raw hole value, or interpolated string. */
function attributeProp(attr: HtmlAttribute, scopes: readonly Scope[]): unknown {
  if (attr.value === null) return true;
  const hole = wholeHole(attr.value);
  if (hole) return evaluateHole(hole, scopes);
  // Combining attributes may join many fields. Never stringify callbacks, nodes or refs.
  if (!attr.value.includes('{{')) return attr.value;
  return splitHoles(attr.value).map((part) => {
    if (part.kind === 'text') return part.text;
    const field = evaluateHole(part.hole, scopes);
    if (Array.isArray(field)) return field.map(holeText).join(',');
    return typeof field === 'boolean' ? String(field) : holeText(field);
  }).join('');
}

/** The name an image gets when nothing names it. */
export const UNNAMED_IMAGE_LABEL = 'Image';
/** Marks an `aria-label` the renderer added to an unnamed image, so readers of the page can tell it from a written one. */
export const NO_ALT_ATTRIBUTE = 'data-dc-no-alt';

/** Elements that take their accessible name from what is inside them. */
const NAMING_TAGS = new Set(['a', 'button', 'label', 'legend', 'summary', 'figcaption', 'option', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'caption']);
const NAMING_ROLES = new Set([
  'button', 'link', 'heading', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem',
  'checkbox', 'radio', 'switch', 'tooltip', 'gridcell', 'columnheader', 'rowheader',
]);
const INLINE_TAGS = new Set('a abbr b bdi bdo br cite code del dfn em i ins kbd mark q s samp small span strike strong sub sup u var wbr'.split(' '));

function roleTokens(role: unknown): string[] {
  return typeof role === 'string' ? role.toLowerCase().split(/\s+/).filter(Boolean) : [];
}

/**
 * Whether something around an element in the template already names it: a link, a button, a heading or a
 * like role, or a component it is the content of (with only inline wrappers, loops and branches between).
 */
export function namedByAncestor(element: HtmlElement): boolean {
  let direct = true;
  for (let ancestor = element.parent; ancestor; ancestor = ancestor.parent) {
    const role = attributeValue(ancestor, 'role') ?? '';
    if (NAMING_TAGS.has(ancestor.tag) || role.includes('{{') || roleTokens(role).some((token) => NAMING_ROLES.has(token))) return true;
    if (ancestor.tag.includes('-') && !ancestor.tag.startsWith('sc-')) {
      if (direct) return true;
    } else if (ancestor.tag !== 'sc-if' && ancestor.tag !== 'sc-for' && ancestor.tag !== 'picture' && !INLINE_TAGS.has(ancestor.tag)) {
      direct = false;
    }
  }
  return false;
}

/** Whether an image's props leave it with no name: no alt, label or title, and not hidden from assistive tech. */
export function imageNeedsName(props: Record<string, unknown>): boolean {
  const blank = (value: unknown): boolean => value == null || typeof value === 'boolean' || (typeof value === 'string' && value.trim() === '');
  if ((props.alt != null && props.alt !== false) || !blank(props['aria-label']) || !blank(props['aria-labelledby']) || !blank(props.title)) return false;
  const roles = roleTokens(props.role);
  return !roles.includes('presentation') && !roles.includes('none') && String(props['aria-hidden']).toLowerCase() !== 'true';
}

/** True inside a component that something around it names, so the images in it are left alone. */
const NamedContent = createContext(false);

function UnnamedImage({ imageProps }: { imageProps: Record<string, unknown> }): ReactNode {
  const named = useContext(NamedContent);
  return createElement('img', named ? imageProps : { ...imageProps, 'aria-label': UNNAMED_IMAGE_LABEL, [NO_ALT_ATTRIBUTE]: '' });
}

/** Puts an imported component in its named context when something around the import names it. */
function inNamedContext(element: HtmlElement, node: ReactNode): ReactNode {
  return namedByAncestor(element) ? createElement(NamedContent.Provider, { value: true }, node) : node;
}

/** Builds the React props of a plain element; `states` collects its state styles (`style-hover`…). */
function elementProps(element: HtmlElement, tid: number, scopes: readonly Scope[], host: RenderHost, states: Partial<Record<StateStyle, string>> = {}): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  const hasChange = element.attrs.some((attr) => /^on(change|input)$/i.test(attr.name));
  for (const attr of element.attrs) {
    const lower = attr.name.toLowerCase();
    if (CONTROL_ATTRIBUTES.has(lower) || lower === NO_ALT_ATTRIBUTE) continue;
    // A state style becomes a rule of its own, never a DOM attribute.
    const state = stateOfAttribute(attr.name);
    if (state) {
      const value = attributeProp(attr, scopes);
      if (typeof value === 'string') states[state] = value;
      continue;
    }
    const name = reactAttributeName(attr.name);
    let value = attributeProp(attr, scopes);
    // Event handlers must be functions; inline handler strings never run.
    if (/^on[A-Za-z]/.test(name)) {
      if (typeof value !== 'function') continue;
      props[name.length > 2 ? `on${name[2]!.toUpperCase()}${name.slice(3)}` : name] = value;
      continue;
    }
    if (name === 'style') {
      if (typeof value === 'string') value = toReactStyle(value);
      else if (!value || typeof value !== 'object') continue;
    }
    // Uncontrolled form fields unless the logic class handles changes.
    if ((name === 'value' || name === 'checked') && !hasChange && ['input', 'textarea', 'select'].includes(element.tag)) {
      props[name === 'value' ? 'defaultValue' : 'defaultChecked'] = value;
      continue;
    }
    if (value === undefined || value === null || value === false) {
      if (value === false && (name.startsWith('aria-') || name.startsWith('data-'))) props[name] = 'false';
      continue;
    }
    props[name] = value;
  }
  if (host.stamp && tid >= 0) props[TID_ATTRIBUTE] = String(tid);
  return props;
}

/** Says, for each named part handed to the component in `box`, whether it drew it (not while it is failing). */
function reportSlots(box: HTMLElement, checks: readonly { message: string; tids: number[] }[], seen: (message: string, seen: boolean) => void): void {
  if (box.querySelector(':scope > [data-dc-placeholder]')) return;
  for (const check of checks) seen(check.message, check.tids.some((tid) => box.querySelector(`[${TID_ATTRIBUTE}="${tid}"]`) !== null));
}

/** The box an import shows while its component is missing or failing, with why once there is a reason. */
function importPlaceholder(name: string, hint: string | undefined, error: string | null): ReactNode {
  return createElement(
    'div',
    { style: { ...hintSizeStyle(hint), background: 'rgba(127,127,127,0.08)', borderRadius: 4 }, 'data-dc-placeholder': name, title: name },
    error ? createElement('div', { 'data-dc-placeholder-error': '', style: { padding: 8, font: '12px/1.4 system-ui, sans-serif', color: '#b42318' } }, error) : null,
  );
}

/** Converts a `hint-size="W,H"` to a placeholder style. */
function hintSizeStyle(hint: string | undefined): Record<string, string> {
  const [width, height] = (hint ?? '').split(',').map((part) => part.trim());
  return { width: width || '100%', height: height || '80px' };
}

/** Apply attributes and object spreads in source order. Explicit names go from kebab to camel case. */
function importProps(element: HtmlElement, scopes: readonly Scope[], skip: readonly string[]): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const attr of element.attrs) {
    const lower = attr.name.toLowerCase();
    if (skip.includes(lower) || CONTROL_ATTRIBUTES.has(lower)) continue;
    const key = attr.name.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    const value = attributeProp(attr, scopes);
    if (key === 'dcProps') {
      if (value && typeof value === 'object') {
        for (const [name, field] of Object.entries(value)) {
          if (name !== '__proto__') props[name] = field;
        }
      }
    } else if (key !== '__proto__') props[key] = value;
  }
  return props;
}

/** The style properties an import's own `style` keeps: they place and size the box around the component. */
const IMPORT_BOX_PROPERTIES = new Set(['position', 'inset', 'top', 'right', 'bottom', 'left', 'width', 'height', 'z-index', 'transform']);

/**
 * The box an import draws its component in. Its `style` never reaches the component: the placing and sizing
 * properties go on the box, and the rest (flex, margins, grid placement, min/max sizes) are dropped. Without
 * any of them the box takes no room of its own.
 */
export function importBoxStyle(element: HtmlElement, scopes: readonly Scope[]): Record<string, string | number> {
  const attr = element.attrs.find((a) => a.name.toLowerCase() === 'style');
  const style = attr ? attributeProp(attr, scopes) : undefined;
  const kept = new Map<string, string | number>();
  const keep = (property: string, value: string | number): void => {
    if (!IMPORT_BOX_PROPERTIES.has(property)) return;
    // A repeated property moves to where it was last written, so `inset` and a side keep their written order.
    kept.delete(property);
    kept.set(property, value);
  };
  if (typeof style === 'string') {
    for (const declaration of parseStyle(style)) keep(declaration.property, declaration.important ? `${declaration.value} !important` : declaration.value);
  } else if (style && typeof style === 'object') {
    // A style object from a hole: React keys (`zIndex`) or CSS names.
    for (const [key, value] of Object.entries(style)) {
      if (typeof value === 'string' || typeof value === 'number') keep(key.startsWith('--') ? key : kebabCase(key), value);
    }
  }
  if (kept.size === 0) return { display: 'contents' };
  if (typeof style === 'string') tieInsetToSides(kept);
  return Object.fromEntries([...kept].map(([property, value]) => [camelCase(property), value]));
}

const POSITION_SIDES = ['inset', 'top', 'right', 'bottom', 'left'];

/**
 * `inset` written with a side (`inset: 0; top: 8px`) only works in written order, and React updates just the values
 * that changed: a new `inset` alone would cover the side. Every one of them gets the same invisible tail (spaces and
 * tabs) that changes with the `inset` value and the order, so they are all set again, in order.
 */
function tieInsetToSides(kept: Map<string, string | number>): void {
  const sides = [...kept.keys()].filter((property) => POSITION_SIDES.includes(property));
  if (sides.length < 2 || !kept.has('inset')) return;
  let hash = 0;
  for (const char of `${sides.join(',')}|${kept.get('inset')}`) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  const tail = ` ${hash.toString(2).replace(/0/g, ' ').replace(/1/g, '\t')}`;
  for (const side of sides) kept.set(side, `${kept.get(side)}${tail}`);
}

/* ------------------------- components drawn as themselves ------------------------- */

/** What the template says about an `<x-import>` for drawing it without a box. */
interface NestFacts {
  /** It names a component by a dotted name and sits directly in another such import (only branches and loops between). */
  nested: boolean;
  /** The outermost import of its nest (itself when it is not nested): a failure there turns the nest back into boxes. */
  owner: HtmlElement;
  /** It is the only element in its spot all the way up to the import around it, with no loop between. */
  sole: boolean;
  /** It names a dotted component and holds another import. */
  holdsImports: boolean;
  /** Something in its content takes its name from around the import (an image left without one, an imported board). */
  needsNaming: boolean;
}

const nestFacts = new WeakMap<HtmlElement, NestFacts>();
const dottedImport = (element: HtmlElement | null): boolean => {
  if (element?.tag !== 'x-import') return false;
  const path = attributeValue(element, 'component-from-global-scope') ?? '';
  return path.includes('.') && !path.includes('{{');
};
const elementChildren = (element: HtmlElement): HtmlElement[] => element.children.filter((child): child is HtmlElement => child.type === 'element');

function contentNeedsNaming(element: HtmlElement): boolean {
  return elementChildren(element).some((child) => child.tag === 'dc-import' || (child.tag === 'img' && !namedByAncestor(child)) || contentNeedsNaming(child));
}

function factsOf(element: HtmlElement): NestFacts {
  const known = nestFacts.get(element);
  if (known) return known;
  let container = element.parent;
  while (container && (container.tag === 'sc-if' || container.tag === 'sc-for')) container = container.parent;
  const dotted = dottedImport(element);
  const nested = dotted && dottedImport(container);
  let sole = nested;
  for (let child: HtmlElement = element; sole && child !== container; ) {
    const parent = child.parent!;
    if (parent.tag === 'sc-for') sole = false;
    else {
      const slot = slotOf(child);
      const spot = parent === container ? elementChildren(parent).filter((other) => slotOf(other) === slot) : elementChildren(parent);
      sole = spot.length === 1;
    }
    child = parent;
  }
  const holds = (at: HtmlElement): boolean => elementChildren(at).some((child) => child.tag === 'x-import' || holds(child));
  const facts: NestFacts = {
    nested,
    owner: nested ? factsOf(container!).owner : element,
    sole,
    holdsImports: dotted && holds(element),
    needsNaming: contentNeedsNaming(element),
  };
  nestFacts.set(element, facts);
  return facts;
}

/** Nests whose components failed while drawn as themselves: they are drawn in boxes until the template changes. */
const crashedNests = new WeakSet<HtmlElement>();

/** Puts a tag on a component's element (the marks and size its first element gets); `false` when the props are frozen. */
function tagMount(node: ReactNode, tag: MountTag): boolean {
  if (!isValidElement(node)) return false;
  const props = node.props as Record<PropertyKey, unknown>;
  if (!Object.isExtensible(props)) return false;
  props[MOUNT_TAG] = tag;
  noteMountTagged();
  // A memo component compares props by key: a new size must change one it can see.
  props[`data-dc-mount-${tag.tid}${tag.box ? `-${Object.entries(tag.box).join()}` : ''}`.replace(/[^\w-]/g, '_')] = undefined;
  return true;
}

const FORWARD_REF = Symbol.for('react.forward_ref');
/** Where a stand-in finds how to draw its component. */
const DRAW: unique symbol = Symbol('dc-draw');

interface StandInDraw {
  /** The component as itself, with the props it was handed. */
  direct(props: Record<PropertyKey, unknown>): ReactNode;
  /** The component in its box, the box taking the `ref` the parent handed. */
  boxed(ref: unknown, props: Record<PropertyKey, unknown>): ReactNode;
}

const standIns = new WeakMap<object, ComponentType<Record<string, unknown>>>();
const NOT_COPIED = new Set(['length', 'name', 'prototype', 'arguments', 'caller', 'displayName', '$$typeof']);

/**
 * Stands in for a component that is the only child of the component around it: a parent that hands its only child a
 * `ref` (a trigger, a slot) needs an element for it, which a plain component may not give. Handed one, the stand-in
 * draws the box; otherwise the component itself.
 */
function standInFor(Component: ComponentType<Record<string, unknown>>): ComponentType<Record<string, unknown>> {
  const known = standIns.get(Component);
  if (known) return known;
  const StandIn = (props: Record<PropertyKey, unknown>): ReactNode => {
    const { ref, ...rest } = props as Record<PropertyKey, unknown> & { ref?: unknown };
    const draw = rest[DRAW] as StandInDraw;
    delete rest[DRAW];
    return ref ? draw.boxed(ref, rest) : draw.direct(rest);
  };
  for (const name of Object.getOwnPropertyNames(Component)) {
    if (NOT_COPIED.has(name)) continue;
    try {
      (StandIn as unknown as Record<string, unknown>)[name] = (Component as unknown as Record<string, unknown>)[name];
    } catch {
      // A read-only static stays behind.
    }
  }
  const named = Component as { displayName?: string; name?: string };
  (StandIn as { displayName?: string }).displayName = named.displayName ?? named.name ?? 'Component';
  standIns.set(Component, StandIn as ComponentType<Record<string, unknown>>);
  return StandIn as ComponentType<Record<string, unknown>>;
}

/** Renders a template against render values. */
export function renderTemplate(model: TemplateModel, values: Record<string, unknown>, host: RenderHost): ReactNode {
  const helmet: ReactNode[] = [];
  const body = renderNodes(model, model.nodes, null, [values], host, helmet);
  const head = host.head && helmet.length ? createPortal(createElement(Fragment, null, ...helmet), host.head) : null;
  return createElement(Fragment, null, head, ...body);
}

/** Fragments that stand for a list (a loop, an array in a hole): a component given one as its content gets the items. */
const LIST_FRAGMENTS = new WeakSet<object>();

/** A fragment of `children`, marked as a list. */
function listFragment(props: { key: string | number }, children: ReactNode[]): ReactNode {
  const fragment = createElement(Fragment, props, ...children);
  LIST_FRAGMENTS.add(fragment);
  return fragment;
}

/** Text that shows: words or a number. */
const isWords = (node: ReactNode): boolean => typeof node === 'number' || (typeof node === 'string' && /\S/.test(node));

/** The children a list stands for: fragments without words of their own open up into theirs; blank text goes. */
function itemsOf(nodes: readonly ReactNode[], prefix: string): ReactNode[] {
  return nodes.flatMap((node, index) => {
    if (node === null || node === undefined || typeof node === 'boolean' || (typeof node === 'string' && !isWords(node))) return [];
    if (Array.isArray(node)) return itemsOf(node, `${prefix}${index}:`);
    if (!isValidElement(node)) return [node];
    const key = `${prefix}${node.key ?? index}`;
    if (node.type === Fragment) {
      const inner = [(node.props as { children?: ReactNode }).children].flat() as ReactNode[];
      if (!inner.some(isWords)) return itemsOf(inner, `${key}:`);
    }
    return [cloneElement(node, { key })];
  });
}

/** Whether a node is a fragment that stands for a list. */
function isListFragment(node: ReactNode): node is ReturnType<typeof createElement> {
  return isValidElement(node) && LIST_FRAGMENTS.has(node);
}

/**
 * A text node's content: its words, where a hole holding an element or a list draws that (a list is marked as one).
 * Text with only words and plain values stays one string.
 */
function renderText(text: string, scopes: readonly Scope[], key: number, parent: HtmlElement | null, streaming: boolean): ReactNode[] {
  if (!text.includes('{{')) return [text];
  // Structural tags leave no element in the DOM. Look through them to the nearest text container.
  let container = parent;
  while (container?.tag === 'sc-if' || container?.tag === 'sc-for') container = container.parent;
  let inSvg = false;
  if (container && ['text', 'tspan', 'textpath', 'a'].includes(container.tag)) {
    for (let node: HtmlElement | null = container; node; node = node.parent) {
      if (node.tag === 'foreignobject') break;
      if (node.tag === 'svg') { inSvg = true; break; }
    }
  }
  const out: ReactNode[] = [];
  let words = '';
  splitHoles(text).forEach((part, index) => {
    if (part.kind === 'text') {
      words += part.text;
      return;
    }
    const value = evaluateHole(part.hole, scopes);
    if (!isValidElement(value) && !Array.isArray(value)) {
      const unknown = streaming && value === undefined && part.hole.kind === 'path';
      const label = unknown ? part.hole.raw : holeText(value);
      if (label && (inSvg || unknown)) {
        if (words) out.push(words);
        words = '';
        out.push(createElement(inSvg ? 'tspan' : 'span', { key: `${key}:${index}`, ...(unknown && { 'data-dc-pending': '' }) }, label));
      } else words += label;
      return;
    }
    if (words) out.push(words);
    words = '';
    out.push(Array.isArray(value) ? listFragment({ key: `${key}:${index}` }, value as ReactNode[]) : createElement(Fragment, { key: `${key}:${index}` }, value as ReactNode));
  });
  if (words || !out.length) out.push(words);
  return out;
}

/**
 * An import's content as children: a list in it gives its items, each its own child, so the component gets an array
 * even when the list is all there is. `null` when the content has no list (it is passed as it is).
 */
function listedChildren(children: readonly ReactNode[]): ReactNode[] | null {
  if (!children.some(isListFragment)) return null;
  return children.flatMap((child, at) => {
    if (typeof child === 'string' && !/\S/.test(child)) return [];
    if (!isListFragment(child)) return [child];
    return itemsOf([(child.props as { children?: ReactNode }).children].flat() as ReactNode[], `${at}:`);
  });
}

/** Indentation and comments alone do not replace an import's children prop. */
function hasContent(nodes: readonly HtmlNode[]): boolean {
  return nodes.some((node) => node.type === 'element' || (node.type === 'text' && /\S/.test(node.value)));
}

/** Renders a list of sibling nodes. */
function renderNodes(
  model: TemplateModel,
  nodes: readonly HtmlNode[],
  parent: HtmlElement | null,
  scopes: readonly Scope[],
  host: RenderHost,
  helmet: ReactNode[],
): ReactNode[] {
  const out: ReactNode[] = [];
  nodes.forEach((node, index) => {
    if (node.type === 'comment') return;
    if (node.type === 'text') {
      if (parent && (parent.tag === 'style' || parent.tag === 'script')) {
        out.push(node.value);
        return;
      }
      if (!/\S/.test(node.value)) {
        const inPre = insidePre(parent);
        if (inPre && (node.value.includes(' ') || keepsLineBreak(parent!, nodes, index))) {
          out.push(node.value);
          return;
        }
        if (inPre) return;
        // Formatting whitespace: one space between inline siblings, nothing at the edges.
        const atEdge = index === 0 || index === nodes.length - 1;
        if (!atEdge && !(parent && NO_TEXT_PARENTS.has(parent.tag)) && node.value.length > 0) out.push(' ');
        return;
      }
      out.push(...renderText(node.value, scopes, index, parent, host.streaming));
      return;
    }
    out.push(renderElement(model, node, scopes, host, helmet, index));
  });
  return out;
}

const insidePre = (element: HtmlElement | null): boolean => {
  for (let at = element; at; at = at.parent) if (at.tag === 'pre') return true;
  return false;
};

const inlineElement = (node: HtmlNode | undefined): boolean => node?.type === 'element' && node.tag !== 'br' && INLINE_TAGS.has(node.tag);

/** Per parent in a `<pre>`: whether its line breaks between inline elements are content (code) rather than layout. */
const codeLikeParents = new WeakMap<HtmlElement, boolean>();

function codeLike(parent: HtmlElement): boolean {
  let known = codeLikeParents.get(parent);
  if (known === undefined) {
    // Lines that hold an element: in code most of them hold something besides that one element.
    const flat = parent.children.map((child) => (child.type === 'element' ? '\u0000' : child.type === 'text' ? child.value : '')).join('');
    const lines = flat.replace(/[^\S\n]/g, '').split('\n').filter((line) => line.includes('\u0000'));
    known = lines.filter((line) => line.length > 1).length * 2 >= lines.length;
    codeLikeParents.set(parent, known);
  }
  return known;
}

/**
 * A line break alone between two inline elements in a `<pre>` (`<b>a</b>⏎<i>b</i>`) is part of the text
 * when the block reads as code, unless the element before already ends its line.
 */
function keepsLineBreak(parent: HtmlElement, siblings: readonly HtmlNode[], index: number): boolean {
  const text = siblings[index];
  if (text?.type !== 'text' || !text.value.includes('\n')) return false;
  const before = siblings[index - 1];
  if (!inlineElement(before) || !inlineElement(siblings[index + 1])) return false;
  let last: HtmlNode = before!;
  while (last.type === 'element' && last.children.length) last = last.children[last.children.length - 1]!;
  if (last.type === 'element' && last.tag === 'br') return false;
  if (last.type === 'text' && last.value.slice(last.value.trimEnd().length).includes('\n')) return false;
  return codeLike(parent);
}

/** Renders one element (or structure tag). */
function renderElement(
  model: TemplateModel,
  element: HtmlElement,
  scopes: readonly Scope[],
  host: RenderHost,
  helmet: ReactNode[],
  key: number,
): ReactNode {
  const tid = model.tidOf.get(element) ?? -1;
  switch (element.tag) {
    case 'helmet': {
      helmet.push(...renderNodes(model, element.children, element, scopes, host, helmet).map((child, i) => withKey(child, `h${tid}-${i}`)));
      return null;
    }
    case 'script':
      // Scripts in the template never run; logic lives in the data-dc-script block.
      return null;
    case 'sc-for': {
      const list = evaluateList(element, scopes);
      const as = attributeValue(element, 'as') || 'item';
      let items: unknown[] | null = Array.isArray(list) ? list : null;
      if (!items && host.streaming) {
        const count = Number(attributeValue(element, 'hint-placeholder-count') ?? 0);
        items = Number.isFinite(count) && count > 0 ? Array.from({ length: Math.min(count, 50) }, () => undefined) : [];
      }
      return listFragment(
        { key },
        (items ?? []).map((item, $index) =>
          createElement(
            Fragment,
            { key: $index },
            ...renderNodes(model, element.children, element, [{ [as]: item, $index }, ...scopes], host, helmet),
          ),
        ),
      );
    }
    case 'sc-if': {
      const attr = element.attrs.find((a) => a.name.toLowerCase() === 'value');
      // A condition must be one typed value. Two adjacent holes must not become a truthy label.
      const conditional = (field: HtmlAttribute) => field.value?.includes('{{') && !wholeHole(field.value) ? undefined : attributeProp(field, scopes);
      let value = attr ? conditional(attr) : undefined;
      if (value === undefined && host.streaming) {
        const hint = element.attrs.find((a) => a.name.toLowerCase() === 'hint-placeholder-val');
        value = hint ? conditional(hint) : false;
      }
      if (!value) return null;
      return createElement(Fragment, { key }, ...renderNodes(model, element.children, element, scopes, host, helmet));
    }
    case 'dc-import': {
      const name = attributeValue(element, 'name') ?? '';
      const Component = host.importComponent(name);
      const boundary = { key, style: importBoxStyle(element, scopes), [BOUNDARY_ATTRIBUTE]: 'dc-import', ...(host.stamp ? { [TID_ATTRIBUTE]: String(tid) } : {}) };
      if (!Component) {
        const placeholder = createElement('div', {
          style: { ...hintSizeStyle(attributeValue(element, 'hint-size')), background: 'rgba(127,127,127,0.08)', borderRadius: 4 },
          'data-dc-placeholder': name,
        });
        return createElement('div', boundary, placeholder);
      }
      const props = importProps(element, scopes, ['name', 'style']);
      if (hasContent(element.children)) {
        // Resolve holes in the parent. The editor selects the import as a whole.
        props.children = renderNodes(model, element.children, element, scopes, { ...host, stamp: false }, helmet);
      }
      return createElement('div', boundary, inNamedContext(element, createElement(Component, props)));
    }
    case 'x-import': {
      const path = attributeValue(element, 'component-from-global-scope') ?? '';
      const Component = host.globalComponent(path);
      const boundary = { key, style: importBoxStyle(element, scopes), [BOUNDARY_ATTRIBUTE]: 'x-import', ...(host.stamp ? { [TID_ATTRIBUTE]: String(tid) } : {}) };
      const hint = attributeValue(element, 'hint-size');
      if (!Component) {
        const error = host.globalError?.(path) ?? null;
        return createElement('div', boundary, importPlaceholder(path, hint, error === null ? null : `${path}: ${error}`));
      }
      // Content between the tags is the component's children (`<x-import …>Save</x-import>`); children
      // marked `dc-slot="name"` become the `name` prop instead.
      const props = importProps(element, scopes, ['component-from-global-scope', 'style']);
      const checks: { message: string; tids: number[] }[] = [];
      let children: ReactNode[] = [];
      for (const [name, nodes] of splitSlots(element)) {
        if (!name) {
          if (hasContent(nodes)) children = renderNodes(model, nodes, element, scopes, host, helmet);
          continue;
        }
        const part = renderNodes(model, nodes, element, scopes, host, helmet);
        const shown = part.filter((node) => node != null && typeof node !== 'boolean' && !(typeof node === 'string' && !/\S/.test(node)));
        if (!shown.length) continue;
        props[name] = shown.length === 1 && isValidElement(shown[0]) ? shown[0] : createElement(Fragment, { key: name }, ...part);
        const tids = slotElements(nodes).map((slot) => model.tidOf.get(slot) ?? -1).filter((slotTid) => slotTid >= 0);
        const owner = host.owner ? `${host.owner}: ` : '';
        if (tids.length) checks.push({ message: `${owner}a part is missing. ${path} may have no spot called "${slotLabel(name)}" (dc-slot).`, tids });
      }
      const listed = listedChildren(children);
      const label = `${path}${element.children.length ? ' or its content' : ''}${host.owner ? ` in ${host.owner}` : ''}`;
      const facts = factsOf(element);
      const crashed = crashedNests.has(facts.owner);
      const seen = host.slotSeen;
      const slots = host.stamp && seen && checks.length ? { checks, seen } : null;
      const own = (): ReactNode => (listed ? createElement(Component, { ...props, children: listed }) : createElement(Component, props, ...children));
      // The component in its box: the box takes the ref a parent hands it (a stand-in's), and watches for named parts.
      const boxed = (drawn: ReactNode, ref?: unknown): ReactNode => {
        const watched = slots ? (box: HTMLElement | null) => box && reportSlots(box, slots.checks, slots.seen) : null;
        const handed = ref && watched ? (box: HTMLElement | null) => (watched(box), setRef(ref, box)) : (ref ?? watched);
        const guard = createElement(ImportGuard, {
          label,
          // A nest turned back into boxes starts every guard in it over.
          version: (host.version ?? 0) + (crashed ? 0.5 : 0),
          fallback: (error: string) => importPlaceholder(label, hint, `${label}: ${error}`),
          onError: host.importError,
          holder: element.children.length || attributeValue(element, 'ref') !== null ? host.holder : undefined,
          // Components drawn as themselves inside have no guard of their own: this one catches them.
          onCrash:
            host.directMounts && facts.holdsImports && !crashed
              ? () => {
                  if (crashedNests.has(facts.owner)) return;
                  crashedNests.add(facts.owner);
                  host.redraw?.();
                }
              : undefined,
          children: drawn,
        });
        const boxProps: Record<string, unknown> = handed ? { ...boundary, ref: handed } : boundary;
        return createElement('div', boxProps, inNamedContext(element, guard));
      };
      const box = host.directMounts && facts.nested && !crashed && !facts.needsNaming ? mountBox(boundary.style) : undefined;
      if (box !== undefined) {
        const tag: MountTag = { tid, box, stamp: host.stamp, ...(slots ? { slots } : {}) };
        if (facts.sole && (Component as { $$typeof?: symbol }).$$typeof !== FORWARD_REF) {
          const StandIn = standInFor(Component);
          const draw: StandInDraw = {
            direct: (given) => {
              const drawn = createElement(Component, given);
              return tagMount(drawn, tag) ? drawn : boxed(drawn);
            },
            boxed: (ref, given) => boxed(createElement(Component, given), ref),
          };
          const standIn = listed ? createElement(StandIn, { ...props, key, children: listed }) : createElement(StandIn, { ...props, key }, ...children);
          if (Object.isExtensible(standIn.props)) {
            (standIn.props as Record<PropertyKey, unknown>)[DRAW] = draw;
            return standIn;
          }
        } else {
          const drawn = listed ? createElement(Component, { ...props, key, children: listed }) : createElement(Component, { ...props, key }, ...children);
          if (tagMount(drawn, tag)) return drawn;
        }
      }
      return boxed(own());
    }
    default:
      break;
  }

  const states: Partial<Record<StateStyle, string>> = {};
  const props = elementProps(element, tid, scopes, host, states);
  props.key = key;
  const sheet = stateStyleSheet(states);
  if (sheet) {
    // The rules go to the document head (React hoists a style with an href), once per set of rules.
    props[STATE_STYLE_ATTRIBUTE] = sheet.key;
    delete props.key;
    const rules = createElement('style', { href: `dc-state-${sheet.key}`, precedence: 'dc-state' }, sheet.css);
    return createElement(Fragment, { key }, rules, renderPlain(element, props, model, scopes, host, helmet));
  }
  return renderPlain(element, props, model, scopes, host, helmet);
}

/** Renders an element that is not a template tag, with its props. */
function renderPlain(element: HtmlElement, props: Record<string, unknown>, model: TemplateModel, scopes: readonly Scope[], host: RenderHost, helmet: ReactNode[]): ReactNode {
  const type = SVG_CAMEL_TAGS.get(element.tag) ?? (element.rawTag.includes('-') ? element.rawTag : element.tag);
  if (element.tag === 'img' && imageNeedsName(props) && !namedByAncestor(element)) {
    const { key, ...imageProps } = props;
    return createElement(UnnamedImage, { key: key as string | number | undefined, imageProps });
  }
  if (VOID_ELEMENTS.has(element.tag)) return createElement(type, props);
  if (element.tag === 'textarea') {
    if (!('value' in props) && !('defaultValue' in props)) {
      const source = element.children.map((node) => node.type === 'text' ? node.value : '').join('');
      const initial = interpolate(source, scopes).replace(/\r\n?/g, '\n');
      if (source.includes('{{')) return createElement(SeededTextArea, { ...props, defaultValue: initial });
      props.defaultValue = initial;
    }
    return createElement(type, props);
  }
  if (element.tag === 'style') {
    // One string child so React does not split the stylesheet.
    const css = element.children.map((child) => (child.type === 'text' ? child.value : '')).join('');
    return createElement(type, props, css);
  }
  const children = renderNodes(model, element.children, element, scopes, host, helmet);
  // A form writes its style itself: one of its controls may be named `style` (see form-style.ts).
  if (element.tag === 'form') return createElement(StyledForm, props, ...children);
  return createElement(type, props, ...children);
}

/** A new template default refreshes an untouched field. A local edit survives later renders. */
function SeededTextArea({ ref, defaultValue, ...attrs }: { ref?: unknown; defaultValue: string }): ReactNode {
  const field = useRef<HTMLTextAreaElement | null>(null);
  const previous = useRef(defaultValue);
  const connect = useCallback((node: HTMLTextAreaElement | null) => {
    field.current = node;
    setRef(ref, node);
  }, [ref]);
  useLayoutEffect(() => {
    const box = field.current;
    if (box && box.value === previous.current && box.value !== defaultValue) box.value = defaultValue;
    previous.current = defaultValue;
  }, [defaultValue]);
  return createElement('textarea', { ...attrs, ref: connect, defaultValue });
}

/** Hands a ref an element, whichever kind of ref it is. */
function setRef(ref: unknown, value: HTMLElement | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref && typeof ref === 'object' && 'current' in ref) (ref as { current: unknown }).current = value;
}

/** Evaluates `<sc-for list>`. */
function evaluateList(element: HtmlElement, scopes: readonly Scope[]): unknown {
  const raw = attributeValue(element, 'list');
  if (raw === undefined) return undefined;
  const hole = wholeHole(raw);
  // A list must be one whole hole; anything else renders nothing (check reports it).
  return hole ? evaluateHole(hole, scopes) : undefined;
}

/** Gives a rendered child a key (helmet children are collected across the tree). */
function withKey(node: ReactNode, key: string): ReactNode {
  if (node && typeof node === 'object' && 'type' in node) {
    return createElement(Fragment, { key }, node);
  }
  return node;
}
