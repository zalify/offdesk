import type { CreatureDrawing } from './creature.ts';
import { between, move, shadeColor, tau, type V } from './space.ts';

/** Each appendage lags the pulse of the mantle, even while the swimmer holds station. */
export function marine(g: CreatureDrawing, body: V, phase: number) {
  const { kind, p, size } = g;
  const { name, field } = kind;
  const center = between(body, p.hips!, 0.314);
  const pulse = Math.sin(phase);
  const radius = field('girth');
  const fin = g.color('fins');
  const shell = g.color('shell', fin);
  const skin = g.color('body');
  const glow = shadeColor(skin, '#fff3d6', 0.42);
  const pt = (x: number, y: number, z = 0) => g.point(x, y, z, center);
  let head = pt(0.24, 0);
  let tip = pt(-0.387, pulse * 0.07);
  let eye = 0.023;
  if (name === 'seahorse') {
    head = pt(0.064, -0.301);
    const trunk = pt(-0.104, -0.034);
    g.arc('body', 'body', head, pt(-0.292, -0.261), trunk, 0.076, 0.089);
    g.arc('tail', 'tail', trunk, pt(0.064, 0.291), pt(-0.121, 0.351), 0.101, 0.047);
    g.arc('tail', 'tail', pt(-0.121, 0.351), pt(-0.336, 0.314), pt(-0.229, 0.163), 0.047, 0.028);
    g.arc('tail', 'tail', pt(-0.229, 0.163), pt(-0.133, 0.117), pt(-0.166, 0.244), 0.028, 0.011);
    g.panel('body', 'fins', [trunk, pt(-0.313, 0.031 + 0.053 * pulse), pt(-0.138, 0.127)]);
    g.disk('head', 'head', head, 0.102, 0.089);
    g.limb('head', 'head', head, pt(0.26, -0.247), 0.059, 0.023);
    tip = pt(-0.166, 0.244);
  } else if (name === 'starfish' || name === 'scallop') {
    const scallop = name === 'scallop';
    const n = scallop ? 13 : 5;
    for (let j = 0; j < n; j++) {
      const ang = scallop ? j * 0.172 - 1.032 : (j * tau) / n;
      const arm = move(center, Math.sin(ang) * 0.418 * size, -Math.cos(ang) * 0.418 * size);
      g.limb('body', 'body', center, arm, scallop ? 0.055 : 0.154, scallop ? 0.041 : 0.032, j % 2 === 0 ? skin : glow);
      if (!scallop) for (let i = 1; i < 6; i++) g.disk('body', 'dots', between(center, arm, i / 6), 0.014, 0.014, fin, 0, true);
    }
    head = center;
    eye = 0;
  } else if (name.endsWith('ray')) {
    const amp = field('span') * 0.453;
    for (const d of [-1, 1]) {
      const root = pt(-0.16, 0.019);
      const end = move(center, d * size * amp * 0.631, -d * size * amp * (0.664 + 0.27 * pulse));
      g.panel(d === 1 ? 'near' : 'far', 'fins', [pt(0.277, 0), move(end, -d * 0.1 * size, -0.071 * size), end, root]);
      g.arc('body', 'body', head, move(end, -d * 0.091 * size, -0.098 * size), end, 0.058, 0.008);
      g.disk('body', 'body', move(head, d * 0.068 * size, -0.035 * size), 0.046);
    }
    g.arc('tail', 'tail', pt(-0.031, 0.01), pt(-0.323, 0.14), pt(-0.6, pulse * 0.179), 0.024, 0.004);
    g.disk('body', 'body', pt(0.063, 0), 0.247, 0.104);
    tip = pt(-0.6, pulse * 0.179);
  } else if (name === 'sea turtle') {
    const length = 0.303 * radius;
    for (const d of [-1, 1]) {
      const q = d === g.dir ? 'near' : 'far';
      const fore = pt(0.18, 0.042, 0.093 * d);
      const flipper = pt(0.012, 0.146 + 0.142 * Math.cos(phase + d), 0.263 * d);
      g.arc(q, 'legs', fore, pt(0.24, 0.225 + 0.089 * pulse, 0.171 * d), flipper, 0.063, 0.021);
      g.limb(q, 'legs', pt(-0.182, 0.011), pt(-0.331, 0.108 * pulse, 0.122 * d), 0.055, 0.021);
    }
    g.limb('body', 'body', pt(0.131, 0.019), pt(0.384, -0.011), 0.068, 0.074);
    g.disk('body', 'belly', center, length, 0.129);
    g.disk('body', 'shell', pt(0, -0.049), length, 0.156, shell);
    for (let i = -2; i < 3; i++) {
      const spot = pt(i * 0.103, -0.082 + i * i * 0.012);
      g.disk('body', 'shell', spot, 0.044, 0.067, shadeColor(skin, '#abb253', 0.41), 0.18 * i, true);
    }
    head = pt(0.371, -0.033);
  } else if (/squid|octopus|cuttlefish|jellyfish/.test(name)) {
    const jelly = name === 'jellyfish';
    const octopus = name === 'octopus';
    head = pt(0.026, -0.094);
    const w = (jelly ? 0.312 : octopus ? 0.207 : 0.142) * radius;
    for (let j = 0; j < 8; j++) {
      const u = (j - 3.5) / 3.5;
      const go = Math.sin(phase - u * 3.1) * 0.084;
      const root = move(center, u * w * size * 0.71, 0);
      const mid = move(root, go * size, 0.177 * size);
      const end = move(root, (0.164 * u - 0.36 * go) * size, (0.394 + Math.cos(j * 4.5) * 0.056) * size);
      const curl = move(end, (u * 0.097 + go) * size, -0.083 * size);
      const r = jelly ? 0.015 : octopus ? 0.049 : 0.028;
      const tone = j % 2 ? skin : shadeColor(skin, fin, 0.354);
      g.arc('near', 'body', root, move(root, go * 1.633 * size, 0.096 * size), mid, r, r * 0.77, tone);
      g.arc('near', 'body', mid, move(mid, -2 * go * size, 0.18 * size), end, r * 0.78, r * 0.34, tone);
      g.arc('near', 'body', end, move(end, go * size, 0.034 * size), curl, r * 0.35, 0.004, tone);
      if (j === 7) tip = curl;
    }
    g.disk('head', 'body', head, w * (1 + 0.061 * pulse), jelly ? 0.166 : octopus ? 0.241 : 0.324);
    if (jelly) {
      eye = 0;
      for (let i = -2; i < 3; i++) {
        const a = move(head, i * size * 0.111, 0.104 * size);
        g.disk('head', 'rim', a, 0.077, 0.058, glow);
      }
    }
  } else {
    const crab = name.includes('crab') || name === 'fiddler';
    const shrimp = /shrimp|prawn/.test(name);
    const r = crab ? 0.253 : 0.133;
    for (const d of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const start = move(center, d * size * 0.124, (i - 1) * 0.041 * size);
        const knee = move(start, d * size * (0.179 - 0.032 * i), (0.052 * i - 0.068) * size);
        const foot = move(knee, d * size * 0.047, (0.099 + 0.031 * Math.sin(phase + i * 1.61 + d)) * size);
        g.limb('near', 'legs', start, knee, 0.021, 0.016, fin);
        g.limb('near', 'legs', knee, foot, 0.019, 0.006, fin);
      }
      if (!shrimp) {
        const claw = move(center, d * 0.329 * size, (-0.194 + pulse * 0.039) * size);
        g.limb('near', 'body', center, claw, 0.042, 0.038);
        g.disk('near', 'body', claw, 0.091, 0.079);
        g.panel('near', 'body', [
          move(claw, -0.078 * size, 0),
          move(claw, -0.036 * size, -0.129 * size),
          claw,
          move(claw, 0.075 * size, -0.111 * size),
          move(claw, 0.082 * size, 0),
        ]);
      }
    }
    if (!crab)
      for (let i = 5; i >= 0; i--)
        g.disk('tail', 'body', pt(-0.059 * i, -0.051 + 0.014 * i * i), 0.123 - i * 0.013, 0.102 - i * 0.009, i % 2 ? skin : glow);
    g.disk('body', 'body', center, r, 0.153 * radius);
    if (name === 'hermit crab') g.disk('body', 'shell', pt(-0.173, -0.091), 0.203, 0.206, '#a68767');
    head = move(center, 0, -0.144 * size);
  }
  const h = g.handle('head', head);
  if (eye) {
    for (const d of [-1, 1]) {
      if (d === -1 && /ray|turtle|seahorse/.test(name)) continue;
      const at = move(h, d * size * (/turtle|ray|seahorse/.test(name) ? 0.011 : 0.064), -eye * size * 0.64);
      g.eye(at, eye * field('eyes'), d === 1 ? 'L' : 'R');
    }
  }
  p.crown = move(h, 0, -size * 0.07);
  p.nose = g.point(0.086, 0, 0, h);
  p.mouth = move(p.nose, 0, size * 0.022);
  p.chin = move(p.mouth, 0, size * 0.024);
  p.collar = between(h, center, 0.41);
  p.belly = move(center, 0, 0.083 * size);
  p.croup = p.hips!;
  p.back = move(center, 0, -0.098 * size);
  p.withers = p.back;
  p.tail = g.handle('tailTip', tip);
}
