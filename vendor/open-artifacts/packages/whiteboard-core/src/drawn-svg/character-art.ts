/** A compact cut-paper illustration assembled from a posed skeleton.
 * Keep each feature in the figure's local coordinates. That lets a drawing
 * resize as one layer, with the same line weight as its surroundings. */
import { wbGeom } from '@openartifactsai/wasm-wb-geom';
import { shortHash } from './refill.ts';
import { shiftLch } from './look-color.ts';
import type { FigureGesture, FigurePoint as Point, PersonLayer } from './people.ts';

type Side = 'near' | 'far';
interface Limb {
  shoulder: Point;
  elbow: Point;
  wrist: Point;
  hip: Point;
  knee: Point;
  ankle: Point;
  toe: Point;
}

const pigments = ['#317B88', '#C7553F', '#4874AC', '#695B97', '#C88233', '#B4496A', '#4F8256', '#237A67'];
const trousers = ['#34475B', '#454055', '#605142', '#375269', '#3A5051', '#6A6D48'];
const complexions = ['#F3B897', '#AF6F50', '#7D4837', '#D9966E', '#EAC3A1', '#99553D', '#CE8461'];
const ink = '#242033';
const white = '#FFF8E7';
const whole = Math.round;
const real = (n: number): number => Number(n.toFixed(5));
const xy = ([x, y]: Point): string => whole(x) + ' ' + whole(y);
const move = ([x, y]: Point, dx: number, dy: number): Point => [x + dx, y + dy];
const between = (a: Point, b: Point, t = 0.5): Point => move(a, (b[0] - a[0]) * t, (b[1] - a[1]) * t);
const path = (d: string, fill: string, attr = ''): string => `<path fill="${fill}" d="${d}"${attr}/>`;
const detail = (d: string, color = ink, width = 3): string =>
  path(d, 'none', ` stroke="${color}" stroke-width="${width}"`);
const dot = (x: number, y: number, r: number, color: string, ry = r): string =>
  `<ellipse cx="${whole(x)}" cy="${whole(y)}" rx="${r}" ry="${ry}" fill="${color}" stroke="none"/>`;
const at = (p: Point, body: string, extra = ''): string => `<g transform="translate(${xy(p)})${extra}">${body}</g>`;
const darken = (color: string): string => shiftLch(color, -0.09);

function dress(person: PersonLayer) {
  const seed = Number.parseInt(shortHash(person.who || person.id), 36);
  const pick = <T>(list: T[], n: number): T => list[(seed >>> n) % list.length];
  const age = person.age ?? pick([32, 45, 27, 38, 56, 42], 8);
  const woman = person.look ? person.look === 'woman' : (seed & 1) === 1;
  const skin = person.skin ?? pick(complexions, 6);
  const cut = person.hair ?? (woman ? pick(['bob', 'wavy', 'long', 'bun', 'curly'], 15) : pick(['crop', 'short', 'coily', 'curly'], 15));
  const hair = age >= 72 ? '#D3CFC6' : age >= 59 ? '#827C7A' : pick(['#422B28', '#2D2427', '#63352B', '#211F26', '#8A4930'], 18);
  const outfit = person.wear ?? pick(['tee', 'sweater', 'shirt', 'jacket'], 3);
  const top = person.top ?? pick(pigments, 10);
  const bottom = person.bottom ?? (outfit === 'scrubs' || outfit === 'suit' ? top : pick(trousers, 12));
  const build = (woman ? 0.94 : 1.02) + ((seed >>> 24) % 10) / 100;
  return {
    skin, cut, hair, outfit, top, bottom, woman, age, build,
    shoes: pick([ink, '#553C34', '#F5E8CF'], 5),
    glasses: seed % 5 === 1 || (age > 58 && seed % 3 === 0),
    beard: !woman && seed % 6 === 0,
    cheek: darken(skin),
  };
}
type Costume = ReturnType<typeof dress>;

const actions = { ear: 2, chin: 3, head: 4, chest: 5, hip: 6, lap: 7, cross: 8, wave: 9, raise: 10, front: 11 };

