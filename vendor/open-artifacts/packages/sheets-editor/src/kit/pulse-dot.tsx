import { cn } from './cn.ts';

export interface PulseDotProps {
  color?: string;
  animate?: boolean;
  hollow?: boolean;
  className?: string;
}

export function PulseDot({ color = 'var(--ui-fill-accent)', animate = true, hollow = false, className }: PulseDotProps) {
  return (
    <span
      data-ui="Pulse"
      className={cn(
        'block size-1.5 rounded-full',
        animate ? 'motion-safe:animate-pulse' : '',
        hollow ? 'forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText]' : 'forced-colors:!bg-[color:CanvasText]',
        className,
      )}
      style={
        hollow
          ? { boxShadow: `inset 0 0 0 1px ${color}, 0 0 0 0.5px var(--ui-page-bg)` }
          : { background: color, boxShadow: '0 0 0 0.5px var(--ui-page-bg)' }
      }
    />
  );
}
