import type { KeysOffCellsGuard, KeysOffCellsPage } from '../app/keys-off-cells.ts';

/**
 * Notes that the chat box is awaited until a key, a press or leaving the window says otherwise. The guard it returns
 * starts a wait; for a move the wait also ends by itself after a while.
 */
export function keepKeysOffCellsOnFrame(
  pageWindow: Window,
  page: KeysOffCellsPage,
  setTimer: (run: () => void, delayMs: number) => void = (run, delayMs) => setTimeout(run, delayMs),
): KeysOffCellsGuard {
  let isBoxAwaited = false;
  let generation = 0;
  let leftByBlur = false;
  let setBoxAwaited = (isAwaited: boolean, byBlur: boolean = false) => {
    if (isAwaited === isBoxAwaited) return;
    isBoxAwaited = isAwaited;
    page.boxIsAwaited(isAwaited, byBlur);
  };
  let stopAwaiting = () => setBoxAwaited(false);
  pageWindow.addEventListener(
    'keydown',
    ({ key, target }) => {
      if (KEYS_LEAVING_BOX.test(key) || (key === 'Enter' && !page.isOfCells(target))) stopAwaiting();
    },
    true,
  );
  for (let eventType of ['pointerdown', 'mousedown', 'click'])
    pageWindow.addEventListener(
      eventType,
      () => {
        leftByBlur = false;
        stopAwaiting();
      },
      true,
    );
  pageWindow.addEventListener(
    'blur',
    (event) => {
      if (event.target !== pageWindow) return;
      leftByBlur = true;
      setBoxAwaited(false, true);
    },
    true,
  );
  pageWindow.addEventListener(
    'focus',
    (event) => {
      if (event.target === pageWindow) leftByBlur = false;
    },
    true,
  );
  return (isForAMove: boolean = false) => {
    stopAwaiting();
    if (leftByBlur && !page.hasKeyboard()) return () => false;
    setBoxAwaited(true);
    generation += 1;
    let generationNow = generation;
    let releaseIfCurrent = (): boolean => {
      let wasAwaited = generationNow === generation && isBoxAwaited;
      if (wasAwaited) stopAwaiting();
      return wasAwaited;
    };
    if (isForAMove) setTimer(releaseIfCurrent, 2500);
    return releaseIfCurrent;
  };
}
export const KEYS_LEAVING_BOX = /^(?:Escape|Tab|F6|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|Home|End)$/;
