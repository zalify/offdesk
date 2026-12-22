/**
 * The Text section of the properties panel, in the order of the reference
 * editor: Text style, Font, Weight, Size, Spacing (line height and letter
 * spacing), Color (a color, gradient or picture, with its contrast), then
 * the optional Emphasis, List and Case rows its "+" adds, Align, and Resize
 * (what happens when the text outgrows its box).
 *
 * Inherited values are shown as they render (read off the stage), so an
 * unset field still says what is in effect; a row's reset button clears the
 * element's own value.
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Check, ChevronDown, Plus, Strikethrough, Underline } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  formatBackground,
  isTextual,
  nodeAt,
  samePath,
  parseBackground,
  changeList, textSubject,
  type Background,
  type FitMode,
  type SlideNode,
  type TextNode,
} from '@openartifactsai/slides-core';
import { cn } from '@openartifactsai/ui';
import { ChromeMenu, ChromeMenuItem } from '@openartifactsai/editor-kit/react';
import { useDeck } from '../../state/deck.ts';
import { useView } from '../../state/view.ts';
import { useDesignSystems } from '../../services/design-systems.ts';
import { updateSelection } from '../../services/commands.ts';
import {
  faceStack,
  firstFamily,
  GENERIC_CHOICES,
  googleFace,
  GOOGLE_FONTS,
  googleFont,
  loadMenuFonts,
  parseVariantKey,
  variantChoices,
  variantKey,
  variantLabel,
  WEB_SAFE_FONTS,
  type FontVariant,
} from '../../lib/fonts.ts';
import { ColorRow, useColorGroups } from './ColorField.tsx';
import { fillKindOf, fillKindOptions, fillPreview, ImageFillEditor, startGradient, type FillKind } from './Fills.tsx';
import { GradientEditor } from './GradientEditor.tsx';
import { LetterSpacingIcon, LineHeightIcon, TypeScaleIcon } from './icons.tsx';
import { FIELD, IconButton, NumberInput, Row, Section, Segmented, SelectInput, TextInput, type Option } from './kit.tsx';
import { useResolvedText, type ResolvedText } from './resolve.ts';
import { sizeChoices } from '../../lib/text-keys.ts';
import { canCarryFace, commitCss, commitFontFamily, contrastFor, FACE_LIMIT_REASON, patchTarget, pxOf, sharedStyle, useTextStyleMenu, type Target } from './shared.tsx';

const ALIGNS = [
  ['left', uiText('Left'), AlignLeft],
  ['center', uiText('Center'), AlignCenter],
  ['right', uiText('Right'), AlignRight],
  ['justify', uiText('Justify'), AlignJustify],
] as const;

const CASES: Option<string>[] = [
  { value: 'none', label: uiText('None') },
  { value: 'uppercase', label: uiText('Uppercase') },
  { value: 'lowercase', label: uiText('Lowercase') },
  { value: 'capitalize', label: uiText('Capitalize') },
];

const FITS: Option<FitMode>[] = [
  { value: 'shrink', label: uiText('Shrink text to fit') },
  { value: 'none', label: uiText('Don\u2019t resize text') },
  { value: 'grow', label: uiText('Grow box to fit text') },
];

const RESIZE_TIP = uiText('What happens when the text outgrows its box: shrink the text, leave it as it is, or grow the box.');

/** Rows the "+" adds. */
type Extra = 'emphasis' | 'list' | 'case';

/** True when the node has text this section styles. */
function hasText(node: SlideNode): boolean {
  return isTextual(node) || node.kind === 'table';
}

/** Normalizes a weight value to a number. */
function weightOf(value: string | undefined): number | null {
  if (!value) return null;
  if (value === 'bold') return 700;
  if (value === 'normal') return 400;
  return /^\d{3}$/.test(value) ? Number(value) : null;
}

