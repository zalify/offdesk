import * as React from 'react';
import { cn } from './cn.ts';
import { Collapsible } from './collapsible.tsx';
import { Icon } from './icon.tsx';
import { PropertyRow, PropertySection } from './property.tsx';
import type { PropertyRowProps, PropertySectionProps } from './property.tsx';

type StyleWithLabelWidth = React.CSSProperties & Record<'--cmp-property-label-width', number>;

export interface FoldingPropertySectionProps extends PropertySectionProps {
  /** The title opens and shuts the rows under it. */
  collapsible?: boolean;
  open?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  /** How wide the label column of the rows is, in pixels at the base text size. */
  labelWidth?: number;
}

/** A property section whose title may fold its rows away, and whose rows may have a label column of their own width. */
export const FoldingPropertySection = React.forwardRef<HTMLElement, FoldingPropertySectionProps>(function FoldingPropertySection(
  { collapsible = false, open = true, onOpenChange, labelWidth, title, style, children, ...props },
  ref,
) {
  let styleWithLabelWidth: StyleWithLabelWidth | undefined =
    labelWidth === undefined ? undefined : { ...style, '--cmp-property-label-width': labelWidth };
  let sectionStyle = styleWithLabelWidth ?? style;
  if (!collapsible) return <PropertySection ref={ref} {...props} style={sectionStyle} title={title}>{children}</PropertySection>;
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(isOpen: boolean) => onOpenChange?.(isOpen)}
      render={
        <PropertySection
          ref={ref}
          {...props}
          style={sectionStyle}
          title={
            <Collapsible.Trigger className="flex w-full min-w-0 items-center gap-xs text-start">
              <span className="min-w-0 flex-1 truncate">{title}</span>
              <Icon name="CaretDown" size="sm" className={cn('shrink-0 text-muted transition-transform duration-fast', !open && '-rotate-90')} />
            </Collapsible.Trigger>
          }
        />
      }
    >
      <Collapsible.Panel>{children}</Collapsible.Panel>
    </Collapsible.Root>
  );
});

export interface WrappingPropertyRowProps extends PropertyRowProps {
  /** The label wraps onto more lines instead of being cut short. */
  labelWrap?: boolean;
}

/** A property row whose label may wrap. */
export const WrappingPropertyRow = React.forwardRef<HTMLDivElement, WrappingPropertyRowProps>(function WrappingPropertyRow(
  { labelWrap = false, className, ...props },
  ref,
) {
  return <PropertyRow ref={ref} {...props} className={cn(labelWrap && '[&_label]:whitespace-normal [&_label]:[text-overflow:clip]', className)} />;
});
