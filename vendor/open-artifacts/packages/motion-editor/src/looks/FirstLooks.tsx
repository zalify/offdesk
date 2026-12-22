/** The looks sketched before the film, over the stage: each with its frames and a button that makes the film from it. */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { Button, IconButton } from '@openartifactsai/ui';
import { lookFrameCount, type FirstLook, type FirstLooks as Looks } from '@openartifactsai/motion-core';
import { storedFilmDocuments } from '../host/live-film.ts';
import { OPEN_OVERLAY } from '../keyboard/install.ts';
import { filmAssets, lookFrameStill, LOOK_STILL_WAIT_MS } from './stills.ts';
import { closeLooks, pickLook, useLooks, useLooksVisible } from './store.ts';
import * as words from './words.ts';

/** How long after the looks show the heading takes the focus, when nothing else has it. */
const FOCUS_AFTER_MS = 50;
/** Frames not drawn are tried again this many times, each waiting twice as long as the last. */
const RETRIES = 3;

export function FirstLooks(): ReactElement | null {
  const visible = useLooksVisible();
  const looks = useLooks((state) => state.looks);
  return visible && looks !== null ? <LooksPanel looks={looks} /> : null;
}

const focusIdle = (): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || active === document.documentElement;
};

function LooksPanel({ looks }: { looks: Looks }): ReactElement {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const picked = useLooks((state) => state.picked);
  const made = useLooks((state) => state.shown?.made ?? false);
  const assets = filmAssets(storedFilmDocuments());

  useEffect(() => {
    if (!made) announce(words.PICK_A_LOOK);
    const timer = setTimeout(() => {
      if (focusIdle()) heading.current?.focus();
    }, FOCUS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || document.querySelector(OPEN_OVERLAY) !== null) return;
    event.stopPropagation();
    closeLooks();
  };

  return (
    <section
      data-first-looks=""
      aria-labelledby={id}
      onKeyDown={onKeyDown}
      className="@container absolute inset-0 z-[7] overflow-y-auto bg-chrome px-[clamp(16px,3%,40px)] py-5 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={heading} id={id} tabIndex={-1} className="text-base font-medium text-chrome-fg outline-none">
          {words.PICK_A_LOOK}
        </h2>
        <IconButton label={words.CLOSE_LOOKS} icon={<X className="size-4" aria-hidden="true" />} onClick={closeLooks} />
      </div>
      <ol>
        {looks.looks.map((look) => (
          <li key={look.n} data-first-look={look.n} className="grid gap-2.5 border-line py-4 [&+&]:border-t">
            <div className="flex min-h-7 items-center gap-3">
              <div lang={looks.lang} className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
                <h3 id={`${id}-${look.n}`} className="text-[13px] font-medium text-chrome-fg">
                  <span className="tabular-nums text-chrome-muted">{look.n}</span> <bdi>{look.name}</bdi>
                </h3>
                <p dir="auto" className="text-xs text-chrome-muted">
                  {look.say}
                </p>
              </div>
              {look.code === undefined ? null : (
                <Button
                  variant="secondary"
                  aria-describedby={`${id}-${look.n}`}
                  aria-busy={picked === look.n || undefined}
                  disabled={picked !== null}
                  icon={picked === look.n ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : undefined}
                  onClick={() => void pickLook(look.n)}
                >
                  {words.MAKE_THIS_ONE}
                </Button>
              )}
            </div>
            <LookFrames look={look} looks={looks} assets={assets} />
          </li>
        ))}
      </ol>
    </section>
  );
}

type Assets = ReturnType<typeof filmAssets>;

function LookFrames({ look, looks, assets }: { look: FirstLook; looks: Looks; assets: Assets }): ReactElement {
  const count = lookFrameCount(look);
  const [drawn, setDrawn] = useState<Record<number, string | null>>({});
  const [tries, setTries] = useState(0);
  const assetKey = JSON.stringify(assets);

  useEffect(() => {
    setDrawn({});
    setTries(0);
  }, [look.code, look.fonts, looks.width, looks.height, assetKey]);

  useEffect(() => {
    if (look.code === undefined) return;
    let live = true;
    void (async () => {
      for (let frame = 0; frame < count && live; frame++) {
        const url = await lookFrameStill(look, looks, frame, assets, LOOK_STILL_WAIT_MS * 2 ** tries);
        if (live) setDrawn((was) => ({ ...was, [frame]: url }));
      }
    })();
    return () => {
      live = false;
    };
  }, [look.code, look.fonts, looks.width, looks.height, assetKey, count, tries]);

  const failed = Object.values(drawn).includes(null);
  useEffect(() => {
    if (!failed || tries >= RETRIES) return;
    const timer = setTimeout(() => setTries((n) => n + 1), LOOK_STILL_WAIT_MS * 2 ** tries);
    return () => clearTimeout(timer);
  }, [failed, tries]);

  const frames: Array<FirstLook['stills'][number] | null> = [null, ...look.stills];
  return (
    <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-5">
      {frames.map((still, frame) => {
        const url = look.code === undefined ? undefined : drawn[frame];
        return (
          <figure key={frame} className={frame === 0 ? 'col-span-full @2xl:col-span-1' : undefined}>
            <div
              className="grid place-items-center overflow-hidden rounded-lg text-center text-[11px] text-chrome-muted outline outline-1 -outline-offset-1 outline-line"
              style={{ aspectRatio: String(looks.width / looks.height) }}
            >
              {look.code === undefined ? (
                words.NOT_SKETCHED
              ) : url === null ? (
                words.NOT_DRAWN
              ) : url === undefined ? null : (
                <img src={url} alt={frame === 0 ? look.say : ''} className="w-full" />
              )}
            </div>
            {still === null ? null : (
              <figcaption lang={looks.lang} dir="auto" className="mt-1.5 text-[11px] text-chrome-muted">
                {still.note === '' ? null : <b className="font-medium text-chrome-fg">{still.note}</b>} {still.what}
              </figcaption>
            )}
          </figure>
        );
      })}
    </div>
  );
}
