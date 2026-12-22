import type { Kit } from '../runtime/kit/index.ts';
import type { MotifHost, MotifMaker, MotifSet } from '../runtime/kit/motif-host.ts';
import { MOTIF_NAMES } from '../runtime/kit/motif-names.ts';
import { blocks } from './blocks.ts';
import { calendar } from './calendar.ts';
import { drawThings } from './draw/index.ts';
import { join } from './join.ts';
import { logoElement } from './logo.ts';
import { readPalette } from './palette.ts';
import { burst } from './particles.ts';
import { backdrop } from './section/grounds.ts';
import { SECTIONS } from './section/index.ts';
import { makeReel } from './section/reel.ts';
import { makeSection } from './section/shell.ts';
import { shutter } from './shutter.ts';

/** The film's motifs: one memory of its sections for the whole film, and the motifs made in each scene's kit. */
export function makeMotifSet(host: MotifHost): MotifMaker {
  const reel = makeReel();
  const palette = (kit: Kit) => readPalette(document.getElementById('stage') ?? host.film.stage ?? kit.stage);
  return {
    names: MOTIF_NAMES,
    joins: () => [...reel.seams.keys()].map((ms) => ms / 1000),
    make(where): MotifSet {
      return {
        section: (name, options) => {
          const kit = where();
          return makeSection({ kit, palette: palette(kit), reel, name, given: options, build: (sn, ctx) => SECTIONS[sn](ctx) });
        },
        draw: (kind, options) => drawThings(palette(where()), kind, options, (why) => console.error('kit.motifs.draw: ' + why)),
        logo: options => logoElement(where(), options),
        join: (name, options) => {
          const kit = where();
          return join(kit, reel, palette(kit), name, options);
        },
        movingGround: options => backdrop(where(), options),
        burst: options => burst(where(), options),
        calendarStrip: options => calendar(where(), options),
        paperShutter: options => shutter(where(), options),
        blockTransition: options => blocks(where(), options),
      };
    },
  };
}