/** Text styling of the selected text elements. */
export function TextSection({ target }: { target: Target }): ReactNode {
  const label = target.nodes.some((n) => n.kind === 'shape' && n.label);
  if (label) target = { ...target, nodes: target.nodes.map(textSubject) };
  const isSlide = target.nodes.length === 0;
  const allText = !isSlide && target.nodes.every((n) => n.kind === 'text');
  const styleMenu = useTextStyleMenu(allText ? (target.nodes as TextNode[]) : null);
  const resolved = useResolvedText(isSlide ? [] : target.paths);
  const selectionKey = target.paths.map((p) => p.join('.')).join('|');
  const [extras, setExtras] = useState<ReadonlySet<Extra>>(new Set());
  useEffect(() => setExtras(new Set()), [selectionKey]);
  if (!isSlide && !target.nodes.every(hasText)) return null;

  const size = sharedStyle(target, 'font-size');
  const shownSize = size.mixed ? null : (pxOf(size.value) ?? resolved?.size ?? null);
  const lineHeight = sharedStyle(target, 'line-height');
  const spacing = sharedStyle(target, 'letter-spacing');
  const transform = sharedStyle(target, 'text-transform');
  const decoration = sharedStyle(target, 'text-decoration');
  const align = sharedStyle(target, 'text-align');
  const vAlign = sharedStyle(target, 'align-content');
  const vAlignValue = vAlign.mixed
    ? null
    : vAlign.value === 'center'
      ? 'center'
      : vAlign.value === 'end' || vAlign.value === 'flex-end'
        ? 'end'
        : 'start';
  const line = decoration.mixed ? null : /line-through/.test(decoration.value ?? '') ? 'line-through' : /underline/.test(decoration.value ?? '') ? 'underline' : null;
  const canList = !isSlide && target.nodes.every((n) => n.kind === 'text' || n.kind === 'list');
  const listKind = canList ? (target.nodes.every((n) => n.kind === 'list' && n.tag === 'ul') ? 'ul' : target.nodes.every((n) => n.kind === 'list' && n.tag === 'ol') ? 'ol' : target.nodes.every((n) => n.kind === 'text') ? 'none' : null) : null;
  const canFit = !isSlide;
  const fits = target.nodes.map((n) => n.fit ?? 'shrink');
  const fit = fits.every((f) => f === fits[0]) ? (fits[0] ?? 'shrink') : null;

  const showEmphasis = !isSlide && (extras.has('emphasis') || decoration.mixed || line !== null);
  const showList = canList && (extras.has('list') || target.nodes.some((n) => n.kind === 'list'));
  const showCase = extras.has('case') || transform.mixed || Boolean(transform.value && transform.value !== 'none');
  const add = (extra: Extra): void => setExtras(new Set([...extras, extra]));

  const n = target.nodes.length;
  const title = n > 1 ? uiFormat`${n} Text` : uiText('Text');
  const menu = (
    <ChromeMenu
      align="end"
      tip={{ label: uiText('Add to Text') }}
      trigger={
        <button type="button" aria-label={uiText('Add to Text')} className="flex size-6 items-center justify-center rounded-[6px] text-chrome-secondary outline-none hover:bg-chrome-hover hover:text-chrome-fg focus-visible:ring-2 focus-visible:ring-chrome-accent">
          <Plus className="size-4" strokeWidth={1.5} />
        </button>
      }
    >
      {!isSlide ? (
        <ChromeMenuItem disabled={showEmphasis} onSelect={() => add('emphasis')}>
          {uiText('Emphasis')}
        </ChromeMenuItem>
      ) : null}
      {canList ? (
        <ChromeMenuItem disabled={showList} onSelect={() => add('list')}>
          {uiText('List')}
        </ChromeMenuItem>
      ) : null}
      <ChromeMenuItem disabled={showCase} onSelect={() => add('case')}>
        {uiText('Case')}
      </ChromeMenuItem>
    </ChromeMenu>
  );

  const spacingSet = Boolean(lineHeight.value || spacing.value);
  const letterValue = spacing.mixed || !spacing.value ? null : spacing.value.endsWith('em') ? Math.round(Number.parseFloat(spacing.value) * (resolved?.size ?? 16) * 10) / 10 : pxOf(spacing.value);

  return (
    <Section title={title} actions={menu}>
      {allText ? (
        <Row label={uiText('Text style')}>
          <SelectInput
            aria-label={uiText('Text style')}
            icon={<TypeScaleIcon />}
            value={styleMenu.value}
            placeholder={styleMenu.mixed ? uiText('Mixed') : uiText('Custom')}
            options={styleMenu.options.map((o) => ({ value: o.value, label: o.label, hint: o.hint, group: o.group, style: o.style }))}
            valueStyle={{}}
            onChange={styleMenu.apply}
          />
        </Row>
      ) : null}
      <FontRow target={target} resolved={resolved} isSlide={isSlide} />
      <WeightRow target={target} resolved={resolved} />
      <Row label={uiText('Size')} onReset={size.value && !size.mixed ? () => commitCss(target, 'font-size', '', uiText('Font size')) : undefined}>
        <NumberInput
          aria-label={uiText('Font size')}
          value={size.mixed ? null : pxOf(size.value)}
          unit="px"
          min={8}
          max={1000}
          placeholder={size.mixed ? uiText('Mixed') : resolved ? String(resolved.size) : uiText('Auto')}
          inherited={!size.mixed}
          onCommit={(v) => commitCss(target, 'font-size', v === null ? '' : `${v}px`, uiText('Font size'))}
        />
        <ChromeMenu
          tip={{ label: uiText('Common sizes') }}
          trigger={
            <button type="button" tabIndex={-1} aria-label={uiText('Common sizes')} className="flex h-7 w-5 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-chrome-hover">
              <ChevronDown className="size-4" strokeWidth={1.5} />
            </button>
          }
        >
          {sizeChoices([shownSize ?? undefined], 8, 1000).map((n) => (
            <ChromeMenuItem key={n} checked={n === shownSize} onSelect={() => n !== shownSize && commitCss(target, 'font-size', `${n}px`, uiText('Font size'))}>
              <span className="tabular-nums">{new Intl.NumberFormat().format(n)}</span>
            </ChromeMenuItem>
          ))}
        </ChromeMenu>
      </Row>
      <Row
        label={uiText('Spacing')}
        tip={uiText('Line height \u00b7 Letter spacing')}
        resetLabel={uiText('Reset Spacing')}
        onReset={spacingSet ? () => patchTarget(target, uiText('Spacing'), { 'line-height': undefined, 'letter-spacing': undefined }) : undefined}
      >
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
          <NumberInput
            aria-label={uiText('Line height')}
            title={uiText('Line height')}
            label={<LineHeightIcon />}
            value={lineHeight.mixed || !lineHeight.value ? null : Number.parseFloat(lineHeight.value)}
            step={0.05}
            min={0.5}
            max={4}
            steppers={false}
            placeholder={lineHeight.mixed ? uiText('Mixed') : resolved?.lineHeight != null ? String(resolved.lineHeight) : uiText('Auto')}
            inherited={!lineHeight.mixed}
            onCommit={(v) => commitCss(target, 'line-height', v === null ? '' : String(v), uiText('Line height'))}
          />
          <NumberInput
            aria-label={uiText('Letter spacing')}
            title={uiText('Letter spacing (px)')}
            unit="px"
            label={<LetterSpacingIcon />}
            value={letterValue}
            step={0.5}
            min={-24}
            max={32}
            steppers={false}
            placeholder={spacing.mixed ? uiText('Mixed') : String(resolved?.letterSpacing ?? 0)}
            inherited={!spacing.mixed}
            onCommit={(v) => commitCss(target, 'letter-spacing', v === null || v === 0 ? '' : `${v}px`, uiText('Letter spacing'))}
          />
        </div>
      </Row>
      <TextColorRow target={target} resolved={resolved} />
      {showEmphasis ? (
        <Row label={uiText('Emphasis')} onReset={line ? () => commitCss(target, 'text-decoration', '', uiText('Emphasis')) : undefined}>
          <IconButton label={uiText('Underline')} icon={<Underline />} active={line === 'underline'} onClick={() => commitCss(target, 'text-decoration', line === 'underline' ? '' : 'underline', uiText('Underline'))} />
          <IconButton label={uiText('Strikethrough')} icon={<Strikethrough />} active={line === 'line-through'} onClick={() => commitCss(target, 'text-decoration', line === 'line-through' ? '' : 'line-through', uiText('Strikethrough'))} />
        </Row>
      ) : null}
      {showList ? (
        <Row label={uiText('List')}>
          <Segmented<'none' | 'ul' | 'ol'>
            aria-label={uiText('List')}
            value={listKind}
            options={[
              { value: 'none', label: uiText('None') },
              { value: 'ul', label: uiText('Bulleted') },
              { value: 'ol', label: uiText('Numbered') },
            ]}
            onChange={(kind) => updateSelection(uiText('List'), (node) => changeList(node, kind === 'none' ? null : kind))}
          />
        </Row>
      ) : null}
      <Row label={uiText('Align')} onReset={align.value && !align.mixed ? () => commitCss(target, 'text-align', '', uiText('Align')) : undefined}>
        <Segmented
          aria-label={uiText('Text alignment')}
          value={align.mixed ? null : (align.value ?? resolved?.align ?? 'left')}
          options={ALIGNS.map(([value, title, Icon]) => ({ value, title, label: <Icon className="size-4" strokeWidth={1.5} /> }))}
          onChange={(value) => commitCss(target, 'text-align', value, uiText('Align'))}
        />
      </Row>
      {!isSlide ? (
        <Row label={uiText('Vertical alignment')} onReset={vAlign.value && !vAlign.mixed ? () => commitCss(target, 'align-content', '', uiText('Vertical alignment')) : undefined}>
          <Segmented<'start' | 'center' | 'end'>
            aria-label={uiText('Vertical alignment')}
            value={vAlignValue}
            options={[
              { value: 'start', label: uiText('Top') },
              { value: 'center', label: uiText('Middle') },
              { value: 'end', label: uiText('Bottom') },
            ]}
            onChange={(value) => commitCss(target, 'align-content', value === 'start' ? '' : value, uiText('Vertical alignment'))}
          />
        </Row>
      ) : null}
      {showCase ? (
        <Row label={uiText('Case')} onReset={transform.value && !transform.mixed ? () => commitCss(target, 'text-transform', '', uiText('Text case')) : undefined}>
          <SelectInput
            aria-label={uiText('Text case')}
            value={transform.mixed ? null : (transform.value ?? 'none')}
            placeholder={uiText('Mixed')}
            options={CASES}
            onChange={(value) => commitCss(target, 'text-transform', value === 'none' ? '' : value, uiText('Text case'))}
          />
        </Row>
      ) : null}
      {canFit ? (
        <Row label={uiText('Resize')} tip={RESIZE_TIP}>
          <SelectInput<FitMode>
            aria-label={uiText('Resize')}
            title={RESIZE_TIP}
            value={fit}
            placeholder={uiText('Mixed')}
            options={FITS}
            onChange={(mode) =>
              updateSelection(uiText('Resize'), (node) => {
                const { fit: _old, ...rest } = node;
                return (mode === 'shrink' ? rest : { ...rest, fit: mode }) as SlideNode;
              })
            }
          />
        </Row>
      ) : null}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Font                                                                        */
/* -------------------------------------------------------------------------- */

/** One entry of the font menu. */
interface FontChoice {
  key: string;
  label: string;
  /** What `font-family` becomes ('' clears it). */
  css: string;
  /** The web font the deck must carry for it. */
  google?: boolean;
  /** The label's own font. */
  preview?: string;
  disabled?: boolean;
  /** Why it cannot be picked, when that is not the deck's face limit. */
  reason?: string;
  /** The heading it is listed under. */
  group?: string;
}

/** Why a design system's font is not offered: the deck has no copy of it. */
const NOT_IN_DECK = uiText('This font isn\u2019t in the presentation yet. Ask the agent to add it.');

/** The menu key of a stored `font-family`. */
function choiceKey(value: string | undefined): string {
  if (!value) return '';
  const first = firstFamily(value);
  if (!first) return '';
  const lower = first.toLowerCase();
  const generic = GENERIC_CHOICES.find((c) => c.key === lower);
  return generic ? generic.key : `face:${lower}`;
}

/** The Font row: a searchable menu of the deck's faces, the generic families and the catalog. */
function FontRow({ target, resolved, isSlide }: { target: Target; resolved: ResolvedText | null; isSlide: boolean }): ReactNode {
  const deckFaces = useDeck((s) => s.index.faces);
  const systems = useDesignSystems((s) => s.systems);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const shared = sharedStyle(target, 'font-family');
  const current = shared.mixed ? null : choiceKey(shared.value);
  const room = useMemo(() => canCarryFace(), [deckFaces, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const choices = useMemo((): FontChoice[] => {
    const carried = Object.values(deckFaces).map((f) => f.family);
    const carriedLower = new Set(carried.map((f) => f.toLowerCase()));
    const out: FontChoice[] = [{ key: '', label: isSlide ? uiText('System font') : uiText('Style default'), css: '' }];
    const here = uiText('In this presentation');
    for (const family of carried) out.push({ key: `face:${family.toLowerCase()}`, label: family, css: faceStack(family), preview: faceStack(family), group: here });
    const own = shared.mixed ? null : firstFamily(shared.value);
    const inCatalog = (name: string): boolean => Boolean(googleFont(name)) || WEB_SAFE_FONTS.some((f) => f.family.toLowerCase() === name.toLowerCase());
    const known = (name: string): boolean => carriedLower.has(name.toLowerCase()) || GENERIC_CHOICES.some((c) => c.key === name.toLowerCase()) || inCatalog(name);
    if (own && !known(own)) out.push({ key: `face:${own.toLowerCase()}`, label: own, css: shared.value!, preview: shared.value, group: here });
    for (const system of systems) {
      const families = [system.look.heading?.family, system.look.body?.family, ...system.styles.map((style) => firstFamily(style.declarations['font-family']))]
        .filter((family): family is string => Boolean(family))
        .filter((family, i, all) => all.findIndex((f) => f.toLowerCase() === family.toLowerCase()) === i);
      for (const family of families) {
        const google = Boolean(googleFont(family)) && !carriedLower.has(family.toLowerCase());
        const offered = carriedLower.has(family.toLowerCase()) || inCatalog(family);
        out.push({
          key: `face:${family.toLowerCase()}`,
          label: family,
          css: faceStack(family),
          preview: faceStack(family),
          group: system.title,
          google,
          disabled: !offered || (google && !room),
          reason: offered ? undefined : NOT_IN_DECK,
        });
      }
    }
    for (const generic of GENERIC_CHOICES) out.push({ key: generic.key, label: generic.label, css: generic.css, preview: generic.css });
    const catalog = [...WEB_SAFE_FONTS.map((f) => ({ family: f.family, google: false })), ...GOOGLE_FONTS.map((f) => ({ family: f.family, google: true }))]
      .filter((f) => !carriedLower.has(f.family.toLowerCase()))
      .sort((a, b) => a.family.localeCompare(b.family));
    for (const font of catalog) {
      out.push({ key: `face:${font.family.toLowerCase()}`, label: font.family, css: faceStack(font.family), preview: faceStack(font.family), google: font.google, disabled: font.google && !room });
    }
    return out;
  }, [deckFaces, shared.value, shared.mixed, isSlide, room, systems]);

  const q = query.trim().toLowerCase();
  const shown = q ? choices.filter((c) => c.label.toLowerCase().includes(q)) : choices;
  const selected = choices.find((c) => c.key === current);
  const rendered = resolved?.family && !/^(?:system-ui|-apple-system|blinkmacsystemfont)$/i.test(resolved.family) ? resolved.family : uiText('System font');
  const label = shared.mixed ? uiText('Mixed') : current ? (selected?.label ?? firstFamily(shared.value) ?? '') : resolved ? rendered : isSlide ? uiText('System font') : uiText('Style default');

  const choose = (choice: FontChoice): void => {
    setOpen(false);
    if (choice.google) {
      const font = googleFont(choice.label)!;
      commitFontFamily(target, choice.css, googleFace(font));
    } else commitFontFamily(target, choice.css, null);
  };

  return (
    <Row label={uiText('Font')} onReset={shared.value && !shared.mixed ? () => commitCss(target, 'font-family', '', uiText('Font')) : undefined}>
      <BasePopover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) return;
          setQuery('');
          loadMenuFonts();
        }}
        onOpenChangeComplete={(nowOpen) => {
          if (!nowOpen) setQuery('');
        }}
      >
        <BasePopover.Trigger aria-label={uiFormat`Font: ${label}`} className={cn(FIELD, 'flex w-full min-w-0 cursor-default items-center gap-1.5 pl-2 pr-[5px] text-left data-[popup-open]:shadow-[inset_0_0_0_1px_var(--color-chrome-accent)]')}>
          <span className={cn('min-w-0 flex-1 truncate', shared.mixed ? 'text-chrome-muted' : !current && 'text-chrome-secondary')}>{label}</span>
          <ChevronDown className="size-4 shrink-0 text-chrome-muted" strokeWidth={1.5} />
        </BasePopover.Trigger>
        <BasePopover.Portal>
          <BasePopover.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={8} className="z-[1000]">
            <BasePopover.Popup className="flex w-64 flex-col overflow-hidden rounded-[14px] bg-chrome text-chrome-fg shadow-chrome-popup outline-none">
              <div className="p-2 pb-1">
                <TextInput autoFocus aria-label={uiText('Search fonts')} placeholder={uiText('Search fonts')} value={query} onChange={(event) => setQuery(event.target.value)} />
              </div>
              <div role="listbox" aria-label={uiText('Fonts')} className="max-h-80 overflow-y-auto p-1.5 pt-1">
                {shown.map((choice, i) => [
                  choice.group && choice.group !== shown[i - 1]?.group ? (
                    <div key={`group:${choice.group}`} role="presentation" className="px-2 pb-1 pt-2 text-[11px] font-[520] text-chrome-muted">
                      {choice.group}
                    </div>
                  ) : null,
                  <button
                    key={`${choice.group ?? ''}:${choice.key || 'default'}`}
                    type="button"
                    role="option"
                    aria-selected={choice.key === current}
                    disabled={choice.disabled}
                    title={choice.disabled ? (choice.reason ?? FACE_LIMIT_REASON) : undefined}
                    onClick={() => choose(choice)}
                    className="flex h-7 w-full cursor-default items-center gap-2 rounded-[8px] pl-2 pr-2.5 text-left text-[13px] outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover disabled:opacity-40"
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center">{choice.key === current ? <Check className="size-4 text-chrome-accent" strokeWidth={2.25} /> : null}</span>
                    <span className="min-w-0 flex-1 truncate" style={choice.preview ? { fontFamily: choice.preview } : undefined}>
                      {choice.label}
                    </span>
                  </button>,
                ])}
                {shown.length === 0 ? <p className="px-2 py-2 text-[12px] text-chrome-muted">{uiText('No matches')}</p> : null}
              </div>
            </BasePopover.Popup>
          </BasePopover.Positioner>
        </BasePopover.Portal>
      </BasePopover.Root>
    </Row>
  );
}

/** The Weight row: the family's weights and italics. */
function WeightRow({ target, resolved }: { target: Target; resolved: ResolvedText | null }): ReactNode {
  const family = sharedStyle(target, 'font-family');
  const weight = sharedStyle(target, 'font-weight');
  const style = sharedStyle(target, 'font-style');
  const mixed = weight.mixed || style.mixed;
  const set = weight.value !== undefined || style.value !== undefined;
  const effective: FontVariant | null = resolved ? { weight: resolved.weight, italic: resolved.italic } : null;
  const own: FontVariant | null = set ? { weight: weightOf(weight.value) ?? effective?.weight ?? 400, italic: style.value === 'italic' } : null;
  const familyName = (family.mixed ? null : firstFamily(family.value)) ?? resolved?.family ?? null;
  const options = variantChoices(familyName, own ?? effective).map((v) => ({ value: variantKey(v), label: variantLabel(v) }));
  return (
    <Row label={uiText('Weight')} onReset={set && !mixed ? () => patchTarget(target, uiText('Font weight'), { 'font-weight': undefined, 'font-style': undefined }) : undefined}>
      <SelectInput
        aria-label={uiText('Weight')}
        value={mixed || !own ? null : variantKey(own)}
        placeholder={mixed ? uiText('Mixed') : effective ? variantLabel(effective) : uiText('Regular')}
        inherited={!mixed}
        options={options}
        onChange={(key) => {
          const v = parseVariantKey(key);
          if (v) patchTarget(target, uiText('Font weight'), { 'font-weight': String(v.weight), 'font-style': v.italic ? 'italic' : undefined });
        }}
      />
    </Row>
  );
}

/* -------------------------------------------------------------------------- */
/* Color                                                                       */
/* -------------------------------------------------------------------------- */

/** Clipping that paints the background through the glyphs. */
const CLIP_ON = { 'background-clip': 'text', '-webkit-text-fill-color': 'transparent' } as const;
const CLIP_OFF = { background: undefined, 'background-clip': undefined, '-webkit-text-fill-color': undefined } as const;

const CHECKER = 'repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0 / 8px 8px';

/** The text Color row: a color (with contrast), or a gradient or picture painted through the letters. */
function TextColorRow({ target, resolved }: { target: Target; resolved: ResolvedText | null }): ReactNode {
  const groups = useColorGroups();
  const color = sharedStyle(target, 'color');
  const bg = sharedStyle(target, 'background');
  const clip = sharedStyle(target, 'background-clip');
  const canFill = target.nodes.length > 0 && target.nodes.every((n) => isTextual(n));
  const clipped = !clip.mixed && clip.value === 'text';
  const parsed = clipped && !bg.mixed && bg.value ? parseBackground(bg.value) : null;
  const background: Background | null = parsed?.ok ? parsed.value : null;
  const stored: FillKind = clipped ? fillKindOf(background) : 'color';
  const [pending, setPending] = useState<FillKind | null>(null);
  const stillHere = (): boolean => {
    const { current, selection } = useView.getState();
    if (!current || current !== target.slide.id || selection.length !== target.paths.length) return false;
    const entry = useDeck.getState().slides[current];
    return !!entry && !entry.held && !entry.conflict && target.paths.every((path) =>
      selection.some((selected) => samePath(selected, path)) && nodeAt(entry.slide, path) === nodeAt(target.slide, path),
    );
  };
  const kind = pending ?? stored;
  useEffect(() => setPending(null), [stored]);

  const setFill = (next: Background, label: string, coalesce?: string): void => {
    patchTarget(target, label, { background: formatBackground(next), ...CLIP_ON }, coalesce);
  };
  const setKind = (next: FillKind): void => {
    if (next === 'color') {
      setPending(null);
      if (clipped) patchTarget(target, uiText('Text fill'), CLIP_OFF);
    } else if (next === 'gradient') {
      setPending(null);
      setFill({ gradient: background?.gradient ?? startGradient(color.value ?? resolved?.color) }, uiText('Gradient text'));
    } else setPending('image');
  };
  const content =
    kind === 'gradient' && background?.gradient ? (
      <GradientEditor gradient={background.gradient} onChange={(gradient) => setFill({ gradient }, uiText('Text gradient'), 'text-gradient')} />
    ) : kind === 'image' ? (
      <ImageFillEditor stillHere={stillHere} image={background?.image ?? null} onImage={(image) => setFill({ image }, uiText('Picture text'))} />
    ) : null;
  const preview = kind === 'color' ? null : (fillPreview(background) ?? { swatch: CHECKER, label: kind === 'image' ? uiText('Image') : uiText('Linear') });
  const value = color.mixed ? null : (color.value ?? null);
  const contrast =
    kind === 'color' && !color.mixed
      ? contrastFor(target, { kind: 'text', color: value ?? resolved?.color ?? null, ...(resolved ? { size: resolved.size, weight: resolved.weight } : {}) })
      : null;

  return (
    <ColorRow
      label={uiText('Color')}
      aria-label={uiText('Text color')}
      value={value}
      mixed={color.mixed}
      effective={resolved?.color ?? null}
      emptyLabel={uiText('Theme default')}
      groups={groups}
      preview={preview}
      contrast={contrast}
      onReset={clipped ? () => setKind('color') : value ? () => commitCss(target, 'color', '', uiText('Text color')) : undefined}
      onCommit={(next) => {
        setPending(null);
        patchTarget(target, uiText('Text color'), { color: next ?? undefined, ...(clipped ? CLIP_OFF : {}) }, 'text-color');
      }}
      {...(canFill ? { kinds: { value: kind, options: fillKindOptions(['color', 'gradient', 'image']), onChange: (v: string) => setKind(v as FillKind), content } } : {})}
    />
  );
}
