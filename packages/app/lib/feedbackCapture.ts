// OFF-176: "截取当前页面" for a problem report. Draws the page as it is into
// a PNG (modern-screenshot, in the page, no permission prompt). Runs behind the
// open report dialog, which is left out of the picture. Terminals drawn with
// WebGL may come out blank; people can add a system screenshot from their photos.
//
// OFF-222: the library copies every computed style of every node, over 1 ms
// each, without a break. A long conversation took 4+ s. So what is scrolled out
// of view is skipped, and the work pauses often enough to keep typing smooth.

/** Slow phones need this long; nothing waits on it but the screenshot. */
const CAPTURE_TIMEOUT_MS = 8000;
/** An image that won't load is left out after this. */
const ASSET_TIMEOUT_MS = 3000;
/** Wide screens are scaled down so a capture stays well under the upload limit. */
const MAX_CAPTURE_WIDTH = 1600;

/** Work this long at most before letting the page handle input and draw. */
const SLICE_MS = 12;

/** On something inside a layer of its own (a dialog): that whole layer is left out. */
export const FEEDBACK_EXCLUDE_LAYER = { "data-feedback-exclude-layer": "true" } as const;

function isExcludedLayer(node: Node): boolean {
  return (
    node instanceof HTMLElement &&
    node.parentNode === document.body &&
    node.querySelector('[data-feedback-exclude-layer="true"]') !== null
  );
}

type Box = Pick<DOMRect, "top" | "right" | "bottom" | "left" | "width" | "height">;

/** Has a size and none of it is in the view. (No size: its children may still show.) */
export function isOutOfView(box: Box, width: number, height: number): boolean {
  if (box.width <= 0 || box.height <= 0) return false;
  return box.bottom <= 0 || box.right <= 0 || box.top >= height || box.left >= width;
}

/**
 * Skips what is inside an out-of-view element, but keeps the element: its copy
 * has a fixed size, so everything in view stays where it was.
 */
function createViewFilter(width: number, height: number): (node: Node) => boolean {
  const seen = new WeakMap<Element, boolean>();
  const outOfView = (el: Element) => {
    let out = seen.get(el);
    if (out === undefined) {
      // An inline element has no fixed size to keep its place with
      out =
        isOutOfView(el.getBoundingClientRect(), width, height) &&
        !getComputedStyle(el).display.startsWith("inline");
      seen.set(el, out);
    }
    return out;
  };
  return (node) => {
    const parent = node.parentElement;
    if (!parent || parent === document.body || !outOfView(parent)) return true;
    // Placed outside its parent, e.g. position: fixed
    return node instanceof Element && !isOutOfView(node.getBoundingClientRect(), width, height);
  };
}

/**
 * Awaited after each node: gives the page a turn once a slice is used up.
 * Throws when `signal` is aborted, which ends the capture.
 */
function createPacer(getSandbox: () => HTMLIFrameElement | undefined, signal: AbortSignal) {
  let sliceStart = performance.now();
  return (): Promise<void> | void => {
    signal.throwIfAborted();
    if (performance.now() - sliceStart < SLICE_MS) return;
    return (async () => {
      do {
        await new Promise((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        // The library reads default styles in an iframe; its document is
        // replaced once it loads, and has no body for a moment
      } while (getSandbox() && !getSandbox()?.contentDocument?.body);
      sliceStart = performance.now();
    })();
  };
}

/** The page as a PNG; null when it can't be drawn in time or `signal` is aborted. */
export async function captureCurrentPage(signal?: AbortSignal): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  const width = root.clientWidth || window.innerWidth;
  const height = root.clientHeight || window.innerHeight;
  const dpr = window.devicePixelRatio || 1;
  const scale = Math.min(dpr, MAX_CAPTURE_WIDTH / Math.max(1, width));
  if (signal?.aborted) return null;
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const stopped = new Promise<null>((resolve) =>
    stop.signal.addEventListener("abort", () => resolve(null), { once: true }),
  );
  // Counts loading the library too: sending waits for the capture to end
  const timer = window.setTimeout(onAbort, CAPTURE_TIMEOUT_MS);

  const draw = async (): Promise<Blob> => {
    const { createContext, destroyContext, domToBlob } = await import("modern-screenshot");
    stop.signal.throwIfAborted();
    const inView = createViewFilter(width, height);
    const context = await createContext(document.body, {
      width,
      height,
      scale,
      type: "image/png",
      backgroundColor: getComputedStyle(document.body).backgroundColor || undefined,
      // Never draw what someone is typing in a password field
      filter: (node) =>
        // Its text would show in the copy and push the page down
        node.nodeName !== "NOSCRIPT" &&
        !(node instanceof HTMLInputElement && node.type === "password") &&
        !(node instanceof HTMLElement && node.dataset.feedbackExclude === "true") &&
        !isExcludedLayer(node) &&
        inView(node),
      // The copy of <body> gets the browser's default 8px margin otherwise
      style: { margin: "0" },
      // Scrolled areas as they are on screen, not from their top
      features: { restoreScrollPosition: true },
      timeout: ASSET_TIMEOUT_MS,
    });
    context.onCloneEachNode = createPacer(() => context.sandbox, stop.signal);
    try {
      return await domToBlob(context);
    } finally {
      destroyContext(context);
    }
  };

  try {
    const blob = await Promise.race([draw(), stopped]);
    return blob && blob.size > 0 ? blob : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const MAX_PICKED_EDGE = 2400;
const SHRINK_ABOVE_BYTES = 4 * 1024 * 1024;

/**
 * A picked photo fit for upload: PNG, JPEG or WebP under the limit. Big or
 * other-format images (HEIC from the photo library, GIF) are redrawn as JPEG
 * with the long edge at most 2400 px. Null when it can't be read as an image.
 */
export async function prepareScreenshot(file: Blob): Promise<Blob | null> {
  const okType = file.type === "image/png" || file.type === "image/jpeg" || file.type === "image/webp";
  if (okType && file.size <= SHRINK_ABOVE_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const ratio = Math.min(1, MAX_PICKED_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  } catch {
    return okType ? file : null;
  }
}
