/**
 * A scene that comes on over the one before it with a drawing of its own (a poster sheet slapped over the last):
 * it asks for the scene that plays before it and leaves its drawing, which the stage draws on the effects canvas
 * over the last `lead` seconds of that scene and the first `end` seconds of this one.
 */
export interface Arrival {
  /** The scene it comes on over. */
  from: string;
  lead: number;
  end: number;
  /** `u`: seconds from the cut, below 0 before it. */
  draw(u: number): void;
}

export interface SceneSeam {
  /** The scene played just before this one, and this one's own second where it starts; null: none, or an entrance brings it on. */
  before(): { id: string; from: number } | null;
  /** False: this scene already arrives by a drawing. */
  arrive(arrival: Arrival): boolean;
}

const seams = new WeakMap<object, SceneSeam>();

/** The seam of the scene whose kit this is; null outside a film made of scenes. */
export const seamOf = (kit: object): SceneSeam | null => seams.get(kit) ?? null;

export function giveSeam(kit: object, seam: SceneSeam): void {
  seams.set(kit, seam);
}
