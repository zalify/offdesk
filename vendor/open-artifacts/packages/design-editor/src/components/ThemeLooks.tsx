/**
 * The top of the Theme tab: the look of the artboards in reach (a theme of
 * an installed design system, or their original colors) and their colors
 * by role, each row editing every use of its color.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Popover } from '@base-ui/react/popover';
import { Check, ChevronDown } from 'lucide-react';
import { useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ColorPicker, cn, type ColorSwatch } from '@openartifactsai/ui';
import { Tip } from '@openartifactsai/editor-kit/react';
import { useDocument } from '../state/document.ts';
import { useDesignSystems } from '../services/design-systems.ts';
import { MIXED, changeThemeColor, pickThemeLook, useThemeTab, type ThemeTab } from '../services/theme.ts';
import { UNHELD } from '../lib/theme/apply.ts';
import { isDark, mix, over } from '../lib/theme/color.ts';
import { ORIGINAL_LOOK, withRole, type ColorRole, type Look, type LookFamily, type LookTheme } from '../lib/theme/look.ts';
import { isContrastRow, rowLabel, rowTitle, type ColorRow } from '../lib/theme/rows.ts';
import type { InstalledSystem } from '../lib/design-systems.ts';
import { PNote, PSection } from './fields.tsx';

/** A theme's colors as its card and strips paint them. */
interface Paint {
  ground: string;
  ink: string;
  accent: string;
  surface: string;
  muted: string;
}

interface ThemeCard {
  /** The theme's id; `''` for the original look. */
  id: string;
  name: string;
  paint: Paint;
}

interface LookOption {
  /** {@link ORIGINAL_LOOK}, or the system's namespace. */
  key: string;
  title: string;
  /** Its typefaces, heading first (`Inter · Source Serif`). */
  faces: string;
  /** Its heading type, for its title. */
  heading: CSSProperties;
  themes: ThemeCard[];
}

const GENERIC_NAMES: Record<LookFamily['generic'], string> = { sans: uiText('Sans-serif'), serif: uiText('Serif'), mono: uiText('Monospace') };
const GENERIC_FACES = ['system-ui', 'sans-serif', 'serif', 'monospace'];

/** A family as people know it: its name, or what kind of face it is when it names none. */
function faceName(family: LookFamily | undefined): string | undefined {
  if (!family) return undefined;
  const name = family.name.toLowerCase();
  const generic = name === '' || name.startsWith('ui-') || name.startsWith('-apple-') || GENERIC_FACES.includes(name);
  return generic ? GENERIC_NAMES[family.generic] : family.name;
}

function facesOf(look: Look): string {
  const names = [faceName(look.style.families.heading), faceName(look.style.families.body)].filter((name): name is string => name !== undefined);
  return [...new Set(names)].join(' · ');
}

function headingOf(look: Look): CSSProperties {
  const style = look.style.ladder.h1 ?? look.style.headings[0];
  const stack = look.style.families.heading?.stack;
  return {
    ...(stack ? { fontFamily: stack } : {}),
    ...(style ? { fontWeight: style.fontWeight, fontStyle: style.italic ? 'italic' : 'normal', letterSpacing: `${Math.round((style.letterSpacing / style.fontSize) * 1000) / 1000}em` } : {}),
  };
}

/** Colors by role, with stand-ins for the ones a look doesn't give; `dark` picks the stand-ins. */
function paintOf(colors: Partial<Record<'background' | 'text' | 'accent' | 'surface' | 'muted', string>>, dark: boolean, onGround: (color: string, ground: string) => string): Paint {
  const ground = onGround(colors.background ?? (dark ? '#141414' : '#ffffff'), dark ? '#000000' : '#ffffff');
  const on = (color: string | undefined): string | undefined => (color === undefined ? undefined : onGround(color, ground));
  const ink = on(colors.text) ?? (dark ? '#ffffff' : '#141414');
  return { ground, ink, accent: on(colors.accent) ?? ink, surface: on(colors.surface) ?? mix(ground, ink, 0.06), muted: on(colors.muted) ?? mix(ink, ground, 0.4) };
}

function themePaint(theme: LookTheme): Paint {
  const first = (role: ColorRole): string | undefined => [...withRole(theme, role)].sort((a, b) => a.rank - b.rank)[0]?.value;
  return paintOf({ background: first('background'), text: first('text'), accent: first('accent'), surface: first('surface'), muted: first('muted') }, theme.dark, over);
}

