import { aidFor, perform, type Acting, type CastInfo, type Track, type Troupe } from './blocking.ts';
import type { Geometry } from './paint.ts';
import type { Prop } from './props.ts';
import {
  add,
  between,
  clamp,
  hinge,
  mix,
  move,
  mul,
  num,
  orient,
  point,
  rad,
  record,
  sideOf,
  sides,
  sign,
  str,
  sub,
  unit,
  v,
  yaw,
  type Notice,
  type PointMap,
  type Side,
  type V,
} from './space.ts';
import type { Motion } from './timing.ts';

export interface PersonPose {
  p: PointMap;
  near: Side;
  m: Motion;
  size: number;
  actor: CastInfo;
  face: number;
  headRadius: number;
  lean: number;
  act: Acting;
  floor: number;
  bed?: Geometry['bed'];
  lying: number;
  seat: number;
  support?: Prop;
  grips: Record<Side, number>;
}

function follow(track: Track, t: number, troupe: Troupe) {
  const pushed = track.keys[0]?.push;
  const leader = pushed && typeof pushed === 'object' ? troupe.performers.get(pushed) : null;
  if (!leader) return { m: track.at(t) };
  const m = leader.at(t);
  const contact = orient(v(m.x, m.y), m.facing, 0, 0, -m.meter * 0.78);
  return {
    m: { ...m, x: contact[0], size: track.at(0).meter === 200 ? m.size : track.at(t).size },
    handles: orient(v(m.x, m.y), m.facing, 0, -0.95 * m.meter, -0.31 * m.meter),
  };
}
const approaching = (m: Motion, name: string, side: Side, base: V): V =>
  m.target(name + side, m.target(name + (side === sideOf(m.facing) ? 'Near' : 'Far'), base));

