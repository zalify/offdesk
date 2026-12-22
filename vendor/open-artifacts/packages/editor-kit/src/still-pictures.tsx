/**
 * Pictures that stand still when the person asks for reduced motion: an SVG
 * picture is read, its animations stopped (`still-svg.ts`) and shown
 * as a data URL; a blank picture shows until then.
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { BLANK_SVG, stillSvgDataUrl, stillSvgFileUrl, stillSvgText, svgDataUrl } from './still-svg.ts';

const REDUCE = '(prefers-reduced-motion: reduce)';

/** Waits before reading the picture again after a failed read; after the last, the picture shows as it is. */
const RETRIES_MS = [300, 1000, 3000];

function reduceQuery(): MediaQueryList | null {
  return typeof matchMedia === 'function' ? matchMedia(REDUCE) : null;
}

/** Whether the person asks for reduced motion, kept current. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = reduceQuery();
      query?.addEventListener('change', changed);
      return () => query?.removeEventListener('change', changed);
    },
    () => reduceQuery()?.matches ?? false,
    () => false,
  );
}

interface StillOptions {
  /** Freeze loops at a visible sample, even if they are needed to reveal the picture. */
  poster?: boolean;
  /** Read the picture again after an edit at the same address. */
  revision?: string;
}

/** The address to show for the picture at `url`: under reduced motion, a still version of an SVG. */
export function useStillPicture(url: string | null, svg: boolean, { poster = false, revision }: StillOptions = {}): string | null {
  const reduce = useReducedMotion();
  const wanted = reduce && svg && url !== null ? url : null;
  const inline = useMemo(() => poster && wanted && /^data:/i.test(wanted) ? stillSvgDataUrl(wanted, { poster: true }) : null, [poster, wanted]);
  const key = useMemo(() => ({ wanted, poster, revision }), [wanted, poster, revision]);
  const [still, setStill] = useState<{ of: typeof key; url: string | null } | null>(null);
  useEffect(() => {
    if (wanted === null || inline !== null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (tries: number): void => {
      fetch(wanted, { signal: controller.signal, cache: poster ? 'no-cache' : 'default' })
        .then((response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
        .then((text) => {
          if (controller.signal.aborted) return;
          const hash = wanted.indexOf('#');
          const fragment = hash < 0 ? '' : wanted.slice(hash);
          if (poster) {
            setStill({ of: key, url: stillSvgFileUrl(text, fragment, { poster: true }) });
          } else {
            const stood = stillSvgText(text);
            setStill({ of: key, url: stood === text ? null : svgDataUrl(stood) + fragment });
          }
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          const wait = RETRIES_MS[tries];
          if (wait === undefined) setStill({ of: key, url: null });
          else timer = setTimeout(() => read(tries + 1), wait);
        });
    };
    read(0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [wanted, key, inline, poster]);
  if (inline !== null) return inline;
  if (wanted === null) return url;
  if (still?.of !== key) return BLANK_SVG;
  return still.url ?? url;
}