function lookOptions(tab: ThemeTab): LookOption[] {
  const options: LookOption[] = [];
  if (tab.boards > 0 && (tab.hasOriginal || tab.look === ORIGINAL_LOOK)) {
    const first = (role: ColorRole): string | undefined => (tab.look === ORIGINAL_LOOK ? tab.rows.find((row) => row.role === role && row.nth === 1)?.value : undefined);
    const background = first('background');
    const paint = paintOf({ background, text: first('text'), accent: first('accent'), surface: first('surface'), muted: first('muted') }, background !== undefined && isDark(background), (color) => color);
    options.push({ key: ORIGINAL_LOOK, title: uiText('Original look'), faces: '', heading: {}, themes: [{ id: '', name: '', paint }] });
  }
  for (const look of tab.looks) {
    options.push({ key: look.key, title: look.title, faces: facesOf(look), heading: headingOf(look), themes: look.style.themes.map((theme) => ({ id: theme.id, name: theme.name, paint: themePaint(theme) })) });
  }
  return options;
}

/** A small artboard in a look's colors. */
function LookCard({ paint, title, heading }: { paint: Paint; title: string; heading: CSSProperties }) {
  return (
    <span aria-hidden="true" className="flex aspect-video w-full flex-col justify-center gap-[6%] rounded-[8px] px-[10%] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: paint.ground }}>
      <span className="block h-[3px] w-[18%] rounded-full" style={{ background: paint.accent }} />
      <span className="truncate text-[13px] leading-4" style={{ color: paint.ink, ...heading }}>
        {title}
      </span>
      <span className="block h-[3px] w-[70%] rounded-full opacity-60" style={{ background: paint.muted }} />
      <span className="block h-[3px] w-[48%] rounded-full opacity-60" style={{ background: paint.muted }} />
    </span>
  );
}

/** A row of swatches, six at most; `+n` for the rest. */
function Strip({ colors, max = 6 }: { colors: string[]; max?: number }) {
  const rest = colors.length - max;
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center gap-0.5">
      {colors.slice(0, max).map((color, index) => (
        <i key={index} className="block size-3 rounded-[3px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: color }} />
      ))}
      {rest > 0 ? <span className="pl-1 text-[11px] tabular-nums text-chrome-muted">+{rest}</span> : null}
    </span>
  );
}

/** The tile an arrow key moves to: the nearest one that way, keeping to the row when moving sideways. */
function tileToward(group: HTMLElement, from: HTMLElement, key: string): HTMLElement | undefined {
  const way = ({ ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] } as Record<string, [number, number]>)[key];
  if (!way) return undefined;
  const centre = (element: Element): [number, number] => {
    const box = element.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  };
  const [x, y] = centre(from);
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  for (const tile of group.querySelectorAll<HTMLElement>('[data-look-tile]')) {
    const [tx, ty] = centre(tile);
    const ahead = (tx - x) * way[0] + (ty - y) * way[1];
    const aside = Math.abs((tx - x) * way[1]) + Math.abs((ty - y) * way[0]);
    if (ahead <= 1 || (way[0] !== 0 && aside >= 8)) continue;
    const score = ahead + 2 * aside;
    if (score < bestScore) {
      bestScore = score;
      best = tile;
    }
  }
  return best;
}

