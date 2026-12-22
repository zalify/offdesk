import type { TransitionDetails } from '@openartifactsai/slides-core';

/** Also embedded in offline presentations. Keep all runtime dependencies local. */
export function slideEffect(
  kind: string, details: TransitionDetails | undefined, from: HTMLElement, to: HTMLElement,
  direction: number, width: number, height: number, duration: number,
): Animation[] {
  const effect = { duration, easing: 'cubic-bezier(0.33,0.01,0.2,1)' };
  const incoming = (frames: Keyframe[]) => to.animate(frames, effect);
  const outgoing = (frames: Keyframe[]) => from.animate(frames, { ...effect, fill: 'forwards' });
  const side = details?.from;
  const dx = (side === 'top' || side === 'bottom' ? 0 : side === 'left' ? -1 : 1) * direction * width;
  const dy = (side === 'top' ? -1 : side === 'bottom' ? 1 : 0) * direction * height;
  const rest = { transform: 'translate(0, 0)' };
  const enter = { transform: `translate(${dx}px, ${dy}px)` };
  const leave = { transform: `translate(${-dx}px, ${-dy}px)` };
  const reveal = (start: string, end = 'inset(0 0 0 0)') => [incoming([{ clipPath: start }, { clipPath: end }])];
  switch (kind) {
    case 'push': return [outgoing([rest, leave]), incoming([enter, rest])];
    case 'cover': return [incoming([enter, rest])];
    case 'uncover': return [outgoing([{ ...rest, zIndex: 3 }, { ...leave, zIndex: 3 }])];
    case 'wipe':
      if (dy !== 0) return reveal(dy < 0 ? 'inset(0 0 100% 0)' : 'inset(100% 0 0 0)');
      return reveal((side ? dx : -dx) < 0 ? 'inset(0 100% 0 0)' : 'inset(0 0 0 100%)');
    case 'split':
      return details?.inward
        ? reveal('polygon(0 0,0 0,0 100%,100% 100%,100% 0,100% 0,100% 100%,0 100%)',
          'polygon(0 0,50% 0,50% 100%,50% 100%,50% 0,100% 0,100% 100%,0 100%)')
        : reveal('inset(0 50% 0 50%)');
    case 'box': return reveal('inset(50% 50% 50% 50%)');
    case 'diamond': return reveal('polygon(50% 50%,50% 50%,50% 50%,50% 50%)', 'polygon(50% -50%,150% 50%,50% 150%,-50% 50%)');
    case 'circle': return reveal('circle(0% at 50% 50%)', 'circle(75% at 50% 50%)');
    case 'clock': {
      const sweep = Array.from({ length: 33 }, (_, step) => {
        const arc = Array.from({ length: 33 }, (_point, n) => {
          const angle = direction * Math.min(n, step) * Math.PI / 16;
          return `${50 + Math.sin(angle) * 76}% ${50 - Math.cos(angle) * 76}%`;
        });
        return { clipPath: 'polygon(50% 50%,' + arc.join(',') + ')' };
      });
      return [incoming(sweep)];
    }
    case 'blinds': {
      const slats = (opening: number) => 'polygon(' + Array.from({ length: 10 }, (_, n) => {
        const y = n * 10;
        return `0 ${y}%,100% ${y}%,100% ${y + opening}%,0 ${y + opening}%`;
      }).join(',') + ')';
      return reveal(slats(0), slats(10));
    }
    case 'cube': {
      const turn = (angle: number) => `perspective(1600px) rotateY(${angle}deg)`;
      return [
        outgoing([{ transform: turn(0), opacity: 1 }, { transform: turn(-direction * 75), opacity: 0 }]),
        incoming([{ transform: turn(direction * 75), opacity: 0 }, { transform: turn(0), opacity: 1 }]),
      ];
    }
    case 'zoom': return [incoming([{ transform: 'scale(.8)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }])];
    case 'black': return [
      outgoing([{ opacity: 1 }, { opacity: 0, offset: .45 }, { opacity: 0 }]),
      incoming([{ opacity: 0 }, { opacity: 0, offset: .5 }, { opacity: 1 }]),
    ];
    default: return [incoming([{ opacity: 0 }, { opacity: 1 }])];
  }
}