function command(p: PersonLayer, side: Side): number[] {
  const gesture: FigureGesture | undefined = p[side];
  if (typeof gesture === 'string') return [actions[gesture], 0, 0];
  if (gesture) return [1, (gesture[0] - p.floor[0]) * 1000 / p.tall, (gesture[1] - p.floor[1]) * 1000 / p.tall];
  const prop = Object.entries(p.holds).find(([, hand]) => hand === side || hand === 'both');
  if (prop && prop[0] !== 'bag') {
    const high = prop[0] === 'phone' || prop[0] === 'cup';
    return [prop[1] === 'both' ? 12 : high ? 13 : 11, 0, 0];
  }
  return [0, 0, 0];
}

function pose(p: PersonLayer, build: number) {
  const motion = p.legs === 'sit' ? 2 : p.legs === 'walk' ? 1 : 0;
  const settings = new Float64Array([p.facing, p.lean, motion, build, ...command(p, 'near'), ...command(p, 'far')]);
  const joints = wbGeom().wb_figure_joints(settings);
  const pair = (index: number): Point => [joints[index * 2], joints[index * 2 + 1]];
  const limb = (i: number): Limb => ({
    shoulder: pair(i), elbow: pair(i + 1), wrist: pair(i + 2),
    hip: pair(i + 3), knee: pair(i + 4), ankle: pair(i + 5), toe: pair(i + 6),
  });
  return { head: pair(0), neck: pair(1), chest: pair(2), pelvis: pair(3), near: limb(4), far: limb(11) };
}
type Pose = ReturnType<typeof pose>;

/** The two sides of a tapered sleeve or trouser leg, joined with rounded
 * bends. A single outline avoids a ring at the elbow or knee. */
function tube(a: Point, b: Point, c: Point, r: number, mid: number, end: number): string {
  const normal = (from: Point, to: Point): Point => {
    const dx = to[0] - from[0], dy = to[1] - from[1];
    const length = Math.hypot(dx, dy) || 1;
    return [-dy / length, dx / length];
  };
  const first = normal(a, b), last = normal(b, c);
  const edge = (p: Point, n: Point, w: number): Point => move(p, w * n[0], w * n[1]);
  const start = edge(a, first, r);
  const across = edge(a, first, -r);
  const end1 = edge(c, last, -end), end2 = edge(c, last, end);
  const bend = (n1: Point, n2: Point, radius: number): string => {
    const before = edge(b, n1, radius), after = edge(b, n2, radius);
    const turn = first[0] * last[1] - first[1] * last[0];
    const dot = first[0] * last[0] + first[1] * last[1];
    const extent = 1 / Math.max(0.12, 1 + dot);
    const joint = move(b, (n1[0] + n2[0]) * radius * extent, (n1[1] + n2[1]) * radius * extent);
    // The concave side meets at the intersection of the two offset lines.
    // Joining it with an arc would double back through the inside seam.
    if (turn * radius > 0) return `L${xy(joint)}`;
    const outer = between(b, joint, Math.min(1, 1.7 * Math.sqrt(0.5 + dot / 2)));
    return `L${xy(before)}Q${xy(outer)} ${xy(after)}`;
  };
  return `M${xy(start)}Q${xy(move(a, -first[1] * r * 1.75, first[0] * r * 1.75))} ${xy(across)}` +
    bend(first, last, -mid) + `L${xy(end1)}Q${xy(move(c, last[1] * 7, -last[0] * 7))} ${xy(end2)}` +
    bend(last, first, mid) + 'Z';
}

// Keep a fabric fold on the unbent part of a limb, even when the elbow
// or knee folds back towards the body.
function fabricFold(start: Point, end: Point, radius: number, color: string): string {
  const deltaX = end[0] - start[0];
  const deltaY = end[1] - start[1];
  const length = Math.hypot(deltaX, deltaY);
  if (length < 2 * radius) return '';
  const amount = radius * (deltaY - deltaX < 0 ? -1 : 1) / length;
  const offset = (t: number, width: number) =>
    xy(move(between(start, end, t), deltaY * amount * width, -deltaX * amount * width));
  return path(`M${offset(0.21, 0.84)}Q${offset(0.42, 0.03)} ${offset(0.88, 0.72)}L${offset(0.7, 0.31)}L${offset(0.78, 0.68)}Z`, darken(color), ' stroke="none"');
}

