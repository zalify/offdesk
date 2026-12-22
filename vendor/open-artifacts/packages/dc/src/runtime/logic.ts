/**
 * The `DCLogic` base class and loading of an artboard's logic script.
 *
 * Authors write `class Component extends DCLogic { renderVals() { … } }` as
 * plain classic JavaScript. They get a React class component minus
 * `render()`: `this.props`, `state` / `setState` / `forceUpdate`, the
 * lifecycle methods. The runtime supplies `render()`, which calls
 * `renderVals()` and renders the template with the result.
 */

import { Component as ReactComponent, createRef, type ReactNode } from 'react';
import type { MountHolder } from '../import-guard.ts';

export type { MountHolder };

/** Renders the template with the values a logic instance returned; `logic` is the instance drawing. */
export type TemplateRenderer = (values: Record<string, unknown>, logic: MountHolder) => ReactNode;

/** How a logic base starts its components. */
export interface LogicBaseOptions {
  /** The logic replaces an earlier one: a component waits for failing imports before it mounts. */
  remade?: boolean;
  /** Called after each draw of a component is in the page (mounted or updated, held or not). */
  onDraw?(): void;
}

type Lifecycle = ((...args: unknown[]) => void) | undefined;

/** Instance shape of a logic class. */
export interface DCLogicInstance extends ReactComponent<Record<string, unknown>, Record<string, unknown>> {
  renderVals(): Record<string, unknown>;
}

/** Constructor of a logic class. */
export type DCLogicClass = new (props: Record<string, unknown>) => DCLogicInstance;

/**
 * Creates the `DCLogic` base for one artboard. The renderer is read on every
 * render, so a template change shows without remounting (state survives).
 */
export function createLogicBase(getRenderer: () => TemplateRenderer, { remade = false, onDraw }: LogicBaseOptions = {}): DCLogicClass {
  class DCLogic extends ReactComponent<Record<string, unknown>, Record<string, unknown>> implements MountHolder {
    override state: Record<string, unknown> = {};
    /** Imports in the content that are failing now. */
    readonly #failing = new Set<object>();
    /** Whether mounting waits for them; only until the first mount. */
    #waits = remade;
    /** The mount was held: it runs once they draw. */
    #owed = false;

    constructor(props: Record<string, unknown>) {
      super(props);
      // The author's lifecycle methods are on the subclass; these stand in front of them.
      const self = this as unknown as Record<'componentDidMount' | 'componentDidUpdate' | 'componentWillUnmount', Lifecycle>;
      const didMount = self.componentDidMount;
      const didUpdate = self.componentDidUpdate;
      const willUnmount = self.componentWillUnmount;
      const mount = (): void => {
        if (this.#waits && this.#failing.size) {
          this.#owed = true;
          return;
        }
        this.#waits = false;
        this.#owed = false;
        didMount?.call(this);
      };
      // The page is marked first: the author's code may measure what the components drew.
      self.componentDidMount = (): void => {
        onDraw?.();
        mount();
      };
      self.componentDidUpdate = (...args: unknown[]): void => {
        onDraw?.();
        if (this.#owed) mount();
        else didUpdate?.apply(this, args);
      };
      self.componentWillUnmount = (): void => {
        if (!this.#owed) willUnmount?.call(this);
      };
    }

    importFailing(guard: object, failing: boolean): void {
      if (failing) {
        this.#failing.add(guard);
        return;
      }
      if (!this.#failing.delete(guard) || !this.#owed) return;
      queueMicrotask(() => {
        if (this.#owed && !this.#failing.size) this.forceUpdate();
      });
    }

    /** Returns the template's inputs. Override in the artboard's class. */
    renderVals(): Record<string, unknown> {
      return {};
    }
    /** Convenience for refs returned from `renderVals()`. */
    createRef = createRef;
    override render(): ReactNode {
      const values = this.renderVals();
      const inputs = values && typeof values === 'object' ? values : {};
      const { children } = this.props;
      return getRenderer()(children === undefined ? inputs : { children, ...inputs }, this);
    }
  }
  return DCLogic as unknown as DCLogicClass;
}

/**
 * Evaluates a logic script and returns its `Component` class.
 *
 * The script is classic JavaScript with no imports; it sees `DCLogic` and
 * `React` as globals. Throws with a readable message when the script fails
 * or does not define `class Component extends DCLogic`.
 */
export function evaluateLogic(body: string, base: DCLogicClass, react: unknown, label: string): DCLogicClass {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const factory = new Function(
    'DCLogic',
    'React',
    `"use strict";\n${body}\n;return typeof Component === "function" ? Component : null;\n//# sourceURL=${label.replace(/[^\w./-]/g, '_')}`,
  ) as (base: DCLogicClass, react: unknown) => DCLogicClass | null;
  const Component = factory(base, react);
  if (!Component) throw new Error('The logic script must define `class Component extends DCLogic`.');
  if (!(Component.prototype instanceof base)) throw new Error('`Component` must extend DCLogic.');
  return Component;
}
