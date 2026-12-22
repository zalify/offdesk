import { uiText } from '../i18n/locale.ts';
import { BEND_RANGE, INITIAL_BEND, type Bend } from '../lib/line-route.ts';
import { lineElement } from '../lib/line-element.ts';
import { edit } from '../services/commands.ts';
import { PRow, PSection, PSelect, PInput } from './fields.tsx';
import type { ElementContext } from './PropertiesPanel.tsx';

interface RouteProps {
  bend: Bend | null;
  disabled: boolean;
  change(value: Bend | null): void;
}

export function LineRoute({ bend, disabled, change }: RouteProps) {
  return (
    <>
      <PRow label={uiText("Route")}>
        <PSelect aria-label={uiText("Route")} value={bend ? 'curved' : 'straight'} disabled={disabled}
          options={[{ value: 'straight', label: uiText('Straight') }, { value: 'curved', label: uiText('Curved') }]}
          onChange={mode => change(mode === 'curved' ? bend ?? INITIAL_BEND : null)} />
      </PRow>
      {bend && (['bendV', 'bendU'] as const).map(key => {
        const [min, max] = BEND_RANGE[key];
        const label = key === 'bendU' ? uiText('Curve at') : uiText('Curve');
        return (
          <PRow key={key} label={label}>
            <PInput aria-label={label} value={String(Math.round(100 * bend[key]))}
              disabled={disabled} unit="%" numeric min={min} max={max}
              onCommit={text => {
                const value = parseFloat(text);
                if (Number.isFinite(value)) change({ ...bend, [key]: Math.max(min, Math.min(max, value)) / 100 });
              }} />
          </PRow>
        );
      })}
    </>
  );
}

export function PathRoute({ ctx }: { ctx: ElementContext & { dynamic: boolean } }) {
  if (ctx.many) return null;
  const resolved = lineElement(ctx.model, ctx.element);
  if (!resolved) return null;
  const { line, change, locked } = resolved;
  return (
    <PSection title={uiText("Line")}>
      <LineRoute bend={line.bend} disabled={locked || ctx.locked || !!ctx.lockedWhy || ctx.dynamic}
        change={bend => edit(ctx.board, change({ ...line, bend }))} />
    </PSection>
  );
}