function leg(limb: Limb, side: Side, suit: Costume): string {
  const { hip, knee, ankle, toe } = limb;
  const skirt = suit.outfit === 'dress';
  const shade = (v: string) => side === 'far' ? darken(v) : v;
  const dx = Math.abs(ankle[0] - toe[0]);
  const scale = toe[0] < ankle[0] ? -1 : 1;
  const shoe = at(ankle,
    path(`M-30 -9 Q-16 -19 18 -12 L${whole(dx + 21)} 12 Q${whole(dx + 39)} 17 ${whole(dx + 34)} 36 L-32 36Z`, suit.shoes) +
    detail(`M-30 25 L${whole(dx + 32)} 25`, suit.shoes === ink ? '#E6DCCD' : ink, 4),
    ` scale(${scale} 1)`);
  const pants = path(tube(hip, knee, move(ankle, 0, -11), skirt ? 40 : 65, skirt ? 29 : 47, skirt ? 22 : 38), shade(skirt ? suit.skin : suit.bottom));
  const hem = skirt ? '' : detail(`M${xy(move(ankle, -35, -26))}l66 2`, darken(shade(suit.bottom)), 4);
  return shoe + pants + (skirt ? '' : fabricFold(knee, ankle, 40, shade(suit.bottom))) + hem;
}

function body(p: PersonLayer, rig: Pose, suit: Costume, heading: number, back: boolean): string {
  const { outfit, skin, top, bottom, build } = suit;
  const coat = ['coat', 'jacket', 'suit'].includes(outfit);
  const h = outfit === 'coat' ? 406 : outfit === 'dress' ? 538 : 252;
  const flare = h === 538 ? 195 : h > 300 ? 145 : 130;
  const waist = suit.woman ? 100 : 126;
  const half = Math.round(138 * build);
  const side = Math.abs(heading);
  const tailoring = `M-42 -47 Q-${half + 7} -27 -${half} 19 C-${half} 93 -${waist} 122 -${flare} ${h} Q0 ${h + 30} ${flare} ${h} C${waist} 120 ${half} 91 ${half} 19 Q${half + 7} -27 42 -47Z`;
  const seam = whole(heading * 92);
  const panel = `M${half - 19} 26Q${waist - 30} 78 ${flare - 15} ${h - 12}L${flare - 68} ${h - 1}L${flare - 35} ${h - 40}Q${waist - 76} 104 ${half - 19} 26Z`;
  let clothing = path(tailoring, top) + path(panel, darken(top), ' stroke="none"');
  if (!back) {
    if (coat) {
      clothing += path(`M-43 -38 L${seam - 48} 238 Q${seam} 249 ${seam + 48} 238 L44 -36Z`, white) +
        path(`M-45 -39 L-96 13 L-68 24 L-82 44 L${seam} 156 L86 38 L67 20 L87 6 L45 -39 L${seam} 126Z`, darken(top));
      if (outfit === 'suit') clothing += path(`M-18 -22L-8 4L${seam - 12} 88L${seam} 113L${seam + 13} 88L8 4L18 -22Z`, '#9B3935');
      clothing += detail(`M${seam} 157V${h + 10} M-110 172l44 8 M76 180l36 -8`, ink, 3) + dot(seam + 12, 201, 5, ink);
    } else if (outfit === 'shirt') {
      clothing += path(`M-52 -43L-76 27L-5 0L68 25L51 -43Z`, white);
      clothing += detail(`M0 0L${seam} 260`, ink, 3);
      for (let i = 1; i < 5; i++) clothing += dot(seam * i / 5 + 9, 49 * i, 4, white);
    } else if (outfit === 'apron') {
      clothing += path('M-79 -32L-55 39L55 39L79 -32L96 -23L80 86L126 356Q0 389 -126 356L-80 86L-96 -23Z', bottom) +
        detail('M-64 177H64L56 247Q0 262 -56 247Z', white, 4);
    } else if (outfit === 'scrubs') {
      clothing += path('M-54 -35L0 36L54 -35Z', darken(top)) + detail('M43 71H109L104 126L76 134L48 126Z', darken(top), 5);
    } else {
      if (outfit === 'sweater') clothing += detail('M-119 233Q-3 267 118 233 M-81 -22Q0 75 78 -23', darken(top), 10);
      if (outfit === 'dress') clothing += path('M-113 158Q0 181 113 158L112 180Q0 204 -112 180Z', darken(top));
    }
  } else clothing += detail(`M-90 17Q0 -9 90 17 M0 4V${h - 9}`, darken(top), 4);
  const neck = path('M-36 -115L-41 -48Q-78 -28 -44 -12Q0 37 46 -15Q70 -35 41 -48L35 -115Z', skin) +
    path('M-35 -95L34 -95L36 -51Q-8 -20 -38 -44Z', suit.cheek, ' stroke="none"');
  return at(rig.chest, clothing + neck, ` rotate(${whole(p.lean * 19.5)}) scale(${real(1 - side * 0.29)} 1)`);
}

