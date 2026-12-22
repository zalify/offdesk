/**
 * How tall a window of the host stands over the top of the page. The editor runs as a page of its own, with nothing
 * over its top, so this is always 0; cards that would hang under such a window hang from the top of the page.
 */
export const getHeaderWindowHeight = (): number => 0;
