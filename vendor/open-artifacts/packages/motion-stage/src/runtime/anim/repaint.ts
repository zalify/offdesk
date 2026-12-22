/** A canvas backing-store change drops the native paint settings but not the player's shadow state. */
export interface CanvasAnimation {
  resize(): void;
  renderer: {
    contextData?: object;
    globalData?: { blendMode: number | string; _mdf?: boolean };
  };
}

export function repaint(animation: CanvasAnimation): void {
  const { contextData, globalData } = animation.renderer;
  if (contextData) {
    for (const property of Object.keys(contextData)) {
      if (/^applied(?:Line|Miter|Fill|Stroke)/.test(property)) Reflect.set(contextData, property, '');
    }
    Reflect.set(contextData, 'currentOpacity', 1);
  }
  if (globalData) globalData.blendMode = 'source-over';
  animation.resize();
}