function hair(s: Costume, facing: number, back: boolean): [string, string] {
  const { hair: color, cut } = s;
  if (cut === 'bald') return ['', ''];
  const fall = -Math.sign(facing || 1);
  const braid = (dir: number): string => {
    let strand = '';
    for (let k = 0; k < 6; k++) strand += dot(dir * (66 + k * 3 + (k % 2) * 6), k * 22 + 31, 17 - k, color, 20);
    return strand + dot(dir * 83, 150, 10, '#D38758', 6) + dot(dir * 83, 168, 14, color, 15);
  };
  const long = cut === 'long' || cut === 'wavy' || cut === 'bob';
  const end = cut === 'bob' ? 80 : 180;
  let lower = '';
  if (cut === 'bun') lower = path('M-51 -59Q-62 -109 -18 -119C10 -138 62 -119 46 -69Z', color) + detail('M-31 -89Q-11 -120 29 -101', shiftLch(color, 0.12), 4);
  if (cut === 'ponytail') lower = at([0, 0], path('M46 -42 Q112 -71 111 16 C113 64 129 102 149 133 Q78 142 77 64 Q86 6 52 -6Z', color) + dot(68, -32, 10, '#C9764F', 21), ` scale(${fall} 1)`);
  if (cut === 'braids') lower = braid(1) + braid(-1);
  if (long) lower = path(`M-74 -6 Q-70 -90 0 -83 Q80 -86 74 1 Q72 51 104 ${end} Q9 ${end + 35} -97 ${end} Q-78 75 -74 -6Z`, color);
  let upper = '';
  if (back) {
    const edge = long ? end : 52;
    upper = path(`M-77 -3Q-72 -99 3 -91Q73 -91 76 1L${long ? 89 : 64} ${edge}Q0 ${edge + 36} -70 ${edge}Z`, color);
  } else if (cut === 'crop') {
    upper = path('M-68 0 C-83 -113 75 -119 68 0 L54 -36 Q14 -55 -46 -40Z', color);
  } else {
    upper = path(cut === 'wavy' || cut === 'long' || cut === 'bob'
      ? `M-72 9Q-91 -83 -12 -89 Q68 -107 77 -8 Q73 51 87 ${end - 10} Q57 64 59 -4 Q14 -28 1 -57 Q-14 -28 -55 -17 Q-59 40 -69 ${end - 13}Q-88 52 -72 9Z`
      : 'M-71 10 Q-86 -36 -62 -60 Q-42 -94 -4 -87 Q45 -108 74 -56 L61 -54 Q80 -28 68 7 L50 -29 L40 -42 Q19 -29 -17 -37 L-7 -48 Q-25 -38 -51 -37 L-60 8Z', color);
  }
  if (cut === 'curly' || cut === 'coily') {
    const r = cut === 'coily' ? 28 : 19;
    for (let i = 0; i < 11; i++) {
      const angle = (i / 10 - 0.5) * Math.PI;
      upper += dot(Math.sin(angle) * 64, -Math.cos(angle) * 65 - 17, r - (i * 5 % 7), color);
    }
  }
  if (cut !== 'crop') upper += detail('M-46 -60Q-21 -85 17 -74', shiftLch(color, 0.12), 4);
  return [lower, upper];
}

