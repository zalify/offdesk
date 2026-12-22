import * as React from 'react';
import { cn } from './cn.ts';
import { Icon, type IconSize } from './icon.tsx';
import { Popover } from './popover.tsx';
import {
  TOOLTIP_DEFAULT_DELAY,
  TOOLTIP_PADDING_CLASSES,
  TOOLTIP_SURFACE_CLASSES,
  TOOLTIP_WRAP_CLASSES,
  type TooltipSide,
} from './tooltip.tsx';

export interface InfoTipProps {
  content: React.ReactNode;
  'aria-label': string;
  side?: TooltipSide;
  size?: IconSize;
  onOpenChange?: (isOpen: boolean) => void;
}

/** A small info button whose note opens on hover or press, in a popover that stays while it is read. */
export function InfoTip({ content, 'aria-label': label, side = 'top', size = 'sm', onOpenChange }: InfoTipProps): React.ReactElement {
  return (
    <Popover.Root onOpenChange={(isOpen) => onOpenChange?.(isOpen)}>
      <Popover.Trigger
        type="button"
        aria-label={label}
        openOnHover
        delay={TOOLTIP_DEFAULT_DELAY}
        className="inline-flex shrink-0 items-center justify-center rounded-full text-secondary outline-none hover:text-primary focus-visible:shadow-focus"
      >
        <Icon name="Info" size={size} />
      </Popover.Trigger>
      <Popover.Popup
        aria-label={label}
        side={side}
        sideOffset={6}
        padding="none"
        scrollFade={false}
        className={cn(TOOLTIP_SURFACE_CLASSES, TOOLTIP_WRAP_CLASSES, TOOLTIP_PADDING_CLASSES)}
      >
        {content}
      </Popover.Popup>
    </Popover.Root>
  );
}
