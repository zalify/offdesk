import { create } from 'zustand';

/** `unknown` until something first asks to draw; `linking` while the GPU programs link in the background. */
export type GpuState = 'unknown' | 'linking' | 'ready' | 'none';

/** What the agent's change did to a box: before it lands, the picture held over it; once landed, both pictures. */
export interface Landing {
  /** `stage`, or a scene's id for its card. */
  key: string;
  /** When it landed (seconds on the page clock), or `null` while the new picture is still loading. */
  at: number | null;
  /** The picture before the change, then the one after it; none for a box that only lights up. */
  pictures: readonly ImageBitmap[];
}

export const STAGE_KEY = 'stage';

export interface PresenceState {
  gpu: GpuState;
  /** Scenes the agent changed in this turn, the latest last. */
  aimed: readonly string[];
  landings: readonly Landing[];
}

export const usePresence = create<PresenceState>()(() => ({ gpu: 'unknown', aimed: [], landings: [] }));

/** Seconds on the page clock, the effects' time. */
export const nowSeconds = (): number => performance.now() / 1000;

/** Puts `landing` in place of any other of its box; the pictures of the one it replaces are let go. */
export function setLanding(landing: Landing): void {
  usePresence.setState((state) => {
    for (const old of state.landings) if (old.key === landing.key) closePictures(old.pictures.filter((picture) => !landing.pictures.includes(picture)));
    return { landings: [...state.landings.filter((old) => old.key !== landing.key), landing] };
  });
}

export function dropLanding(key: string): void {
  usePresence.setState((state) => {
    for (const old of state.landings) if (old.key === key) closePictures(old.pictures);
    return { landings: state.landings.filter((old) => old.key !== key) };
  });
}

function closePictures(pictures: readonly ImageBitmap[]): void {
  for (const picture of pictures) picture.close();
}
