import { action } from './timing.ts';
import { Drawing, bone, roundBox, curve, oval, type Brush, type Geometry, type Light, type PerformanceArt } from './paint.ts';
import { clamp, list, move, num, other, rad, record, str, v, notices, type Values } from './space.ts';
import { castFor, childFor, heldChild, type CastInfo, type Troupe } from './blocking.ts';
import { held, drawProp, type Prop } from './props.ts';
import { poseAt, type PersonPose } from './human-pose.ts';
import { arm, leg, torso, wardrobe } from './clothes.ts';
import { hairBack, head } from './face.ts';
import { bedding, chair, mobilityAid } from './support.ts';

export interface Actor {
  height: number;
  act(keys: unknown): PerformanceArt;
  on(where: 'hip' | 'carrier' | 'back'): Prop;
  draw(c: Brush, x: number, y: number, meter: number, look?: Values): Geometry;
}
const lightOf = (look: Values) => (Array.isArray(look.light) ? look.light.map((value) => num(value)) : undefined);

function wrapped(art: Drawing, child: CastInfo, at: number[], t: number, where: string, depth: number): void {
  const pose = action(
    [{ t: 0, x: at[0], y: at[1]! + 0.3 * art.meter * child.height, meter: art.meter, do: 'perch', facing: where === 'back' ? -45 : 56 }],
    child.height,
  );
  const kid = poseAt(child, {}, pose, { performers: new Map() }, t, () => {});
  const g = illustrate(kid, art.light, depth + 1);
  art.join('held', g);
  if (where === 'blanket' || where === 'carrier') {
    const tone = str(
      list(child.spec.wear)
        .map(record)
        .find((item) => item.is === 'blanket')?.color,
      '#e4b15c',
    );
    const p = kid.p.waist!;
    const center = move(p, 0, kid.size * 0.109);
    const edge = move(center, 0, -kid.size * 0.182);
    if (where === 'carrier' && art.p.shoulderR) {
      for (const side of ['R', 'L'])
        art.add(
          'held',
          'strap',
          tone,
          bone(art.p['shoulder' + side]!, move(edge, side === 'R' ? -0.13 * kid.size : 0.13 * kid.size, 0), kid.size * 0.041),
          edge,
          kid.size * 0.096,
        );
    }
    art.add('held', 'blanket', tone, roundBox(center, kid.size * 0.43, kid.size * 0.51, kid.size * 0.166), center, kid.size * 0.26);
    art.add(
      'held',
      'trim',
      '#ffe8c0',
      curve(move(edge, -0.17 * kid.size, 0), move(center, 0, 0.025 * kid.size), move(edge, 0.17 * kid.size, 0), kid.size * 0.019),
      center,
      kid.size * 0.25,
      true,
    );
  }
}

function illustrate(who: PersonPose, light?: Light, depth = 0): Geometry {
  const { p, near, m, size: h, act } = who;
  const far = other(near);
  const art = new Drawing(v(m.x, m.y - h * 0.54), h, m.meter, near, light);
  Object.assign(art.p, p);
  const fabric = wardrobe(who);
  const dir = Math.sin(m.facing * rad) < 0 ? -1 : 1;
  if (!depth) art.ground = oval(v(m.x, m.y + m.lift), h * (who.lying ? 0.4 : who.seat ? 0.234 : 0.165), 0.023 * h);
  function objects(behind: boolean) {
    for (const item of act.objects) {
      if (item.grip < 0) continue;
      const child = childFor.get(item.prop);
      const where = str(item.prop.opts.where);
      if (behind !== (where === 'back')) continue;
      if (child && depth === 0) wrapped(art, child, item.center, m.now, where, depth);
      else if (!child) drawProp(art, item.prop, item.center, item.angle, dir, m.now, item.page);
    }
  }
  bedding(art, who, true);
  chair(art, who, far);
  leg(art, who, far, fabric);
  mobilityAid(art, who, far);
  arm(art, who, far, fabric);
  objects(true);
  hairBack(art, who);
  leg(art, who, near, fabric);
  torso(art, who, fabric);
  head(art, who, fabric.wear, fabric.skin);
  chair(art, who, near);
  bedding(art, who, false);
  mobilityAid(art, who, near);
  arm(art, who, near, fabric);
  objects(false);
  if (act.hands[far]) arm(art, who, far, fabric, true);
  if (act.hands[near]) arm(art, who, near, fabric, true);
  return art.finish();
}

const stature = (years: number): number =>
  years < 1.5 ? 0.68 + 0.075 * years : years < 4 ? 0.74 + 0.07 * years : years < 16 ? 1.02 + (years - 4) * 0.056 : 1.7;

export function people(scene: () => string) {
  const ensembles = new Map<string, Troupe>();
  function person(input: unknown = {}): Actor {
    const spec = record(input);
    const body = record(spec.body);
    const years = clamp(num(body.years, 35), 0, 120);
    const height = clamp(num(body.height, stature(years)), 0.32, 2.6);
    const actor = { spec, years, height };
    const cast: Actor = {
      height,
      on: (where) => heldChild(actor, where),
      act(keys) {
        const name = scene();
        let troupe = ensembles.get(name);
        if (!troupe) {
          troupe = { performers: new Map() };
          ensembles.set(name, troupe);
        }
        const track = action(keys, height);
        troupe.performers.set(cast, track);
        const warn = notices();
        const at = (t: number, light?: Light) => illustrate(poseAt(actor, cast, track, troupe, num(t), warn.add), light);
        return {
          at,
          draw: (c, t, look = {}) => at(t, lightOf(look)).draw(c, look),
          notes: () => {
            for (const key of track.keys) poseAt(actor, cast, track, troupe, num(key.t), warn.add);
            return warn.read();
          },
        };
      },
      draw(c, x, y, meter, look = {}) {
        if (years >= 1.5) return cast.act([{ t: 0, x, y, meter }]).draw(c, 0, look);
        const art = new Drawing(v(x, y), meter * height, meter, 'R', lightOf(look));
        wrapped(art, actor, [x, y - height * meter * 0.4], 0, 'blanket', 0);
        return art.finish().draw(c, look);
      },
    };
    castFor.set(cast, actor);
    return cast;
  }
  return Object.assign(person, { held });
}
