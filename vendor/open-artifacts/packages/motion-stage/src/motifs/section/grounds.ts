/** What a chapter stands on: its ground color with a pattern that drifts, or a faint ready-made set. */

import type { Kit } from '../../runtime/kit/index.ts';
import { color, finite, mount, settings, type Animation } from '../stage.ts';
import { isOneOf } from './basics.ts';

export const PATTERNS = ['dots', 'bands', 'discs'] as const;
export type Pattern = (typeof PATTERNS)[number];
export const SETS = ['street', 'counter', 'room', 'hills', 'clouds', 'waves', 'lights'] as const;
export type SetName = (typeof SETS)[number];

const each = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join('');

/** A faint set as SVG on `W` by `H`, painted in `ink`; parts that drift carry `data-drift`. */
function setSvg(name: SetName, W: number, H: number, ink: string): string {
  const floor = H * 0.86;
  const f = `fill:${ink}`;
  const body = ((): string => {
    switch (name) {
      case 'street':
        return each(12, (i) => {
          const w = W / 10;
          const x = i * w - w * 0.5;
          const top = floor - H * (0.22 + ((i * 7) % 5) * 0.05);
          return `<path d="M${x} ${floor}V${top}l${w * 0.5} ${-H * 0.05}l${w * 0.5} ${H * 0.05}V${floor}z" style="${f}"/>` + each(3, (k) => `<rect x="${x + w * (0.18 + k * 0.24)}" y="${top + H * 0.05}" width="${w * 0.14}" height="${H * 0.05}" style="${f}"/>`);
        }) + `<rect x="0" y="${floor}" width="${W}" height="${H - floor}" style="${f}"/>`;
      case 'counter':
        return `<rect x="0" y="${floor - H * 0.16}" width="${W}" height="${H * 0.03}" style="${f}"/><rect x="0" y="${floor - H * 0.13}" width="${W}" height="${H}" style="${f};opacity:.6"/>` +
          each(3, (k) => `<rect x="${W * 0.05}" y="${H * (0.16 + k * 0.16)}" width="${W * 0.9}" height="${H * 0.012}" style="${f}"/>`) +
          each(14, (i) => `<rect x="${W * (0.07 + i * 0.064)}" y="${H * (0.1 + (i % 3) * 0.16)}" width="${W * 0.03}" height="${H * 0.06}" rx="4" style="${f}"/>`);
      case 'room':
        return `<rect x="${W * 0.62}" y="${H * 0.14}" width="${W * 0.26}" height="${H * 0.42}" rx="10" style="fill:none;stroke:${ink};stroke-width:${H * 0.012}"/><path d="M${W * 0.75} ${H * 0.14}V${H * 0.56}M${W * 0.62} ${H * 0.35}H${W * 0.88}" style="stroke:${ink};stroke-width:${H * 0.008}"/>` +
          `<path d="M${W * 0.2} 0V${H * 0.18}" style="stroke:${ink};stroke-width:4"/><path d="M${W * 0.14} ${H * 0.26}l${W * 0.06} ${-H * 0.08}l${W * 0.06} ${H * 0.08}z" style="${f}"/>` +
          `<rect x="0" y="${floor}" width="${W}" height="${H - floor}" style="${f}"/>`;
      case 'hills':
        return each(3, (k) => {
          const y = floor - H * (0.32 - k * 0.1);
          return `<path data-drift="${k + 1}" d="M${-W * 0.2} ${H}V${y}` + each(6, (i) => `q${W * 0.12} ${-H * (0.1 + ((i + k) % 3) * 0.04)} ${W * 0.24} 0`) + `V${H}z" style="${f};opacity:${0.5 + k * 0.25}"/>`;
        });
      case 'clouds':
        return each(6, (i) => {
          const x = ((i * 0.37) % 1) * W;
          const y = H * (0.1 + ((i * 0.23) % 0.6));
          const r = H * (0.05 + (i % 3) * 0.02);
          return `<g data-drift="${1 + (i % 3)}"><ellipse cx="${x}" cy="${y}" rx="${r * 2.4}" ry="${r}" style="${f}"/><circle cx="${x - r * 0.6}" cy="${y - r * 0.5}" r="${r}" style="${f}"/><circle cx="${x + r * 0.7}" cy="${y - r * 0.7}" r="${r * 1.2}" style="${f}"/></g>`;
        });
      case 'waves':
        return each(5, (k) => {
          const y = H * (0.55 + k * 0.09);
          return `<path data-drift="${k + 1}" d="M${-W * 0.2} ${y}` + each(12, () => `q${W * 0.06} ${-H * 0.03} ${W * 0.12} 0`) + `" style="fill:none;stroke:${ink};stroke-width:${H * 0.012};stroke-linecap:round"/>`;
        });
      case 'lights':
        return `<path d="M0 ${H * 0.1}Q${W / 2} ${H * 0.3} ${W} ${H * 0.1}" style="fill:none;stroke:${ink};stroke-width:3"/>` +
          each(14, (i) => {
            const u = (i + 0.5) / 14;
            const y = H * 0.1 + Math.sin(u * Math.PI) * H * 0.1;
            return `<circle data-twinkle="${i}" cx="${u * W}" cy="${y + 12}" r="${H * 0.016}" style="${f}"/>`;
          }) +
          each(10, (i) => `<circle cx="${((i * 0.41) % 1) * W}" cy="${H * (0.4 + ((i * 0.29) % 0.5))}" r="${H * (0.03 + (i % 3) * 0.02)}" style="${f};opacity:.5"/>`);
    }
  })();
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;overflow:visible">${body}</svg>`;
}