function portrait(p: PersonLayer, rig: Pose, s: Costume, yaw: number, back: boolean): string {
  const { skin, cheek, age } = s;
  const [behind, crown] = hair(s, yaw, back);
  const focus = p.looks;
  const headX = p.floor[0] + rig.head[0] * p.tall / 1000;
  const headY = p.floor[1] + rig.head[1] * p.tall / 1000;
  const look = focus ? Math.atan2(focus[1] - headY, Math.abs(focus[0] - headX)) : 0;
  const shift = focus ? 2.7 * Math.tanh((focus[0] - headX) / (p.tall * 0.1)) : 0;
  const tilt = p.lean * 11 + (p.mood === 'puzzled' ? -9 : 0) + look * 7 * (yaw < 0 ? -1 : 1);
  const turn = Math.min(1, Math.abs(yaw));
  const horizontal = yaw < 0 ? -1 : 1;
  const face = s.woman ? 'M-66 -11Q-64 -78 1 -79Q66 -76 66 -14Q66 51 22 73Q3 85 -15 74Q-60 57 -66 -11Z'
    : 'M-67 -12Q-64 -80 -1 -79Q69 -81 67 -11L57 45Q48 75 14 78L-17 76Q-54 70 -60 41Z';
  const noEdge = ' stroke="none"';
  let art = behind + path(face, skin);
  for (const dir of [-1, 1]) {
    if (dir === horizontal && turn > 0.5) continue;
    const ear = dir * (65 - 17 * turn);
    art += dot(ear, 11, 12, skin, 18) + detail(`M${whole(ear + 4 * dir)} 14q${dir * 4} -15 -3 -9`, cheek, 4);
    if (s.woman && !back) art += dot(ear, 28, 5, '#F7C65D');
  }
  if (!back) {
    art += path('M57 -22Q69 50 14 72Q49 35 42 19L49 15Z', cheek, noEdge);
    const mood = p.mood;
    const alert = mood === 'surprised', frown = mood === 'worried' || mood === 'annoyed';
    const closed = mood === 'relieved' || mood === 'happy';
    const size = 1 - 0.35 * turn;
    const chin = whole(2 * Math.sin(look) + (turn > 0.88 ? -2 : 0));
    if (s.beard) art += path('M-59 8 Q-35 55 -14 35 Q0 27 17 35Q44 51 60 4L52 58Q0 119 -51 56Z', s.hair, noEdge);
    let expression = '';
    for (const dir of [-1, 1]) {
      if (turn > 0.84 && dir === horizontal) continue;
      const x = dir * 29;
      const inner = mood === 'annoyed' || mood === 'focused' ? -10 : mood === 'worried' ? -29 : -20;
      const outer = alert || (mood === 'puzzled' && dir === 1) ? -34 : -17;
      expression += detail(`M${dir * 15} ${inner}Q${x} ${outer - 8} ${dir * 44} ${outer}`, ink, 5);
      if (closed) expression += detail(`M${x - 10} 4q10 -13 20 0`, ink, 5);
      else {
        if (alert) expression += dot(x, 2, 12, white, 14);
        expression += dot(x + shift, Math.sin(look) * 4 + 2, 5, ink, 7);
      }
      if (s.glasses) expression += detail(`M${x - 22} -9Q${x - 27} 27 ${x} 23Q${x + 25} 24 ${x + 22} -9Q${x} -16 ${x - 22} -9Z`, ink, 4);
      if (age > 58) expression += detail(`M${x - 7} 16q8 4 15 -1 M${dir * 24} 29l${dir * 8} 13`, cheek, 3);
    }
    if (s.glasses && turn <= 0.84) expression += detail('M-7 -4Q0 -9 7 -4', ink, 4);
    const nose = whole(yaw * 17);
    expression += path(`M0 3L${nose + 7} 20Q${nose} 27 ${nose - 7} 22`, cheek, noEdge);
    if (alert) expression += dot(0, 47, 10, ink, 13);
    else if (mood === 'happy') expression += path('M-22 40 Q-2 49 23 39 Q5 71 -17 50Z', white, ` stroke="${ink}" stroke-width="3"`);
    else expression += detail(frown ? 'M-17 51 Q0 35 17 49' : mood === 'puzzled' ? 'M-17 47L9 42' : mood === 'focused' ? 'M-14 45L15 45' : 'M-16 43Q0 55 17 42', s.beard ? white : ink, 4);
    art += at([yaw * 40, chin + Math.sin(look) * 12], expression, ` scale(${real(size)} 1)`);
    if (turn > 0.85) art += at([horizontal * 61, 0], path('M-3 -12L16 14Q17 18 -2 20', skin), ` scale(${horizontal} 1)`);
  }
  return at(rig.head, art + crown, ` rotate(${whole(tilt)})`);
}

