/**
 * Theme panel: 10 built-in themes, saved custom themes (with "Use for new Docs"), page background & palette colors,
 * and per-style typography controls with "Update {style} to match" and reset actions.
 */
import {
  BUILT_IN_THEMES,
  type BuiltInTheme,
  DEVICE_FONT_KEYS,
  type DocFont,
  type DocTheme,
  PAGE_BACKGROUNDS,
  type ThemeColorKey,
  type ThemeStyleKey,
  type ThemeStyleSpec,
  type ThemeWeight,
  WEB_FONTS,
  exportMarkColors,
  resolveDocTheme,
} from '@openartifactsai/docs-core';
import { Button, cn, isComposingKey } from '@openartifactsai/ui';
import { Check, Plus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useDisplay } from '../app/store.ts';
import { currentView } from '../editor/format.ts';
import { fontCss } from '../editor/schema.ts';
import { fontName } from '../page/font-lists.ts';
import { ensureWebFontLoaded } from '../page/web-fonts.ts';
import {
  MAX_CUSTOM_THEMES,
  applyDocTheme,
  deleteCustomTheme,
  saveCustomTheme,
  setDefaultNewDocTheme,
  updateCustomTheme,
  useDarkMode,
  useThemeUi,
} from './store.ts';

type ThemeSection = 'presets' | 'colors' | 'styles';

const COLOR_ROWS: ReadonlyArray<{ key: ThemeColorKey; label: string }> = [
  { key: 'text', label: 'Text' },
  { key: 'muted', label: 'Muted text' },
  { key: 'accent', label: 'Accent' },
  { key: 'header', label: 'Table header' },
  { key: 'lines', label: 'Lines' },
  { key: 'surface', label: 'Surface' },
];

const STYLE_LABELS: Record<ThemeStyleKey, string> = {
  title: 'Title',
  subtitle: 'Subtitle',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  h4: 'Heading 4',
  h5: 'Heading 5',
  h6: 'Heading 6',
  body: 'Body',
  quote: 'Quote',
  caption: 'Caption',
  code: 'Code',
};

const WEIGHT_OPTIONS: ReadonlyArray<{ value: ThemeWeight; label: string }> = [
  { value: 400, label: 'Regular' },
  { value: 500, label: 'Medium' },
  { value: 600, label: 'Semibold' },
  { value: 700, label: 'Bold' },
];

const FONT_OPTIONS: ReadonlyArray<{ value: DocFont; label: string }> = [
  { value: 'serif', label: 'Serif (Default)' },
  { value: 'sans', label: 'Sans (Default)' },
  { value: 'mono', label: 'Mono (Default)' },
  ...DEVICE_FONT_KEYS.map(key => ({ value: key as DocFont, label: fontName(key) })),
  ...WEB_FONTS.map(font => ({ value: font.slug as DocFont, label: `${font.name} (${font.category})` })),
];

function StyleNumber({ label, value, min, max, step, onCommit }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (value: number) => void;
}): ReactNode {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      aria-label={label}
      value={draft ?? value}
      min={min}
      max={max}
      step={step}
      onChange={event => setDraft(event.currentTarget.value)}
      onKeyDown={event => {
        if (isComposingKey(event.nativeEvent) || (event.key !== 'Escape' && event.key !== 'Enter')) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') event.currentTarget.value = String(value);
        event.currentTarget.blur();
      }}
      onBlur={event => {
        const next = event.currentTarget.valueAsNumber;
        setDraft(null);
        if (next !== value && next >= min && next <= max) onCommit(next);
      }}
      className="h-7 min-w-0 rounded-[6px] border border-chrome-line bg-chrome-field px-2 text-[12px] text-chrome-fg"
    />
  );
}

