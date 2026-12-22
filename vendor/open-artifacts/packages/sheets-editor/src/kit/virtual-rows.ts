import * as React from 'react';

/** `useLayoutEffect` in a page, `useEffect` where there is no window to lay out. */
export const useIsomorphicLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

/** A row of a long list that is drawn, where it starts and how tall it is. */
export interface VirtualItem {
  index: number;
  key: number;
  start: number;
  size: number;
  end: number;
}

/** The rows of a long list in view, by index. */
export interface VirtualRange {
  startIndex: number;
  endIndex: number;
}

export interface ScrollToOptions {
  behavior?: ScrollBehavior;
  /** Pixels added to the offset scrolled to. */
  adjustments?: number;
}

/** Whether to keep the rows in view in place when a row above them changes height. */
export type AdjustOnSizeChange = (item: VirtualItem, delta: number, rows: Virtualizer) => boolean;

export interface VirtualizerOptions {
  count: number;
  getScrollElement: () => HTMLElement | null;
  /** The height of a row not yet measured. */
  estimateSize: (index: number) => number;
  /** Rows drawn beyond each end of the view, so a scroll does not show a gap. */
  overscan?: number;
  scrollToFn?: (offset: number, options: ScrollToOptions, rows: Virtualizer) => void;
}

/** Works out which rows of a long list to draw from the scroll of the element holding them. */
export interface Virtualizer {
  scrollElement: HTMLElement | null;
  scrollOffset: number | null;
  range: VirtualRange | null;
  shouldAdjustScrollPositionOnItemSizeChange: AdjustOnSizeChange | boolean | undefined;
  measure: () => void;
  getOffsetForIndex: (index: number) => [number, 'start'] | undefined;
  getVirtualItems: () => VirtualItem[];
  getTotalSize: () => number;
  /** Measures a drawn row; the row carries its index in `data-index`. */
  measureElement: (element: Element | null) => void;
  scrollToIndex: (index: number, options?: ScrollToOptions) => void;
  scrollToOffset: (offset: number, options?: ScrollToOptions) => void;
}

/** Scrolls the element holding the rows. */
export const elementScroll = (offset: number, { adjustments = 0, behavior }: ScrollToOptions, rows: Virtualizer): void => {
  rows.scrollElement?.scrollTo({ top: offset + adjustments, ...(behavior !== undefined && { behavior }) });
};

class RowsInView implements Virtualizer {
  options: VirtualizerOptions;
  scrollElement: HTMLElement | null = null;
  scrollOffset: number | null = null;
  shouldAdjustScrollPositionOnItemSizeChange: AdjustOnSizeChange | boolean | undefined = undefined;
  private viewHeight = 0;
  private measured = new Map<number, number>();
  private onChange: () => void;

  constructor(options: VirtualizerOptions, onChange: () => void) {
    this.options = options;
    this.onChange = onChange;
  }

  /** Follows the scroll and size of the element holding the rows; returns what stops it. */
  follow(): () => void {
    let element = this.options.getScrollElement();
    this.scrollElement = element;
    if (element === null) return () => {};
    let read = () => {
      this.scrollOffset = element.scrollTop;
      this.viewHeight = element.clientHeight;
      this.onChange();
    };
    read();
    element.addEventListener('scroll', read, { passive: true });
    let resizeObserver = new ResizeObserver(read);
    resizeObserver.observe(element);
    return () => {
      element.removeEventListener('scroll', read);
      resizeObserver.disconnect();
    };
  }

  private sizeOf(index: number): number {
    return this.measured.get(index) ?? this.options.estimateSize(index);
  }

  private startOf(index: number): number {
    let start = 0;
    for (let before = 0; before < index; before++) start += this.sizeOf(before);
    return start;
  }

  get range(): VirtualRange | null {
    let { count } = this.options;
    if (count === 0 || this.scrollOffset === null) return null;
    let top = this.scrollOffset;
    let bottom = top + this.viewHeight;
    let start = 0;
    let startIndex = 0;
    while (startIndex < count - 1 && start + this.sizeOf(startIndex) <= top) start += this.sizeOf(startIndex++);
    let endIndex = startIndex;
    let end = start + this.sizeOf(endIndex);
    while (endIndex < count - 1 && end < bottom) end += this.sizeOf(++endIndex);
    return { startIndex, endIndex };
  }

  measure = (): void => {
    this.measured.clear();
    this.onChange();
  };

  getOffsetForIndex = (index: number): [number, 'start'] | undefined =>
    index < 0 || index >= this.options.count ? undefined : [this.startOf(index), 'start'];

  getVirtualItems = (): VirtualItem[] => {
    let range = this.range;
    if (range === null) return [];
    let overscan = this.options.overscan ?? 1;
    let first = Math.max(0, range.startIndex - overscan);
    let last = Math.min(this.options.count - 1, range.endIndex + overscan);
    let items: VirtualItem[] = [];
    let start = this.startOf(first);
    for (let index = first; index <= last; index++) {
      let size = this.sizeOf(index);
      items.push({ index, key: index, start, size, end: start + size });
      start += size;
    }
    return items;
  };

  getTotalSize = (): number => this.startOf(this.options.count);

  measureElement = (element: Element | null): void => {
    if (element === null) return;
    let index = Number(element.getAttribute('data-index'));
    if (!Number.isInteger(index) || index < 0 || index >= this.options.count) return;
    let size = element.getBoundingClientRect().height;
    let delta = size - this.sizeOf(index);
    if (delta === 0) return;
    let start = this.startOf(index);
    this.measured.set(index, size);
    let adjust = this.shouldAdjustScrollPositionOnItemSizeChange;
    let item: VirtualItem = { index, key: index, start, size, end: start + size };
    let keepsInPlace = typeof adjust === 'function' ? adjust(item, delta, this) : (adjust ?? start < (this.scrollOffset ?? 0));
    if (keepsInPlace && this.scrollElement !== null) this.scrollElement.scrollTop += delta;
    this.onChange();
  };

  scrollToOffset = (offset: number, options: ScrollToOptions = {}): void => {
    (this.options.scrollToFn ?? elementScroll)(offset, options, this);
  };

  scrollToIndex = (index: number, options: ScrollToOptions = {}): void => {
    let offset = this.getOffsetForIndex(Math.max(0, Math.min(index, this.options.count - 1)));
    if (offset !== undefined) this.scrollToOffset(offset[0], options);
  };
}

/** The rows of a long list to draw, following the scroll of the element holding them. */
export function useVirtualizer(options: VirtualizerOptions): Virtualizer {
  let [, redraw] = React.useReducer((times: number) => times + 1, 0);
  let [rows] = React.useState(() => new RowsInView(options, redraw));
  rows.options = options;
  let { getScrollElement } = options;
  useIsomorphicLayoutEffect(() => rows.follow(), [rows, getScrollElement]);
  return rows;
}
