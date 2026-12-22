/**
 * "Any color": a button opening a color picker above it. What is picked is
 * only a draft (the button shows it) until the picker closes, when a
 * `#rrggbb` draft is taken. The picker takes the focus when opened from the
 * keyboard, not with the pointer.
 */

import { useRef, useState } from 'react';
import { ColorPickerPanel } from '@openartifactsai/ui';
import { HEX_COLOR_PATTERN, isCustomInkColor, type HexColor } from '@openartifactsai/whiteboard-core';
import { ColorChip } from './ColorPopover.tsx';
import { ChromePopover, ToolButton } from './chrome.tsx';

/** The button's face while nothing is picked: every hue around. */
const ALL_HUES = 'conic-gradient(#f0524a,#f5c542,#4fb96a,#3fa9f5,#8b62e8,#f0524a)';

/** A button opening a picker that starts at `value` and gives `onPick` the color left in it. */
export function AnyColor({ label, value, onPick }: { label: string; value: string; onPick: (hex: HexColor) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const latest = useRef<string | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const take = (next: string) => {
    const hex = next.toLowerCase().slice(0, 7);
    if (!HEX_COLOR_PATTERN.test(hex)) return;
    latest.current = hex;
    setDraft(hex);
  };
  return (
    <span className="relative inline-flex">
      <ChromePopover
        open={open}
        onOpenChange={(next) => {
          if (next) return setOpen(true);
          const typing = document.activeElement;
          if (typing instanceof HTMLInputElement && panel.current?.contains(typing)) typing.blur();
          const picked = latest.current;
          latest.current = undefined;
          if (picked !== undefined && isCustomInkColor(picked)) onPick(picked);
          setOpen(false);
          setDraft(undefined);
        }}
        side="top"
        align="center"
        label={label}
        className="w-60 p-0"
        initialFocus={(openedBy) => (openedBy === 'keyboard' ? null : false)}
        trigger={<ToolButton size="lg" label={label} icon={<ColorChip paint={draft ?? ALL_HUES} />} />}
      >
        <div ref={panel}>
          <ColorPickerPanel value={draft ?? value} format="hex" alpha={false} recent={false} onChange={take} onCommit={take} className="w-full p-2" />
        </div>
      </ChromePopover>
    </span>
  );
}
