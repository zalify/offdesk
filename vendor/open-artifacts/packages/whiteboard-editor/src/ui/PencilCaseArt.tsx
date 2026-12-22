/**
 * The pens standing in the drawing tools' case, drawn upright with the tip
 * at the top, and the nib previews of the Size choices. A pen's tip (or
 * body) takes its color; the tip grows with its size step.
 */

import { memo, useId, useInsertionEffect, useState, type CSSProperties } from 'react';
import type { PenSlot, SizeStep } from '../lib/pen-kit.ts';
import { distinctInks, drainKeyframes, MAX_INK_COATS } from '../lib/pen-coats.ts';

/** The art's box, case units. */
export const PEN_ART = { w: 40, h: 100 } as const;

/** How much of its widest a tip is at each step. */
const TIP_GROWTH: Readonly<Record<SizeStep, number>> = { 0: 0.3, 1: 0.62, 2: 1 };

const BODY = 'var(--wb-pen-body)';
const BAND = 'var(--wb-pen-band)';
const EDGE = 'var(--wb-pen-edge)';
const METAL = 'var(--wb-pen-metal)';
const WOOD = 'var(--wb-pen-wood)';
const RUBBER = 'var(--wb-pen-rubber)';

/** A number for path data. */
function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** The ids of one picture's light: the round of a barrel, and of a metal part. */
interface Light {
  round: string;
  metal: string;
}

/**
 * A part of a pen: its color, then the light across it, so a barrel reads
 * as round (a bright stripe left of its middle, falling off to a shadow on
 * the right) and metal reads as polished.
 */
function Outlined({ d, fill, light, shine = 'round' }: { d: string; fill: string; light?: Light; shine?: 'round' | 'metal' | 'none' }) {
  return (
    <>
      <path d={d} style={{ fill }} stroke={EDGE} strokeWidth={0.7} strokeLinejoin="round" />
      {light && shine !== 'none' ? <path d={d} fill={`url(#${shine === 'metal' ? light.metal : light.round})`} stroke="none" data-wb-light="" /> : null}
    </>
  );
}

/** The light the pictures share: across a barrel, and sharper across metal. */
function LightDefs({ light }: { light: Light }) {
  return (
    <defs>
      <linearGradient id={light.round} x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor="#000" stopOpacity={0.1} />
        <stop offset="0.22" stopColor="#fff" stopOpacity={0.5} />
        <stop offset="0.38" stopColor="#fff" stopOpacity={0.08} />
        <stop offset="0.72" stopColor="#000" stopOpacity={0.06} />
        <stop offset="1" stopColor="#000" stopOpacity={0.26} />
      </linearGradient>
      <linearGradient id={light.metal} x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor="#000" stopOpacity={0.3} />
        <stop offset="0.3" stopColor="#fff" stopOpacity={0.75} />
        <stop offset="0.45" stopColor="#000" stopOpacity={0.05} />
        <stop offset="0.7" stopColor="#fff" stopOpacity={0.3} />
        <stop offset="1" stopColor="#000" stopOpacity={0.35} />
      </linearGradient>
    </defs>
  );
}

/** One pen's picture. */
export const PenArt = memo(function PenArt({ slot, ink, size, rubs }: { slot: PenSlot; ink: string; size: SizeStep; rubs: boolean }) {
  const grow = TIP_GROWTH[size];
  const id = useId().replace(/:/g, '');
  const light: Light = { round: `wb-round-${id}`, metal: `wb-metal-${id}` };
  return (
    <svg aria-hidden="true" className="wb-case-art" viewBox={`0 0 ${String(PEN_ART.w)} ${String(PEN_ART.h)}`}>
      <LightDefs light={light} />
      {slot === 'pen' ? <FinePen ink={ink} grow={grow} light={light} /> : null}
      {slot === 'pencil' ? <Crayon ink={ink} grow={grow} light={light} /> : null}
      {slot === 'marker' || slot === 'highlighter' ? <Marker ink={ink} grow={grow} light={light} /> : null}
      {slot === 'watercolor' ? <Brush ink={ink} grow={grow} light={light} /> : null}
      {slot === 'eraser' ? <EraserBlock grow={grow} rubs={rubs} light={light} /> : null}
    </svg>
  );
});

function FinePen({ ink, grow, light }: { ink: string; grow: number; light: Light }) {
  const half = 0.8 + 1.6 * grow;
  return (
    <>
      <Outlined d="M13 30h14v66a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3z" fill={BODY} light={light} />
      <Outlined d="M13 30h14v11H13z" fill={BAND} light={light} />
      <Outlined d={`M13 30L${n(20 - half - 1.5)} 12h${n(2 * half + 3)}L27 30z`} fill={METAL} light={light} shine="metal" />
      <Outlined d={`M${n(20 - half)} 12L${n(20 - half * 0.6)} 4h${n(half * 1.2)}L${n(20 + half)} 12z`} fill={ink} light={light} />
      <Outlined d="M24.5 46h1.6v28h-1.6z" fill={METAL} light={light} shine="metal" />
    </>
  );
}