export interface Ground {
  el: HTMLElement;
  render(t: number): void;
}

/** The ground of a chapter: `color` with `kind` drifting over it in `ink`, `speed` sizes a second. */
export function movingGround(W: number, H: number, color: string, kind: Pattern | SetName | 'blobs', ink: string, speed = 2): Ground {
  const el = document.createElement('div');
  el.setAttribute('data-motif-ground', kind);
  el.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;background:${color};overflow:hidden`;
  const U = Math.min(W, H);
  const layer = document.createElement('div');
  layer.style.cssText = 'position:absolute;inset:-12%;will-change:transform';
  el.appendChild(layer);
  if (kind === 'dots') {
    const g = U * 0.07;
    layer.style.backgroundImage = `radial-gradient(circle, ${ink} ${(g * 0.12).toFixed(1)}px, transparent ${(g * 0.13).toFixed(1)}px)`;
    layer.style.backgroundSize = `${g.toFixed(1)}px ${g.toFixed(1)}px`;
  } else if (kind === 'bands') {
    const g = U * 0.12;
    layer.style.backgroundImage = `repeating-linear-gradient(-32deg, ${ink} 0 ${(g * 0.36).toFixed(1)}px, transparent ${(g * 0.36).toFixed(1)}px ${g.toFixed(1)}px)`;
  } else if (kind === 'discs') {
    layer.innerHTML = each(6, (i) => {
      const r = U * (0.16 + (i % 3) * 0.09);
      return `<div style="position:absolute;left:${(((i * 0.43) % 1) * 100).toFixed(1)}%;top:${(((i * 0.61) % 1) * 100).toFixed(1)}%;width:${(r * 2).toFixed(1)}px;height:${(r * 2).toFixed(1)}px;margin:${(-r).toFixed(1)}px;border-radius:50%;background:${ink}"></div>`;
    });
  } else if (kind === 'blobs') {
    layer.style.filter = `blur(${U * 0.075}px)`;
    for (let i = 0; i < 5; i++) {
      const patch = document.createElement('div');
      patch.style.cssText = `position:absolute;width:47%;height:66%;left:${(i * 37) % 83 - 12}%;top:${(i * 31) % 61 - 12}%;border-radius:64% 36% 47% 53%`;
      patch.style.backgroundColor = ink;
      layer.append(patch);
    }
  } else {
    layer.style.inset = '0';
    layer.innerHTML = setSvg(kind, W, H, ink);
  }
  const patches = kind === 'blobs' ? [...layer.querySelectorAll('div')] : [];
  const drifting = [...layer.querySelectorAll<SVGElement>('[data-drift]')];
  const twinkling = [...layer.querySelectorAll<SVGElement>('[data-twinkle]')];
  return {
    el,
    render(t) {
      const d = t * speed;
      if (kind === 'dots' || kind === 'bands') layer.style.transform = `translate(${(-(d * 6) % (U * 0.84)).toFixed(1)}px, ${(-(d * 3) % (U * 0.84)).toFixed(1)}px)`;
      else if (kind === 'discs') layer.style.transform = `translate(${(Math.sin(d * 0.2) * U * 0.03).toFixed(1)}px, ${(Math.cos(d * 0.15) * U * 0.03).toFixed(1)}px)`;
      patches.forEach((patch, i) => {
        const phase = d * 0.3 + i * 3;
        patch.style.transform = `translate(${Math.sin(phase) * 25}%,${Math.cos(phase) * 31}%) rotate(${phase}rad)`;
      });
      drifting.forEach((part) => {
        const k = Number(part.getAttribute('data-drift')) || 1;
        part.style.transform = `translateX(${((-d * 4 * k) % (W * 0.24)).toFixed(1)}px)`;
      });
      twinkling.forEach((part, i) => {
        part.style.opacity = (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(d * 1.1 + i * 1.7))).toFixed(3);
      });
    },
  };
}

export function backdrop(kit: Kit, given: unknown): Animation {
  const o = settings(given);
  const kind = isOneOf(SETS, o.kind) || isOneOf(PATTERNS, o.kind) || o.kind === 'blobs' ? o.kind : 'dots';
  const ink = color(o.ink, 'rgb(255 255 255 / 7%)');
  const layer = movingGround(kit.W, kit.H, color(o.color, 'var(--ground, #16201C)'), kind, ink, finite(o.speed, 1));
  if (o.ink2) {
    const second = color(o.ink2, ink);
    for (const node of layer.el.querySelectorAll<SVGElement>('svg > :last-child')) node.style.fill = second;
    for (const patch of layer.el.querySelectorAll<HTMLElement>(':scope > div > div:nth-child(even)')) patch.style.backgroundColor = second;
  }
  const parent = mount(kit, o);
  parent.prepend(layer.el);
  return { ...layer, end: Infinity };
}
