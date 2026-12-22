/** A spot on the picture, in pixels from its room's corner. */
export type PictureSpot = { x: number; y: number };

/** What clicks on the picture do to the film. */
export type PictureClickActions = {
  playing(): boolean;
  now(): number;
  pause(): void;
  play(): void;
  seek(time: number): void;
  /** Starts a comment at `spot`, on the frame at `time`. */
  comment(spot: PictureSpot, time: number): void;
};

export type PictureClicks = {
  down(spot: PictureSpot, touch: boolean): void;
  /** `count` is the click's detail: 2 for the second click of a double click. */
  click(count: number, spot: PictureSpot): void;
  /** A key, or a press elsewhere: the next click starts afresh. */
  cancel(): void;
};

/** How far a press may travel and still be a click, in pixels. */
const CLICK_SLOP = { mouse: 5, touch: 16 } as const;

/**
 * A click plays or pauses at once. The second click of a double click goes back to the frame the first one left and
 * starts a comment there, where the first click was. A tap plays or pauses.
 */
export function createPictureClicks(act: PictureClickActions): PictureClicks {
  let press: { spot: PictureSpot; touch: boolean } | null = null;
  let firstClick: { spot: PictureSpot; time: number } | null = null;
  let lastWithoutPress = false;
  const forget = (): void => {
    press = null;
    firstClick = null;
    lastWithoutPress = false;
  };
  const toggle = (): void => (act.playing() ? act.pause() : act.play());
  return {
    down(spot, touch) {
      press = { spot, touch };
    },
    cancel: forget,
    click(count, spot) {
      const pressed = press;
      const before = firstClick;
      const strayBefore = lastWithoutPress;
      forget();
      lastWithoutPress = pressed === null;
      if (pressed === null) return;
      const slop = pressed.touch ? CLICK_SLOP.touch : CLICK_SLOP.mouse;
      if (Math.hypot(spot.x - pressed.spot.x, spot.y - pressed.spot.y) > slop) return;
      if (pressed.touch) return toggle();
      if (count > 1 && before !== null) {
        if (act.playing()) act.pause();
        if (act.now() !== before.time) act.seek(before.time);
        act.comment(before.spot, before.time);
        return;
      }
      // A double click whose first press began off the picture.
      if (count === 2 && strayBefore) return;
      const wasPlaying = act.playing();
      if (wasPlaying) act.pause();
      firstClick = { spot, time: act.now() };
      if (!wasPlaying) act.play();
    },
  };
}