function Crayon({ ink, grow, light }: { ink: string; grow: number; light: Light }) {
  const top = 9 - 4 * grow;
  const flat = 1.5 + 4.5 * grow;
  return (
    <>
      <Outlined d={`M11 26Q12 ${n(top + 8)} ${n(20 - flat)} ${n(top)}h${n(2 * flat)}Q28 ${n(top + 8)} 29 26z`} fill={ink} light={light} />
      <Outlined d="M11 26h18v71a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2z" fill={ink} light={light} />
      <rect x={11} y={38} width={18} height={50} style={{ fill: BODY }} opacity={0.88} />
      <path d="M11 38h18v50H11z" fill={`url(#${light.round})`} data-wb-light="" />
      <path d="M11 44h18M11 82h18" stroke={ink} strokeWidth={2} />
      <path d="M15 52v22M20 52v22M25 52v22" stroke={EDGE} strokeOpacity={0.25} strokeWidth={0.6} />
    </>
  );
}

function Marker({ ink, grow, light }: { ink: string; grow: number; light: Light }) {
  const reach = 4 + 6 * grow;
  return (
    <>
      <Outlined d="M9 34h22v60a5 5 0 0 1-5 5H14a5 5 0 0 1-5-5z" fill={BODY} light={light} />
      <Outlined d="M9 34h22v9H9z" fill={ink} light={light} />
      <Outlined d="M13 34l2-12h10l2 12z" fill={BAND} light={light} />
      <Outlined d={`M16 22v${n(-reach)}l8 ${n(-3 - reach * 0.4)}V22z`} fill={ink} light={light} />
    </>
  );
}

function Brush({ ink, grow, light }: { ink: string; grow: number; light: Light }) {
  const spread = 2.4 + 3.2 * grow;
  return (
    <>
      <Outlined d="M17 44h6l1.5 52a3 3 0 0 1-3 3h-3a3 3 0 0 1-3-3z" fill={WOOD} light={light} />
      <Outlined d="M16 44l1-16h6l1 16z" fill={METAL} light={light} shine="metal" />
      <path d="M17 34h6M17 39h6" stroke={EDGE} strokeOpacity={0.35} strokeWidth={0.6} />
      <g className="wb-brush-hair">
        <Outlined d={`M17 28C${n(20 - spread)} 20 ${n(20 - spread * 0.4)} 10 20 3C${n(20 + spread * 0.4)} 10 ${n(20 + spread)} 20 23 28z`} fill={ink} light={light} />
      </g>
    </>
  );
}

function EraserBlock({ grow, rubs, light }: { grow: number; rubs: boolean; light: Light }) {
  const top = 16 - 8 * grow;
  return (
    <>
      <Outlined d={`M11 ${n(top + 4)}a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4V40H11z`} fill={RUBBER} light={light} />
      {rubs ? null : <rect x={8} y={top - 3} width={24} height={44 - top} rx={6} fill="none" stroke={EDGE} strokeWidth={0.9} strokeDasharray="2.5 2" />}
      <Outlined d="M10 36h20v60a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3z" fill={BAND} light={light} />
      <path d="M10 46h20M10 50h20" stroke={EDGE} strokeOpacity={0.3} strokeWidth={0.6} />
    </>
  );
}

/** Puts the drain's keyframes on the page once. */
function addDrainStyle(): void {
  if (document.getElementById('wb-pen-drain') !== null) return;
  const style = document.createElement('style');
  style.id = 'wb-pen-drain';
  style.textContent = drainKeyframes('wb-pen-drain');
  document.head.append(style);
}

/** A color a pen had, still showing while the new one soaks up from the tip down. */
interface Coat {
  ink: string;
  turn: number;
}

/**
 * A pen whose color changes dips into the new ink: it sinks and rises
 * while the old color drains away up its body, wave edge first. At most
 * {@link MAX_INK_COATS} old colors show at once; the eraser has none.
 */
export const DippingPenArt = memo(function DippingPenArt(props: { slot: PenSlot; ink: string; size: SizeStep; rubs: boolean }) {
  useInsertionEffect(addDrainStyle, []);
  const [{ ink, turn, coats }, setState] = useState<{ ink: string; turn: number; coats: readonly Coat[] }>({ ink: props.ink, turn: 0, coats: [] });
  if (ink !== props.ink) {
    const dips = props.slot !== 'eraser' && coats.length < MAX_INK_COATS && distinctInks(ink, props.ink);
    setState(dips ? { ink: props.ink, turn: turn + 1, coats: [{ ink, turn }, ...coats] } : { ink: props.ink, turn, coats });
  }
  return (
    <span className="wb-pen-dip" data-dips={coats.length > 0 ? '' : undefined}>
      <PenArt {...props} />
      {coats.map((coat) => (
        <span key={coat.turn} className="wb-pen-coat"
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setState((state) => ({ ...state, coats: state.coats.filter((each) => each.turn !== coat.turn) }));
          }}>
          <PenArt {...props} ink={coat.ink} />
        </span>
      ))}
    </span>
  );
});

/** Nib sizes of the Size choices, px: a round tip, a marker's chisel, the eraser's ring. */
const NIB_PX = { dot: [6, 10, 15], chisel: [10, 13, 16], ring: [7, 11, 15] } as const;

/** A Size choice's picture: the tip the step lays down, in the pen's color. */
export function NibPreview({ slot, step, paint }: { slot: PenSlot; step: SizeStep; paint: string }) {
  let style: CSSProperties;
  if (slot === 'eraser') style = { width: NIB_PX.ring[step], height: NIB_PX.ring[step], border: '1.25px solid currentColor' };
  else if (slot === 'marker' || slot === 'highlighter') style = { width: 6, height: NIB_PX.chisel[step], borderRadius: 2, rotate: '12deg', background: paint };
  else style = { width: NIB_PX.dot[step], height: NIB_PX.dot[step], background: paint };
  return <span aria-hidden="true" className="wb-case-nib" style={style} />;
}