/** Solve the two hips, shoulders and spine together, then place the four limb chains against their targets. */
export function poseAt(actor: CastInfo, owner: object, track: Track, troupe: Troupe, t: number, notice: Notice): PersonPose {
  const { m, handles } = follow(track, t, troupe);
  const near = sideOf(m.facing);
  const body = record(actor.spec.body);
  const small = actor.years < 3.5;
  const baby = actor.years < 1.5;
  const support = aidFor(track);
  const chair = !!actor.spec.wheelchair;
  const size = m.size,
    meter = m.meter;
  const facing = m.facing;
  const dir = Math.sin(facing * rad) < 0 ? -1 : 1;
  const floor = m.y;
  const heads = clamp(num(body.heads, baby ? 4 : mix(4.7, 7.5, clamp(actor.years / 16))), 3.6, 10);
  const radius = (size * 0.5) / heads;
  const legRatio = clamp((baby ? 0.34 : small ? 0.407 : 0.49) * num(body.legs, 1), 0.32, 0.57);
  const leg = size * legRatio;
  const arm = clamp((small ? 0.292 : 0.365) * num(body.arms, 1), 0.2, 0.48) * size;
  const width = size * clamp(num(body.shoulders, 1) * (0.104 - num(body.fem, 0.5) * 0.012 + num(body.muscle, 0.45) * 0.009), 0.066, 0.2);
  const pelvis = size * (0.055 + 0.013 * num(body.fem, 0.5)) * num(body.hips, 1);
  const seated = chair ? 1 : m.post('sit') + m.post('perch') + m.post('edge') + m.post('situp');
  const crawl = m.post('crawl') + m.post('tummy');
  const sleeping = m.post('lie') + m.post('sleep') + m.post('side');
  const propped = m.post('propped');
  const lying = sleeping + propped * 0.64 + crawl;
  const bedEntry = track.keys.find((key) => key.bed || ['lie', 'propped', 'side', 'edge', 'situp'].includes(str(key.do)));
  const bedSpec = record(bedEntry?.bed);
  const top = floor - num(bedSpec.height, 0.5) * meter;
  const stood = track.keys.find((key) => key.do === 'stand' && num(key.t) > num(bedEntry?.t));
  const anchor = bedEntry && stood && t > num(stood.t) ? track.at(num(stood.t)) : m;
  const bedDir = Math.sin(anchor.facing * rad) < 0 ? -1 : 1;
  const bed =
    bedEntry && !baby
      ? {
          head: anchor.x - bedDir * 0.59 * anchor.size,
          foot: anchor.x + bedDir * 0.62 * anchor.size,
          top: anchor.y - num(bedSpec.height, 0.5) * anchor.meter,
          floor: anchor.y,
        }
      : undefined;
  const rise = Math.sin(t * 3.6 + actor.height * 5) * 0.0021 * size;
  const weight = chair ? 0 : m.pace;
  const bounce = (small ? 0.025 : 0.014) * size * weight * Math.abs(Math.sin(m.phase * Math.PI));
  const horizontalLength = leg * (0.5 + 0.02 * m.pace);
  const foldedY = chair
    ? floor - leg * 0.64
    : m.post('perch')
      ? floor - size * 0.078
      : bed
        ? top - size * 0.073
        : floor - (small ? 0.075 : 0.307) * size;
  let hipY = mix(floor - leg - 0.018 * size + bounce, foldedY, seated);
  hipY = mix(hipY, (bed?.top ?? floor) - size * 0.078, sleeping + propped);
  hipY = mix(hipY, floor - size * (0.096 + 0.104 * m.post('crawl')), crawl);
  const baseHip = orient(v(m.x, hipY), facing, (small ? 0.032 : 0.014) * size * weight * Math.sin(m.phase * Math.PI), 0, 0);
  const stoop = clamp(num(body.stoop, 4), -35, 72) * rad;
  const spine = Math.max(size * 0.243, size - leg - radius * 2.55);
  let hips = m.target('hips', baseHip);
  const spineVector = (length: number): V => {
    const angle = (stoop + 0.16 * weight) * (1 - lying);
    const upright = yaw(v(0, -Math.cos(angle) * length, Math.sin(angle) * length), facing);
    const diagonal = -dir * (sleeping + propped * 0.84 - crawl) * length;
    return v(upright[0] * (1 - lying) + diagonal, upright[1] * (1 - lying), upright[2] * (1 - lying));
  };
  let chest = m.target('chest', add(hips, spineVector(spine * 0.78)));
  let shoulders = move(add(hips, spineVector(spine * 0.93)), 0, rise);
  let head = m.target('head', add(hips, spineVector(size - leg - radius - 0.018 * size)));
  const active = perform(owner, track, m, troupe, head, chest);
  if ((active.lower || active.lean) && !chair && !lying) {
    hips = move(hips, active.lean * -0.32, active.lower * 0.65);
    chest = move(chest, active.lean, active.lower * 0.86);
    shoulders = move(shoulders, active.lean, active.lower);
    head = move(head, active.lean * 1.12, active.lower);
  }
  if (m.changes.has('chest')) {
    const newShoulders = move(chest, 0, -spine * 0.15);
    if (!m.changes.has('head')) head = add(head, sub(newShoulders, shoulders));
    shoulders = newShoulders;
  }
  head = move(head, dir * radius * 0.12 * active.nod, rise + radius * 0.096 * active.nod);
  const look = m.pose.look ?? m.opts.look;
  const gaze = point(look, head);
  const face = Array.isArray(look) ? mix(facing, clamp(((gaze[0] - head[0]) / size) * 105, -95, 95), 0.56) : facing;
  const neck = between(shoulders, head, 0.36);
  const waist = between(hips, chest, 0.34);
  const p: PointMap = { hips, chest, head, neck, waist, shoulders };
  const grips = { L: 0.24, R: 0.24 };
  const upper = arm * 0.506;
  const lower = arm * 0.494;
  const rotation = (lying * dir * (crawl > 0 ? 1 : -1) * Math.PI) / 2;
  const poseNote = (name: string, miss: number): void => {
    if (miss > size * 0.033 && m.changes.has(name)) notice(`${name} is outside the reach of the limb at ${t.toFixed(2)}s.`);
  };
  for (const side of sides) {
    const s = sign(side),
      same = side === near;
    const step = m.steps(side);
    const shift = step.forward;
    const skin = side === 'R' ? 'R' : 'L';
    const hip = orient(hips, facing, s * pelvis, 0, 0.006 * size);
    let foot = orient(v(m.x, floor), facing, s * (small ? 0.095 : 0.069) * size, -step.up, shift);
    if (seated) {
      const sit = orient(v(m.x, foldedY), facing, s * 0.071 * size, leg * (small ? 0.27 : 0.6), horizontalLength * (small ? 1.6 : 0.91));
      sit[1] = Math.min(floor, sit[1]);
      if (chair) sit[1] = floor - 0.072 * size;
      foot = between(foot, sit, seated);
    }
    if (lying || m.post('situp')) {
      const end = move(hip, dir * (crawl ? -0.84 : 0.96) * leg, (bed?.top ?? floor) - hips[1] - 0.045 * size + (same ? 0.02 : -0.02) * size);
      foot = between(foot, end, Math.min(1, lying + 0.36 * propped + m.post('situp')));
    }
    if (support?.kind === 'crutches' && str(support.opts.weak, 'R') === side) foot = orient(foot, facing, 0, -0.066 * size, 0.08 * size);
    const goal = approaching(m, 'foot', side, foot);
    const high = m.changes.has('toe' + side) || m.changes.has('toe' + (same ? 'Near' : 'Far'));
    const ankle = high ? goal : move(goal, 0, -0.027 * size);
    const legSolve = hinge(hip, ankle, leg * 0.515, leg * 0.471, yaw(v(s * 0.075, -0.12, 1), facing));
    const knee = approaching(m, 'knee', side, legSolve.joint);
    const toe = approaching(m, 'toe', side, orient(goal, facing, 0, 0, size * 0.087 * num(body.feet, 1)));
    p['hip' + side] = hip;
    p['knee' + side] = knee;
    p['ankle' + side] = ankle;
    p['foot' + side] = goal;
    p['toe' + side] = toe;
    poseNote('foot' + side, legSolve.miss);
    const shoulder = orient(shoulders, facing, s * width, 0, -shift * 0.18);
    const armSwing = -shift * 0.68;
    let palm = orient(shoulder, facing, s * 0.036 * size, arm * 0.925 - Math.abs(armSwing) * 0.38, armSwing + 0.021 * size);
    if (seated) {
      const lap =
        chair && !m.opts.pushed && m.pace
          ? orient(hips, facing, s * 0.169 * size, -0.086 * size + 0.018 * size * Math.cos(3 * t), size * 0.112 * Math.sin(4.4 * t))
          : orient(hips, facing, s * 0.073 * size, -0.075 * size, 0.16 * size);
      palm = between(palm, lap, seated);
    }
    if (lying)
      palm = between(
        palm,
        crawl
          ? move(shoulder, -step.forward * 0.38, floor - shoulder[1] - 0.03 * size - step.up)
          : move(hip, -dir * 0.012 * size, -0.064 * size),
        lying,
      );
    if (handles) palm = orient(handles, facing, s * 0.121 * size, 0, 0);
    if (support && !seated && (support.kind !== 'cane' || same)) {
      palm = orient(hips, facing, s * 0.145 * size, -0.041 * size, 0.16 * size + shift * 0.21);
    }
    const intent = active.hands[side];
    if (intent) palm = between(palm, intent.to, intent.amount);
    const place = approaching(m, 'hand', side, palm);
    const pole = place[1] < shoulder[1] ? v(Math.sign(place[0] - shoulder[0]) * 1.21, 1, -0.32) : yaw(v(s * 0.32, 1, -0.88), facing);
    const armSolve = hinge(shoulder, place, upper, lower, pole);
    const elbow = approaching(m, 'elbow', side, armSolve.joint);
    const hand = armSolve.tip;
    const grip = num(m.pose['grip' + (same ? 'Near' : 'Far')], num(m.pose['grip' + skin], intent?.grip ?? (support ? 0.8 : 0.18)));
    grips[side] = clamp(grip);
    const axis = unit(sub(hand, elbow), v(0, 1));
    const palmNormal = point(m.pose['palm' + side] ?? m.pose['palm' + (same ? 'Near' : 'Far')], axis);
    p['shoulder' + side] = shoulder;
    p['elbow' + side] = elbow;
    p['hand' + side] = hand;
    p['wrist' + side] = add(hand, mul(axis, -size * 0.021));
    p['fingers' + side] = add(hand, mul(unit(palmNormal), size * 0.038 * (1 - 0.6 * grips[side])));
    poseNote('hand' + side, armSolve.miss);
  }
  const neckAngle = Math.atan2(head[1] - neck[1], head[0] - neck[0]) + Math.PI / 2;
  const lean = clamp(neckAngle + (neckAngle > Math.PI ? -Math.PI * 2 : 0), -1.55, 1.55) * 0.67 + rotation * 0.28 + 0.1 * active.nod;
  const front = Math.sin(face * rad);
  const offset = (a: number, b: number) =>
    move(head, radius * (a * Math.cos(lean) - b * Math.sin(lean)), radius * (a * Math.sin(lean) + b * Math.cos(lean)));
  p.crown = offset(0, -1);
  p.chin = offset(0.21 * front, 0.97);
  p.nose = offset(0.94 * front, 0.18);
  for (const side of sides) p['ear' + side] = offset(sign(side) * 0.75 * Math.cos(face * rad) - 0.19 * front, 0.11);
  return {
    p,
    near,
    m,
    size,
    actor,
    face,
    headRadius: radius,
    lean,
    act: active,
    floor,
    lying,
    seat: seated,
    support,
    grips,
    ...(bed ? { bed } : {}),
  };
}
