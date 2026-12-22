import { cn } from './cn.ts';

const DOT_DELAYS_MS = [0, 200, 400] as const;

/** Three pulsing dots, shown while someone is typing. Their color is `--ui-alpha-7`, which a caller may set. */
export function DotsIndicator({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('inline-flex size-4 items-center justify-center gap-0.5 px-0.5 leading-none', className)}>
      {DOT_DELAYS_MS.map((delayMs) => (
        <span
          key={delayMs}
          className="size-[3px] rounded-full bg-[var(--ui-alpha-7,currentColor)] opacity-30 motion-safe:animate-pulse"
          style={{ animationDelay: `${delayMs}ms` }}
        />
      ))}
    </span>
  );
}