export function ThemePanel(): ReactNode {
  const display = useDisplay();
  const dark = useDarkMode();
  const customThemes = useThemeUi(state => state.customThemes);
  const defaultThemeId = useThemeUi(state => state.defaultThemeId);
  const [section, setSection] = useState<ThemeSection>('presets');
  const [savingName, setSavingName] = useState('');
  const [showSave, setShowSave] = useState(false);
  const [activeStyle, setActiveStyle] = useState<ThemeStyleKey>('h1');
  const [showMoreStyles, setShowMoreStyles] = useState(false);

  const rawTheme = display.theme;
  const resolved = resolveDocTheme(rawTheme, dark);
  const savedTheme = customThemes.find(item => item.id === resolved.id);
  const preset = BUILT_IN_THEMES.find(item => item.id === resolved.id);
  const edited = savedTheme
    ? JSON.stringify(savedTheme) !== JSON.stringify(rawTheme)
    : !!(rawTheme?.colors || rawTheme?.dark || rawTheme?.styles);

  const pickBuiltIn = (preset: BuiltInTheme) => {
    if (preset.id === 'original') {
      void applyDocTheme(null, 'Theme changed to Original');
      return;
    }
    ensureWebFontLoaded(preset.headingFont);
    ensureWebFontLoaded(preset.textFont);
    void applyDocTheme({ id: preset.id, name: preset.name }, `Theme changed to ${preset.name}`);
  };

  const updateColor = (key: ThemeColorKey, value: string) => {
    const base: DocTheme = rawTheme ? { ...rawTheme } : { id: resolved.id, name: resolved.name };
    const slot = dark ? 'dark' : 'colors';
    void applyDocTheme({ ...base, [slot]: { ...(base[slot] ?? {}), [key]: value } }, `Theme ${key} color updated`);
  };

  const updateStyle = (key: ThemeStyleKey, patch: Partial<ThemeStyleSpec>) => {
    if (patch.font) ensureWebFontLoaded(patch.font);
    const base: DocTheme = rawTheme ? { ...rawTheme } : { id: resolved.id, name: resolved.name };
    const nextSpec: ThemeStyleSpec = { ...(base.styles?.[key] ?? {}), ...patch };
    void applyDocTheme({ ...base, styles: { ...(base.styles ?? {}), [key]: nextSpec } }, `${STYLE_LABELS[key]} style updated`);
  };

  const resetStyle = (key: ThemeStyleKey) => {
    if (!rawTheme?.styles?.[key]) return;
    const rest = { ...rawTheme.styles };
    delete rest[key];
    void applyDocTheme({ ...rawTheme, styles: Object.keys(rest).length ? rest : undefined }, `Reset to ${STYLE_LABELS[key]}`);
  };

  const updateStyleToMatchSelection = (key: ThemeStyleKey) => {
    const view = currentView();
    if (!view) return;
    const { $from } = view.state.selection;
    const marks = view.state.storedMarks ?? $from.marks();
    const patch: Partial<ThemeStyleSpec> = {};
    for (const mark of marks) {
      if (mark.type.name === 'bold') patch.weight = 700;
      if (mark.type.name === 'italic') patch.italic = true;
      if (mark.type.name === 'textColor') {
        const ink = exportMarkColors({ textColor: mark.attrs.color }, false, rawTheme).color;
        if (ink) patch.color = `#${ink}`;
      }
      if (mark.type.name === 'fontFamily' && typeof mark.attrs.font === 'string') patch.font = mark.attrs.font;
      if (mark.type.name === 'fontSize' && typeof mark.attrs.size === 'string') {
        const pt = Number(mark.attrs.size);
        if (Number.isFinite(pt)) patch.size = Math.round(pt * 1.333 * 10) / 10;
      }
    }
    if (typeof $from.parent.attrs.lineSpacing === 'number') {
      patch.line = Math.round(($from.parent.attrs.lineSpacing / 100) * 100) / 100;
    }
    const size = patch.size ?? resolved.styles[key]?.size ?? 16;
    const { spaceBefore, spaceAfter } = $from.parent.attrs;
    if (typeof spaceBefore === 'number') patch.before = spaceBefore * 4 / (size * 3);
    if (typeof spaceAfter === 'number') patch.after = spaceAfter * 4 / (size * 3);
    if (!Object.keys(patch).length) return;
    updateStyle(key, patch);
  };

  const resetColors = () => {
    if (!rawTheme) return;
    const { colors: _c, dark: _d, ...rest } = rawTheme;
    void applyDocTheme(rest.id === 'original' && !rest.styles ? null : rest, 'Theme colors reset');
  };

  const handleSaveCustom = () => {
    const saved = saveCustomTheme(savingName || `${resolved.name} copy`, rawTheme ?? { id: resolved.id });
    if (saved) {
      void applyDocTheme(saved);
      setSavingName('');
      setShowSave(false);
    }
  };

  const primaryStyles: ThemeStyleKey[] = ['h1', 'h2', 'h3', 'body'];
  const extraStyles: ThemeStyleKey[] = ['title', 'subtitle', 'h4', 'h5', 'h6', 'quote', 'caption', 'code'];
  const currentSpec = resolved.styles[activeStyle] ?? {};

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 text-[13px]" data-testid="doc-theme-panel">
      <div className="flex gap-1 rounded-[10px] bg-chrome-hover p-0.5" role="tablist" aria-label="Theme sections">
        {([
          ['presets', 'Themes'],
          ['colors', 'Colors'],
          ['styles', 'Typography'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={section === key}
            onClick={() => setSection(key)}
            className={cn(
              'flex-1 rounded-[8px] px-2 py-1 text-[12px] font-medium transition-colors',
              section === key ? 'bg-chrome text-chrome-fg shadow-xs' : 'text-chrome-muted hover:text-chrome-fg',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {section === 'presets' ? (
        <>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Built-in themes">
            {BUILT_IN_THEMES.map(preset => {
              const selected = resolved.id === preset.id;
              const palette = dark ? preset.dark : preset.colors;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`theme-card-${preset.id}`}
                  onClick={() => pickBuiltIn(preset)}
                  className={cn(
                    'group relative flex flex-col gap-1.5 rounded-[10px] border p-2.5 text-left transition-all',
                    selected ? 'border-chrome-accent ring-1 ring-chrome-accent' : 'border-chrome-line hover:border-chrome-muted',
                  )}
                  style={{ background: palette.background, color: palette.text }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[14px] font-semibold leading-tight" style={{ fontFamily: fontCss(preset.headingFont) }}>
                      Aa
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="size-2.5 rounded-full ring-1 ring-black/10" style={{ background: palette.accent }} />
                      <span className="size-2.5 rounded-full ring-1 ring-black/10" style={{ background: palette.header }} />
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[12px] font-medium">{preset.name}</span>
                    {selected ? <Check className="size-3.5 shrink-0" style={{ color: palette.accent }} /> : null}
                  </div>
                </button>
              );
            })}
          </div>

          {!savedTheme && !preset ? (
            <span className="text-xs text-chrome-muted">{resolved.name} &middot; Not in your themes</span>
          ) : edited ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-chrome-line pt-2.5">
              <span className="w-full truncate text-xs text-chrome-muted">{resolved.name} &middot; Edited in this Doc</span>
              <Button size="sm" variant="secondary" onClick={() => {
                if (savedTheme) void applyDocTheme(savedTheme);
                else if (preset) pickBuiltIn(preset);
              }}>
                Undo this Doc&rsquo;s edits
              </Button>
              {savedTheme && rawTheme && (
                <Button size="sm" variant="secondary" onClick={() => updateCustomTheme(rawTheme)}>
                  Update from this Doc
                </Button>
              )}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-chrome-line pt-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-chrome-fg">
              <input
                type="checkbox"
                disabled={!savedTheme && !preset}
                checked={defaultThemeId === resolved.id}
                onChange={event => setDefaultNewDocTheme(event.target.checked ? resolved.id : null)}
                className="size-3.5 accent-[var(--doc-accent)]"
              />
              Use for new Docs
            </label>
            <Button size="sm" variant="secondary" disabled={customThemes.length >= MAX_CUSTOM_THEMES} onClick={() => setShowSave(value => !value)}>
              <Plus className="size-3.5" />
              Save as new theme
            </Button>
          </div>

          {showSave ? (
            <div className="flex gap-1.5 rounded-[10px] border border-chrome-line bg-chrome-hover/40 p-2">
              <input
                type="text"
                value={savingName}
                maxLength={80}
                placeholder="Theme name"
                aria-label="Theme name"
                onChange={event => setSavingName(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !isComposingKey(event.nativeEvent)) handleSaveCustom();
                }}
                className="h-7 min-w-0 flex-1 rounded-[6px] bg-chrome-field px-2 text-[12px] text-chrome-fg outline-none ring-1 ring-chrome-line focus:ring-2 focus:ring-chrome-ring"
              />
              <Button size="sm" variant="primary" onClick={handleSaveCustom}>
                Save
              </Button>
            </div>
          ) : null}

          {customThemes.length > 0 ? (
            <div className="flex flex-col gap-1.5 border-t border-chrome-line pt-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wide text-chrome-muted">Your themes</div>
              {customThemes.map(item => {
                const selected = resolved.id === item.id;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5',
                      selected ? 'border-chrome-accent bg-chrome-pressed/40' : 'border-chrome-line',
                    )}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-chrome-fg"
                      onClick={() => void applyDocTheme(item, `Theme changed to ${item.name}`)}
                    >
                      {item.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${item.name}`}
                      onClick={() => deleteCustomTheme(item.id)}
                      className="rounded p-1 text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}

      {section === 'colors' ? (
        <div className="flex flex-col gap-3">
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-chrome-fg">Page background</div>
            <div className="grid grid-cols-4 gap-1.5">
              {PAGE_BACKGROUNDS.map(preset => {
                const swatch = dark ? preset.dark : preset.light;
                const active = resolved.colors.background.toLowerCase() === swatch.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateColor('background', swatch)}
                    className={cn(
                      'flex items-center gap-1.5 rounded-[8px] border px-2 py-1 text-[11px]',
                      active ? 'border-chrome-accent font-medium text-chrome-fg' : 'border-chrome-line text-chrome-muted hover:text-chrome-fg',
                    )}
                  >
                    <span className="size-3.5 shrink-0 rounded-full border border-black/15" style={{ background: swatch }} />
                    <span className="truncate">{preset.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-chrome-line pt-2.5">
            {COLOR_ROWS.map(row => (
              <label key={row.key} className="flex items-center justify-between gap-2 text-[12px]">
                <span className="text-chrome-fg">{row.label}</span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-[11px] uppercase text-chrome-muted">{resolved.colors[row.key]}</span>
                  <input
                    type="color"
                    aria-label={row.label}
                    value={resolved.colors[row.key]}
                    onChange={event => updateColor(row.key, event.target.value)}
                    className="size-6 cursor-pointer rounded border border-chrome-line bg-transparent p-0"
                  />
                </span>
              </label>
            ))}
          </div>

          <Button size="sm" variant="secondary" onClick={resetColors} className="self-start">
            <RotateCcw className="size-3.5" />
            Reset colors
          </Button>
        </div>
      ) : null}

      {section === 'styles' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-1">
            {primaryStyles.map(key => (
              <button
                key={key}
                type="button"
                aria-pressed={activeStyle === key}
                onClick={() => setActiveStyle(key)}
                className={cn(
                  'rounded-[8px] px-2.5 py-1 text-[12px] font-medium',
                  activeStyle === key ? 'bg-chrome-pressed text-chrome-pressed-fg' : 'bg-chrome-hover/60 text-chrome-muted hover:text-chrome-fg',
                )}
              >
                {STYLE_LABELS[key]}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowMoreStyles(value => !value)}
              className="rounded-[8px] px-2 py-1 text-[12px] text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
            >
              {showMoreStyles ? 'Fewer styles' : 'More styles'}
            </button>
          </div>

          {showMoreStyles ? (
            <div className="flex flex-wrap gap-1">
              {extraStyles.map(key => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={activeStyle === key}
                  onClick={() => setActiveStyle(key)}
                  className={cn(
                    'rounded-[8px] px-2 py-1 text-[11px] font-medium',
                    activeStyle === key ? 'bg-chrome-pressed text-chrome-pressed-fg' : 'bg-chrome-hover/50 text-chrome-muted hover:text-chrome-fg',
                  )}
                >
                  {STYLE_LABELS[key]}
                </button>
              ))}
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5 rounded-[10px] border border-chrome-line p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-chrome-fg">{STYLE_LABELS[activeStyle]}</span>
              <button
                type="button"
                onClick={() => resetStyle(activeStyle)}
                className="text-[11px] text-chrome-muted hover:text-chrome-fg"
              >
                {`Reset to ${STYLE_LABELS[activeStyle]}`}
              </button>
            </div>

            <label className="flex flex-col gap-1 text-[12px]">
              <span className="text-chrome-muted">Font</span>
              <select
                aria-label={`${STYLE_LABELS[activeStyle]} font`}
                value={currentSpec.font ?? (activeStyle === 'code' ? 'mono' : activeStyle.startsWith('h') ? 'serif' : 'sans')}
                onChange={event => updateStyle(activeStyle, { font: event.target.value as DocFont })}
                className="h-7 rounded-[6px] border border-chrome-line bg-chrome-field px-2 text-[12px] text-chrome-fg"
              >
                {FONT_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[12px]">
                <span className="text-chrome-muted">Weight</span>
                <select
                  aria-label={`${STYLE_LABELS[activeStyle]} weight`}
                  value={currentSpec.weight ?? 400}
                  onChange={event => updateStyle(activeStyle, { weight: Number(event.target.value) as ThemeWeight })}
                  className="h-7 rounded-[6px] border border-chrome-line bg-chrome-field px-2 text-[12px] text-chrome-fg"
                >
                  {WEIGHT_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[12px]">
                <span className="text-chrome-muted">Size (px)</span>
                <StyleNumber
                  label={`${STYLE_LABELS[activeStyle]} size`}
                  value={currentSpec.size ?? (activeStyle === 'h1' ? 32 : activeStyle === 'h2' ? 22 : activeStyle === 'h3' ? 18 : 16)}
                  min={8} max={96} step={0.5}
                  onCommit={value => updateStyle(activeStyle, { size: value })}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[12px]">
                <span className="text-chrome-muted">Line height</span>
                <StyleNumber
                  label={`${STYLE_LABELS[activeStyle]} line height`}
                  value={currentSpec.line ?? 1.4}
                  min={0.8} max={3} step={0.05}
                  onCommit={value => updateStyle(activeStyle, { line: value })}
                />
              </label>

              <div className="flex items-end gap-1.5 pb-0.5">
                <button
                  type="button"
                  aria-pressed={currentSpec.italic === true}
                  onClick={() => updateStyle(activeStyle, { italic: !currentSpec.italic })}
                  className={cn(
                    'h-7 flex-1 rounded-[6px] border text-[12px] italic',
                    currentSpec.italic ? 'border-chrome-accent bg-chrome-pressed text-chrome-pressed-fg' : 'border-chrome-line text-chrome-fg',
                  )}
                >
                  Italic
                </button>
                <button
                  type="button"
                  aria-pressed={currentSpec.caps === true}
                  onClick={() => updateStyle(activeStyle, { caps: !currentSpec.caps })}
                  className={cn(
                    'h-7 flex-1 rounded-[6px] border text-[11px] uppercase',
                    currentSpec.caps ? 'border-chrome-accent bg-chrome-pressed text-chrome-pressed-fg' : 'border-chrome-line text-chrome-fg',
                  )}
                >
                  Caps
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(['before', 'after', 'letterSpacing'] as const).map(field => {
                const name = field === 'before' ? 'Before' : field === 'after' ? 'After' : 'Letter spacing';
                const letters = field === 'letterSpacing';
                return (
                  <label key={field} className="flex min-w-0 flex-col gap-1 text-[12px]">
                    <span className="text-chrome-muted">{name} (em)</span>
                    <StyleNumber
                      label={`${STYLE_LABELS[activeStyle]} ${name.toLowerCase()}`}
                      value={currentSpec[field] ?? 0}
                      min={letters ? -0.1 : 0} max={letters ? 0.4 : 6} step={letters ? 0.005 : 0.05}
                      onCommit={value => updateStyle(activeStyle, { [field]: value })}
                    />
                  </label>
                );
              })}
              <label className="flex min-w-0 flex-col gap-1 text-[12px]">
                <span className="text-chrome-muted">Color</span>
                <input
                  type="color"
                  aria-label={`${STYLE_LABELS[activeStyle]} color`}
                  value={currentSpec.color ?? resolved.colors.text}
                  onChange={event => updateStyle(activeStyle, { color: event.target.value })}
                  className="h-7 w-full cursor-pointer rounded border border-chrome-line bg-transparent p-0"
                />
              </label>
            </div>

            <Button size="sm" variant="secondary" onClick={() => updateStyleToMatchSelection(activeStyle)} className="mt-1">
              <Sparkles className="size-3.5" />
              {`Update ${STYLE_LABELS[activeStyle]} to match`}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