function sleeve(side: Side, arm: Limb, s: Costume, p: PersonLayer): string {
  const { shoulder, elbow, wrist } = arm;
  const short = s.outfit === 'tee' || s.outfit === 'scrubs';
  const fabric = side === 'far' ? darken(s.top) : s.top;
  const width = s.outfit === 'sweater' || s.outfit === 'coat' ? 46 : 40;
  const skin = path(tube(shoulder, elbow, wrist, 30, 26, 17), s.skin);
  const cuff = between(shoulder, elbow, 0.59);
  const end = between(elbow, wrist, p[side] === 'cross' ? 1 : 0.96);
  const cloth = short ? tube(shoulder, between(shoulder, elbow, 0.23), cuff, width, width, width + 2)
    : tube(shoulder, elbow, end, width, width - 4, width - 13);
  const fold = short ? fabricFold(shoulder, cuff, width - 3, fabric) : fabricFold(elbow, end, width - 14, fabric);
  return (short ? skin : '') + path(cloth, fabric) + fold;
}

function fingers(p: PersonLayer, side: Side, arm: Limb, skin: string): string {
  const { wrist, elbow } = arm;
  const degree = Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]) * 180 / Math.PI - 90;
  const occupied = Object.values(p.holds).some((hand) => hand === side || hand === 'both');
  const gesture = p[side];
  const flat = gesture === 'wave' || gesture === 'raise';
  const angle = flat ? (wrist[0] < 0 ? 169 : -169) : degree;
  const mirror = wrist[0] < arm.shoulder[0] ? -1 : 1;
  const palm = occupied
    ? 'M-16 -6Q-30 7 -22 30Q-20 41 4 39Q22 40 26 16Q30 4 23 -1L15 6L16 -6Z'
    : flat ? 'M-16 -6L-26 38Q-23 49 -16 43L-11 23L-10 60Q-6 71 -1 61L2 25L6 68Q12 76 16 65L14 26L25 56Q32 61 34 52L24 14L41 28Q52 30 49 21L16 -5Z'
      : 'M-16 -5Q-29 29 -12 55Q-4 69 15 56Q22 50 19 28L25 33Q36 39 34 26L16 -6Z';
  const lines = occupied ? 'M-18 16l11 3M-17 26l10 3' : 'M-4 58l-5 -21M7 56L4 36M16 50L14 31';
  return at(wrist, path(palm, skin) + (flat ? '' : detail(lines, darken(skin), 3)), ` rotate(${whole(angle)}) scale(${mirror} 1)`);
}

