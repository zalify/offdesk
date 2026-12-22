import { STACK_NAMES, familyList, isStackName, type StackName } from '../fonts.ts';
import { styleOf } from '../layers/parts.ts';
import { intact } from './judge.ts';
import type { Values } from './look.ts';

/*
 * Which of the four stacks a line's own code names for its font: a film writes `font-family: var(--serif)`, and a
 * person who picks another typeface for the line sees the stack, not what the stack came to in this load.
 */

const TRIAL_FAMILY = 'Named Stack Trial';

/**
 * The stack whose variable `el`'s winning font-family uses, filled or not. Each stack's variable is set on `el` for a
 * moment to a family of our own, and the head of the computed list says which one was used. null: none (a family's
 * name, a list written out, an inherited font, a variable of the film's own); `el` gives that variable a value of its
 * own (a film naming a font for this element alone); or `el`'s style already declares one of the four.
 */
export function namedStack(el: Element): StackName | null {
  const style = styleOf(el);
  if (!style || Array.from(style).some((name) => STACK_NAMES.some((stack) => name === '--' + stack))) return null;
  // Read before the trial: a computed style is live.
  const above = el.parentElement ?? (el.parentNode instanceof ShadowRoot ? el.parentNode.host : null);
  const cs = getComputedStyle(el);
  const outer = above ? getComputedStyle(above) : null;
  const ownValue = new Set(STACK_NAMES.filter((stack) => cs.getPropertyValue('--' + stack) !== (outer?.getPropertyValue('--' + stack) ?? '')));
  const text = el.getAttribute('style');
  const restorable = text !== null && intact(el, text);
  try {
    for (const stack of STACK_NAMES) style.setProperty('--' + stack, `"${TRIAL_FAMILY} ${stack}"`, 'important');
    const head = familyList(cs.fontFamily)[0] ?? '';
    const stack = head.startsWith(TRIAL_FAMILY + ' ') ? head.slice(TRIAL_FAMILY.length + 1) : '';
    return isStackName(stack) && !ownValue.has(stack) ? stack : null;
  } finally {
    for (const stack of STACK_NAMES) style.removeProperty('--' + stack);
    // Read the attribute before taking it off: an engine may write el.style into it only once it is read.
    const left = el.getAttribute('style');
    if (text === null) el.removeAttribute('style');
    else if (left !== text && restorable) el.setAttribute('style', text);
  }
}

/** The look as a line that may have a typeface picked reads it: a stack its own code names in place of what that stack came to. */
export function withNamedStack(el: Element, values: Values): Values {
  const stack = namedStack(el);
  if (stack !== null) values.face = stack;
  return values;
}
