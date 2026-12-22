/**
 * A form's own inline style, whatever its controls are named.
 *
 * A control named `style` hides the form's `style` property: `form.style` is that control (or a list of the
 * controls with that name), not the form's declarations. React writes a style through `element.style`, so on such
 * a form every declaration went to the control and the form drew without its inline style, in the editor and in
 * every export. Forms are drawn by {@link StyledForm}, which writes the style the way React does, into the
 * declarations `HTMLElement.prototype` hands back: a control's name cannot hide those.
 */

import { createElement, useCallback, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';

const XHTML = 'http://www.w3.org/1999/xhtml';

/** The getter behind `element.style` for HTML elements, out of the reach of a form's controls. */
const STYLE_GETTER: ((this: Element) => CSSStyleDeclaration) | undefined =
  typeof HTMLElement === 'undefined' ? undefined : Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style')?.get;

/** An element's inline style declarations; on a form, even when one of its controls is named `style`. */
export function styleOf(element: Element): CSSStyleDeclaration {
  if (STYLE_GETTER && element.localName === 'form' && element.namespaceURI === XHTML) return STYLE_GETTER.call(element);
  return (element as HTMLElement).style;
}

/** The style a form was given, kept on its DOM element's props for code that reads what React was handed. */
export const FORM_STYLE: unique symbol = Symbol('dc-form-style');

/** A value of a React style object. */
type StyleValue = string | number | boolean | null | undefined;
/** A React style object: camel-case keys (custom properties as written) and their values. */
export type StyleObject = Readonly<Record<string, StyleValue>>;

/** The numbers React writes without a unit (`unitlessNumbers` in react-dom). */
const UNITLESS = new Set(
  (
    'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup ' +
    'boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow ' +
    'gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp ' +
    'lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity ' +
    'strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex ' +
    'MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder ' +
    'msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount ' +
    'WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow ' +
    'WebkitFlexPositive WebkitFlexShrink WebkitLineClamp'
  ).split(' '),
);

/** Writes one value of a style object as React does. */
function writeValue(style: CSSStyleDeclaration, name: string, value: StyleValue): void {
  const custom = name.startsWith('--');
  const fields = style as unknown as Record<string, string>;
  if (value === null || value === undefined || typeof value === 'boolean' || value === '') {
    if (custom) style.setProperty(name, '');
    else if (name === 'float') style.cssFloat = '';
    else fields[name] = '';
  } else if (custom) style.setProperty(name, String(value));
  else if (typeof value === 'number' && value !== 0 && !UNITLESS.has(name)) fields[name] = `${value}px`;
  else if (name === 'float') style.cssFloat = String(value);
  else fields[name] = String(value).trim();
}

/** Takes an element's inline style from the `previous` style object to the `next` one, as React does for any element. */
export function writeStyles(style: CSSStyleDeclaration, next: StyleObject | null, previous: StyleObject | null): void {
  if (previous) {
    for (const name of Object.keys(previous)) if (!next || !Object.hasOwn(next, name)) writeValue(style, name, '');
    if (next) for (const [name, value] of Object.entries(next)) if (previous[name] !== value) writeValue(style, name, value);
  } else if (next) {
    for (const [name, value] of Object.entries(next)) writeValue(style, name, value);
  }
}

const noChanges = (): (() => void) => () => {};

/** Hands a ref an element, whichever kind of ref it is. */
function setRef(ref: unknown, value: HTMLFormElement | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref && typeof ref === 'object' && 'current' in ref) (ref as { current: unknown }).current = value;
}

interface StyledFormProps {
  ref?: unknown;
  style?: StyleObject;
  children?: ReactNode;
  [attribute: string]: unknown;
}

/** A `<form>` whose inline style is written past whatever its controls are named. */
export function StyledForm({ ref, style, children, ...attrs }: StyledFormProps): ReactNode {
  // Drawn as text (no DOM), the style goes into the attribute as usual.
  const asText = useSyncExternalStore(noChanges, () => false, () => true);
  const node = useRef<HTMLFormElement | null>(null);
  const written = useRef<StyleObject | null>(null);
  const connect = useCallback((element: HTMLFormElement | null) => {
    node.current = element;
    setRef(ref, element);
  }, [ref]);
  useLayoutEffect(() => {
    const form = node.current;
    if (!form) return;
    const next = style ?? null;
    writeStyles(styleOf(form), next, written.current);
    written.current = next;
  });
  // The children go back as they came, one argument each, so a list of them needs no keys.
  const kids = Array.isArray(children) ? children : [children];
  if (asText) return createElement('form', { ...attrs, style, ref }, ...kids);
  return createElement('form', { ...attrs, [FORM_STYLE]: style, ref: connect }, ...kids);
}
