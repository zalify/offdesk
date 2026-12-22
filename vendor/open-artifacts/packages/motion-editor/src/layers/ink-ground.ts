import { hexToOklch } from '@openartifactsai/motion-core';

/**
 * What the text colour box shows its "A" over: a gray behind an ink too pale to read on a light toolbar (`pale`), or
 * too deep to read on a dark one (`deep`); else the toolbar itself.
 */
export function inkGround(ink: string): 'pale' | 'deep' | 'plain' {
  const lightness = hexToOklch(ink).L;
  if (lightness > 0.91) return 'pale';
  if (lightness < 0.42) return 'deep';
  return 'plain';
}