function accessory(item: string, position: Point): string {
  let shape = '';
  switch (item) {
    case 'book':
      shape = path('M-90 -89L0 -74L90 -89L90 29L0 45L-90 29Z', '#B44337') +
        path('M-84 -92Q-42 -101 0 -78Q44 -101 84 -92L0 -69Z', white) +
        detail('M0 -68V42 M24 -32L66 -41', white, 5);
      break;
    case 'phone':
      shape = path('M-26 -86Q-26 -94 -17 -94H22Q28 -94 28 -85V5Q28 14 19 14H-17Q-26 14 -26 4Z', ink) +
        path('M-20 -83H22V0H-20Z', '#ADE1E5', ' stroke="none"') + dot(1, 7, 3, white);
      break;
    case 'cup':
      shape = path('M34 -49C77 -60 73 1 37 -7L36 -20C57 -16 56 -44 34 -36Z', white) +
        path('M-42 -61Q0 -51 42 -61L33 0Q0 26 -32 0Z', '#F2C773') + dot(0, -61, 40, '#75422A', 6);
      break;
    case 'clipboard':
      shape = path('M-65 -118H65V53H-65Z', '#8A5638') + path('M-54 -108H54V42H-54Z', white) +
        path('M-22 -126H22V-97H-22Z', '#ABB2B5') + detail('M-29 -70H35M-29 -43H28M-29 -16H38M-29 11H18', '#687992', 5);
      break;
    case 'box':
      shape = path('M-101 -93L-50 -122L100 -114V20L53 51L-101 47Z', '#DCA463') +
        path('M53 -83L100 -114V20L53 51Z', '#AC7541') + detail('M-100 -93L53 -83', ink, 4) +
        path('M-36 -90L22 -118L43 -117L-14 -89L-14 -52L-36 -53Z', '#EFCF98', ' stroke="none"');
      break;
    case 'bag':
      shape = path('M-50 64C-50 -31 50 -31 50 64Z', 'none') + path('M-86 48H86L99 214H-99Z', '#B06B3B') +
        detail('M-86 78H85M-69 201H69', '#E7AD75', 4);
      break;
    case 'laptop':
      shape = path('M-127 -9L-100 -33H103L127 -9L120 3H-119Z', '#8D99AB') +
        path('M-104 -23L-129 -157Q-129 -164 -113 -164H116Q130 -164 128 -152L105 -23Z', '#C1CCD6') +
        dot(0, -92, 15, white);
      break;
  }
  return at(position, shape);
}

/** Paint far limbs behind the body unless the pose brings them forward.
 * The foreground is a complete transform so it can be moved independently. */
export function illustratePerson(p: PersonLayer, pen: number): { back: string; front: string } {
  const suit = dress(p);
  const rig = pose(p, suit.build);
  const radians = p.facing * Math.PI / 180;
  const yaw = Math.sin(radians);
  const back = Math.cos(radians) < -0.22;
  const legs = leg(rig.far, 'far', suit) + leg(rig.near, 'near', suit);
  let far = '';
  let arms = '';
  let hands = '';
  for (const side of ['far', 'near'] as const) {
    const limb = rig[side];
    const arm = sleeve(side, limb, suit, p);
    const hand = fingers(p, side, limb, suit.skin);
    const away = side === 'far' && p.far === undefined && !Object.values(p.holds).some((v) => v !== 'near');
    if (away && p.over !== 'arms') far += arm + hand;
    else {
      arms += arm;
      hands += hand;
    }
  }
  let props = '';
  for (const [item, hand] of Object.entries(p.holds)) {
    const grip = hand === 'both' ? between(rig.near.wrist, rig.far.wrist) : rig[hand].wrist;
    const where = item === 'phone' && grip[1] < -850 ? move(grip, 0, 52) : grip;
    props += accessory(item, where);
  }
  const torso = far + body(p, rig, suit, yaw, back) + portrait(p, rig, suit, yaw, back);
  const held = arms + props + hands;
  const wrap = (content: string): string => content === '' ? '' :
    `<g transform="translate(${real(p.floor[0])} ${real(p.floor[1])}) scale(${real(p.tall / 1000)})" fill-opacity="1" stroke="${pen ? ink : 'none'}" stroke-width="${pen ? whole(Math.min(11, pen * 780 / p.tall)) : 0}" stroke-linecap="round" stroke-linejoin="round">${content}</g>`;
  if (p.over === 'upper') return { back: wrap(legs), front: wrap(torso + held) };
  if (p.over === 'arms') return { back: wrap(legs + torso), front: wrap(held) };
  return { back: wrap(legs + torso + held), front: '' };
}