function LookPicker({ tab, options, disabledReason }: { tab: ThemeTab; options: LookOption[]; disabledReason?: string }) {
  const [open, setOpen] = useState(false);
  const touched = useRef(false);
  const readOnly = useDocument((s) => s.readOnly);
  const reasonId = useId();
  const hintId = useId();
  const current = tab.look === MIXED || tab.look === UNHELD ? undefined : options.find((option) => option.key === tab.look);
  const picked = tab.theme === MIXED ? undefined : current?.themes.find((card) => card.id === tab.theme);
  const shown = picked ?? current?.themes[0];
  const placeholder = tab.look === MIXED || tab.theme === MIXED ? uiText('Mixed') : uiText('None');
  const label = current && current.themes.length > 1 ? uiFormat`Design system: ${current.title}, ${picked?.name ?? placeholder}` : uiFormat`Design system: ${current ? current.title : placeholder}`;
  const blocked = disabledReason !== undefined;
  const pressed = (option: LookOption, card: ThemeCard): boolean => option === current && (card === picked || option.themes.length < 2);
  const anyPressed = options.some((option) => option.themes.some((card) => pressed(option, card)));
  const face: ReactNode = (
    <>
      {shown ? (
        <span
          aria-hidden="true"
          className="relative flex h-9 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[6px] text-[15px] leading-none shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]"
          style={{ background: shown.paint.ground, color: shown.paint.ink }}
        >
          <span style={current?.heading}>{uiText("Aa")}</span>
          <i className="absolute bottom-1 right-1 block size-1.5 rounded-full" style={{ background: shown.paint.accent }} />
        </span>
      ) : (
        <span aria-hidden="true" className="h-9 w-12 shrink-0 rounded-[6px] border border-dashed border-chrome-sep" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        {current && shown ? (
          <>
            <span className="truncate text-[13px] text-chrome-fg">{current.title}</span>
            <span className="truncate text-[12px] text-chrome-muted">{current.themes.length < 2 ? current.faces : picked ? shown.name : placeholder}</span>
          </>
        ) : (
          <span className="truncate text-[13px] text-chrome-muted">{placeholder}</span>
        )}
      </span>
      {shown ? <Strip colors={[shown.paint.surface, shown.paint.muted, shown.paint.accent, shown.paint.ink]} /> : null}
      <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-chrome-muted', blocked && 'invisible')} />
    </>
  );
  const triggerClass =
    'mx-3 flex w-[calc(100%-1.5rem)] items-center gap-2.5 rounded-[10px] px-1.5 py-1.5 text-left shadow-[inset_0_0_0_1px_var(--color-chrome-sep)] outline-none focus-visible:outline-2 focus-visible:outline-chrome-accent';
  if (blocked || readOnly) {
    const button = (
      <button type="button" aria-label={label} aria-disabled="true" aria-describedby={blocked ? reasonId : undefined} className={cn(triggerClass, 'cursor-default')}>
        {blocked ? (
          <span id={reasonId} hidden>
            {disabledReason}
          </span>
        ) : null}
        {face}
      </button>
    );
    return blocked ? (
      <Tip label={disabledReason} side="left">
        {button}
      </Tip>
    ) : (
      button
    );
  }
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.key.startsWith('Arrow') || !(event.target instanceof HTMLElement)) return;
    event.preventDefault();
    tileToward(event.currentTarget, event.target, event.key)?.focus();
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <button type="button" aria-label={label} className={cn(triggerClass, 'hover:bg-chrome-hover data-[popup-open]:bg-chrome-hover')}>
            {face}
          </button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner side="left" align="start" sideOffset={8} collisionPadding={8} className="z-[1000]">
          <Popover.Popup aria-label={uiText("Design system")} className="max-h-[min(32rem,70vh)] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto rounded-[12px] bg-chrome p-3 text-chrome-fg shadow-chrome-popup outline-none">
            <span id={hintId} hidden>
              {uiText("Arrow keys move between looks.")}
            </span>
            <div role="group" aria-label={uiText("Design system and theme")} aria-describedby={hintId} onKeyDown={moveFocus} className="flex flex-col gap-3">
              {options.map((option, index) => (
                <div key={option.key} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-[13px] text-chrome-fg">{option.title}</span>
                    <span className="min-w-0 flex-1 truncate text-right text-[12px] text-chrome-muted">{option.faces}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                    {option.themes.map((card) => {
                      const on = pressed(option, card);
                      const tabStop = anyPressed ? on : index === 0 && card === option.themes[0];
                      return (
                        <button
                          key={card.id}
                          type="button"
                          data-look-tile=""
                          tabIndex={tabStop ? 0 : -1}
                          aria-label={option.themes.length > 1 ? `${option.title}, ${card.name}` : option.title}
                          aria-pressed={on}
                          className="group flex min-w-0 flex-col gap-1 rounded-[10px] text-left outline-none"
                          onPointerDown={(event) => {
                            touched.current = event.pointerType === 'touch';
                          }}
                          onClick={(event) => {
                            if (!on) pickThemeLook(option.key, card.id || undefined);
                            // A tap keeps the gallery open, to try the next look.
                            if (event.detail === 0 || !touched.current) setOpen(false);
                          }}
                        >
                          <span className={cn('relative block rounded-[10px] p-0.5 group-focus-visible:outline-2 group-focus-visible:outline-chrome-accent', on && 'shadow-[0_0_0_2px_var(--color-chrome-accent)]')}>
                            <LookCard paint={card.paint} title={option.title} heading={option.heading} />
                            {on ? (
                              <span className="absolute right-1.5 top-1.5 flex size-4 items-center justify-center rounded-full bg-chrome-accent text-white">
                                <Check className="size-3" strokeWidth={3} />
                              </span>
                            ) : null}
                          </span>
                          {card.name ? <span className="truncate px-0.5 text-[12px] text-chrome-muted">{card.name}</span> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function scopeTitle(tab: ThemeTab): string {
  const n = tab.boards;
  if (tab.alone && n > 0) return uiText('This artboard');
  if (tab.selected) return n === 1 ? uiText('1 selected artboard') : uiFormat`${n} selected artboards`;
  if (n === 0) return uiText('No artboards on this page');
  if (n === 1) return uiText('This page\u2019s artboard');
  return uiFormat`All ${n} artboards on this page`;
}

function disabledReasonOf(tab: ThemeTab, options: LookOption[], systems: readonly InstalledSystem[]): string | undefined {
  if (tab.boards === 0) return uiText('No artboards on this page.');
  const only = options[0];
  if (options.length > 1 || (only !== undefined && (only.themes.length > 1 || tab.look !== only.key))) return undefined;
  return systems.length === 0 ? uiText('This canvas has no design system. Ask the agent to add one.') : uiText('This canvas has one design system. Ask the agent to add another.');
}

/** Says which of a look's typefaces show only where an artboard loads them. */
function typefacesNote(fonts: readonly string[]): string {
  const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(fonts);
  return fonts.length === 1
    ? uiFormat`${list} shows only on artboards that load it; elsewhere a similar font is used. Ask the agent to load it.`
    : uiFormat`${list} show only on artboards that load them; elsewhere a similar font is used. Ask the agent to load them.`;
}

/** The look of the artboards in reach, with a way to pick another; `extra` goes under it (the system's link and copy state). */
export function LookSection({ extra }: { extra?: (system: InstalledSystem | undefined) => ReactNode }) {
  const tab = useThemeTab();
  const systems = useDesignSystems((s) => s.systems);
  const options = useMemo(() => lookOptions(tab), [tab]);
  const system = systems.find((each) => each.namespace === tab.look) ?? (systems.length === 1 ? systems[0] : undefined);
  const shipped = tab.looks.find((look) => look.key === tab.look)?.shipped ?? [];
  return (
    <>
      <PSection title={scopeTitle(tab)}>
        <LookPicker tab={tab} options={options} disabledReason={disabledReasonOf(tab, options, systems)} />
        {extra?.(system)}
      </PSection>
      {shipped.length ? (
        <div className="mx-3 mb-2 rounded-[8px] bg-chrome-hover px-2.5 py-2 text-[12px] leading-[17px] text-chrome-fg" data-theme-typefaces="">
          {typefacesNote(shipped)}
        </div>
      ) : null}
    </>
  );
}

function ThemeColorRow({ row, swatches, disabled }: { row: ColorRow; swatches: ColorSwatch[]; disabled: boolean }) {
  const label = rowLabel(row);
  const contrastId = useId();
  const ordered = useMemo(() => {
    const index = row.token ? swatches.findIndex((swatch) => swatch.name === row.token && swatch.value.toLowerCase() === row.value) : -1;
    return index > 0 ? [swatches[index]!, ...swatches.slice(0, index), ...swatches.slice(index + 1)] : swatches;
  }, [swatches, row.token, row.value]);
  // A color some swatch has shows as that swatch's name (its own token's first); any other as its hex.
  const named = ordered.find((swatch) => swatch.value.toLowerCase() === row.value);
  const uses = row.uses === 1 ? uiText('1 use') : uiFormat`${row.uses} uses`;
  const boards = row.boards === 1 ? uiText('1 artboard') : uiFormat`${row.boards} artboards`;
  const title = uiFormat`${rowTitle(row)}: ${uses} on ${boards}`;
  const contrast = isContrastRow(row);
  return (
    <div className="grid min-h-8 grid-cols-[88px_minmax(0,1fr)] items-center gap-x-2 py-px pl-3 pr-2" title={title}>
      <span className="truncate text-[12px] text-chrome-muted">{label}</span>
      {contrast ? (
        <span id={contrastId} hidden>
          {uiText("In contrast areas")}
        </span>
      ) : null}
      <ColorPicker
        aria-label={label}
        {...(contrast ? { 'aria-describedby': contrastId } : {})}
        value={named ? named.value : row.value.toUpperCase()}
        swatches={ordered}
        disabled={disabled}
        onChange={(next) => {
          const hex = normalizeHex(next);
          if (hex && hex !== row.value) changeThemeColor(row, hex);
        }}
      />
    </div>
  );
}

function normalizeHex(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(text)) return text.endsWith('ff') && text.length === 9 ? text.slice(0, 7) : text;
  if (/^#[0-9a-f]{3}$/.test(text)) return '#' + [...text.slice(1)].map((c) => c + c).join('');
  return null;
}

const SECTIONS_KEY = 'theme-sections:design';

/** Theme-tab sections the person opened; all start closed, and stay as left across visits. */
function useOpenSection(name: string): [boolean, () => void] {
  const [open, setOpen] = useState<string[]>(() => {
    try {
      const list: unknown = JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '[]');
      return Array.isArray(list) ? list.filter((each): each is string => typeof each === 'string').slice(0, 16) : [];
    } catch {
      return [];
    }
  });
  const toggle = () => {
    const next = open.includes(name) ? open.filter((each) => each !== name) : [...open, name];
    setOpen(next);
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
    } catch {
      // Remembered for this visit only.
    }
  };
  return [open.includes(name), toggle];
}

const count = (n: number, one: string, many: string): string => (n === 1 ? one : many).replace('{n}', String(n));

/** The colors of the artboards in reach, by role. */
export function ColorsSection() {
  const tab = useThemeTab();
  const systems = useDesignSystems((s) => s.systems);
  const readOnly = useDocument((s) => s.readOnly);
  const [open, toggle] = useOpenSection('colors');
  const swatches = useMemo<ColorSwatch[]>(() => systems.flatMap((system) => system.colors.map((color) => ({ name: color.name, value: color.value, group: system.title }))), [systems]);
  const notes = [
    tab.more > 0
      ? tab.boards > 1
        ? count(tab.more, '{n} more color. Select fewer artboards to see them.', '{n} more colors. Select fewer artboards to see them.')
        : count(tab.more, '{n} more color not listed.', '{n} more colors not listed.')
      : '',
    tab.unread > 0 ? count(tab.unread, '{n} artboard is too large for this tab.', '{n} artboards are too large for this tab.') : '',
    tab.colorful > 0
      ? count(
          tab.colorful,
          '{n} artboard has more than 512 different colors, too many for this tab. Ask the agent to restyle it instead.',
          '{n} artboards have more than 512 different colors, too many for this tab. Ask the agent to restyle them instead.',
        )
      : '',
  ].filter(Boolean);
  const plain = tab.rows.filter((row) => !isContrastRow(row));
  const contrast = tab.rows.filter(isContrastRow);
  return (
    <>
      {tab.rows.length ? (
        <PSection
          title={uiText("Colors")}
          action={
            <button
              type="button"
              aria-expanded={open}
              aria-label={open ? uiText('Collapse Colors') : uiText('Expand Colors')}
              onClick={toggle}
              className="flex h-6 items-center gap-1.5 rounded-[6px] px-1 text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
            >
              {open ? null : <Strip colors={plain.map((row) => row.value)} />}
              <ChevronDown aria-hidden="true" className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
            </button>
          }
        >
          {open ? (
            <>
              {plain.map((row) => (
                <ThemeColorRow key={row.id} row={row} swatches={swatches} disabled={readOnly} />
              ))}
              {contrast.length ? (
                <div role="group" aria-label={uiText("Contrast areas")}>
                  <div className="px-3 pb-0.5 pt-2 text-[12px] font-medium text-chrome-muted">{uiText("Contrast areas")}</div>
                  {contrast.map((row) => (
                    <ThemeColorRow key={row.id} row={row} swatches={swatches} disabled={readOnly} />
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </PSection>
      ) : null}
      {notes.length ? <PNote className={tab.rows.length ? 'pt-0' : undefined}>{notes.join(' ')}</PNote> : null}
    </>
  );
}
