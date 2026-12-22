import type { PersonPose } from './human-pose.ts';
import { Drawing, oval, bone, roundBox, polygon } from './paint.ts';
import { move, orient, rad, sign, str, tau, v, type Side, type V } from './space.ts';

export function chair(art: Drawing, who: PersonPose, s: Side): void {
  const { actor, m, size: h, p, near, floor } = who;
  if (!actor.spec.wheelchair) return;
  const part = s === near ? 'legNear' : 'legFar';
  const x = sign(s);
  const frame = str(actor.spec.wheelchair, '#466b83');
  const at = (fore: number, up: number) => orient(v(m.x, floor), m.facing, x * 0.171 * h, -h * up, h * fore);
  const back = at(-0.06, 0.182),
    front = at(0.207, 0.049);
  const sight = Math.max(0.13, Math.abs(Math.sin(m.facing * rad)));
  const tyre = '#303744',
    metal = '#a7bdc0';
  if (s === near && sight < 0.9) {
    const rest = orient(v(m.x, floor), m.facing, 0, -0.068 * h, 0.265 * h);
    art.add(part, 'footrest', frame, roundBox(rest, h * (0.331 - 0.18 * sight), h * 0.019, h * 0.007), rest, h * 0.14);
  }
  const axle = at(0.13, 0.183),
    top = at(-0.077, 0.55);
  if (s !== near) {
    const w = h * (0.088 + 0.253 * Math.abs(Math.cos(m.facing * rad)));
    art.add(
      'body',
      'seat',
      '#334857',
      roundBox(v(m.x, p.hips![1] + h * 0.055), Math.min(0.364 * h, w + h * 0.182), h * 0.043, h * 0.02),
      p.hips,
      h * 0.2,
    );
    const cushion = orient(v(m.x, floor), m.facing, 0, -0.447 * h, -0.077 * h);
    art.add('body', 'seat', '#344c60', roundBox(cushion, w, h * 0.225, 0.021 * h), cushion, h * 0.15);
  }
  function spoke(a: V, b: V, r: number, tint: string): void {
    art.add(part, 'wheelchair', tint, bone(a, b, r * h), a, 0.04 * h, true);
  }
  for (const [a, b] of [
    [top, back],
    [at(-0.05, 0.32), at(0.18, 0.32)],
    [at(0.17, 0.32), front],
    [axle, back],
    [at(0.13, 0.32), at(0.236, 0.046)],
    [at(0.238, 0.041), at(0.32, 0.041)],
  ] as const)
    spoke(a, b, 0.009, frame);
  spoke(top, at(-0.137, 0.55), 0.011, tyre);
  for (const [axis, r] of [
    [back, 0.178 * h],
    [front, 0.045 * h],
  ] as const) {
    const angle = (m.x + axis[2] * 0.04) / r;
    const wheel = oval(axis, r * sight, r);
    wheel.moveTo(axis[0] + r * 0.89 * sight, axis[1]);
    wheel.ellipse(axis[0], axis[1], r * 0.89 * sight, r * 0.89, 0, 0, tau, true);
    art.add(part, 'tire', tyre, wheel, axis, r);
    for (let k = 0; k < 12; k++) {
      const spin = angle + (k * tau) / 12;
      const point = move(axis, Math.cos(spin) * 0.917 * r * sight, Math.sin(spin) * 0.917 * r);
      spoke(axis, point, 0.00145, metal);
    }
    art.add(part, 'wheelchair', frame, oval(axis, r * 0.14 * sight, r * 0.14), axis, r * 0.14);
  }
}

export function mobilityAid(art: Drawing, who: PersonPose, s: Side): void {
  const { support, m, size: h, floor, p, near, seat } = who;
  if (!support || (support.kind === 'cane' && s !== near) || who.lying > 0.1) return;
  const { kind } = support;
  const tone = str(support.opts.color, '#506a79');
  const part = s === near ? 'armNear' : 'armFar';
  const palm = p['hand' + s]!;
  const foot = orient(
    v(m.x, floor - 0.011 * h),
    m.facing,
    sign(s) * 0.157 * h,
    0,
    (seat ? 0.292 : kind === 'crutches' ? 0.08 : 0.183) * h + 0.39 * m.steps(s).forward,
  );
  const grip = seat ? move(foot, 0, -0.48 * h) : palm;
  function post(a: V, b: V, r = 0.008, tint = tone) {
    art.add(part, kind, tint, bone(a, b, r * h), a, 0.12 * h);
  }
  post(foot, grip);
  art.add(part, kind, '#28303d', oval(foot, 0.013 * h), foot, 0.013 * h);
  if (kind === 'crutches') {
    const top = move(p['shoulder' + s]!, 0, 0.102 * h);
    post(grip, top);
    post(move(top, -0.046 * h, 0), move(top, 0.046 * h, 0), 0.017, '#384341');
  } else if (kind === 'walker') {
    const front = orient(foot, m.facing, 0, 0, 0.221 * h);
    const height = move(front, 0, -0.472 * h);
    post(front, height);
    post(height, grip);
    if (s === near) post(height, orient(height, m.facing, -sign(s) * 0.325 * h, 0, 0));
    art.add(part, kind, '#32363f', oval(front, 0.022 * h), front, 0.025 * h);
  }
  post(move(grip, -0.034 * h, 0), move(grip, 0.034 * h, 0), 0.011, '#303331');
}

export function bedding(art: Drawing, who: PersonPose, back: boolean): void {
  const { p, m, size: h, bed } = who;
  art.bed = bed;
  if (!bed || m.post('stand') >= 0.99) return;
  const ahead = Math.sign(bed.foot - bed.head);
  if (back) {
    const pillow = v(bed.head + ahead * 0.128 * h, bed.top - 0.037 * h);
    art.add('body', 'pillow', '#f3ecdd', roundBox(pillow, h * 0.3, h * 0.086, h * 0.043), pillow, h * 0.12);
    return;
  }
  if (m.opts.blanket === false || m.post('edge') > 0.5) return;
  const corner = v(bed.foot - ahead * h * 0.06, bed.top - 0.072 * h);
  const chest = p.chest!;
  const path = polygon(
    move(chest, ahead * 0.031 * h, -0.075 * h),
    move(p.hips!, 0, -0.087 * h),
    corner,
    move(corner, 0, 0.126 * h),
    v(chest[0], bed.top + h * 0.047),
  );
  art.add('body', 'blanket', str(m.opts.blanket, '#80acae'), path, p.hips, h * 0.32);
}
