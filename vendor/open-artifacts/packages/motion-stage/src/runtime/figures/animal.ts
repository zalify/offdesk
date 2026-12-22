import { CreatureDrawing } from './creature.ts';
import { swimmer } from './water.ts';
import { saurian } from './saurian.ts';
import { small } from './small.ts';
import { bird } from './bird.ts';
import { quadruped } from './ground.ts';
import { species } from './kinds.ts';
import type { Light, PerformanceArt } from './paint.ts';
import { notices, num } from './space.ts';
import { action } from './timing.ts';

export function animal(spec: unknown, options?: unknown) {
  const kind = species(spec, options);
  return {
    height: kind.height,
    colors: Object.keys(kind.palette),
    act(keys: unknown): PerformanceArt {
      const track = action(keys, kind.height, true);
      const warnings = notices();
      const at = (t: number, light?: Light) => {
        const g = new CreatureDrawing(kind, track.at(num(t)), warnings.add, light);
        if (kind.habitat === 'bird') bird(g);
        else if (kind.habitat === 'water') swimmer(g);
        else if (kind.family === 'saurian' && !/griffin|pterosaur|wyvern/.test(kind.name)) saurian(g);
        else if (kind.habitat === 'small') small(g);
        else quadruped(g);
        return g.finish();
      };
      return {
        at,
        draw(c, t, look = {}) {
          const light = Array.isArray(look.light) ? look.light.map((value) => num(value)) : undefined;
          return at(t, light).draw(c, look);
        },
        notes() {
          for (const key of track.keys) at(num(key.t));
          return warnings.read();
        },
      };
    },
  };
}
