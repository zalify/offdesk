export const isGridOrGridPopupTrigger = (element: Element): boolean =>
  element.getAttribute('role') === 'grid' || element.getAttribute('data-is-waiting') !== null;

export let STANDS_IN_FOR_INPUT_ATTRIBUTE = 'data-stands-in-for-input';
