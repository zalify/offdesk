/**
 * Colors: every color token as a swatch per theme, grouped by name stem,
 * with aliases labelled, values and usage editable in place, and the
 * contrast of text/background pairs checked in every theme.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { AlertTriangle, Bot, Check, FolderPlus, Plus, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CONTRAST,
  cleanName,
  clearThemeOverride,
  addEntry,
  aliasTarget,
  familyEntries,
  literalColor,
  freeTokenName,
  moveEntry,
  colorStem,
  colorGroups,
  normalizeTokens,
  contrastGrade,
  contrastPairs,
  contrastRatio,
  setThemedValue,
  updateEntry,
  type ThemedToken,
} from '@openartifactsai/design-system-core';
import { Button, ColorPicker, CommitInput, ConfirmDialog, Dialog, TextInput, cn, toast, type ColorSwatch, isComposingKey } from '@openartifactsai/ui';
import { finishEdit } from '../state/files.ts';
import { useModel } from '../state/model.ts';
import { anchorId, useView } from '../state/view.ts';
import { parseCssColor } from '../lib/color.ts';
import { CommentBadge } from '../components/Comments.tsx';
import { askToFixContrast, type ContrastIssue } from '../services/agent.ts';
import { editTokens } from '../services/edit.ts';
import { tokenNameProblem } from '../lib/token-edits.ts';
import { changeTokens } from '../services/token-actions.ts';
import { announceAdded } from '../services/announce.ts';
import { AddTokenButton, InlineText, PageHeader, counted, TokenNotes, useEditable, useFocusProps } from './common.tsx';
import { goToColor, useTokenRow } from './token-row.tsx';
import { titleWhenCut } from '../lib/cut-title.ts';

/** A checkerboard behind swatches, so translucent colors read as such. */
const CHECKER = 'repeating-conic-gradient(#d9d9d9 0% 25%, #ffffff 0% 50%) 50% / 10px 10px';

/** For each foreground token, the background it is paired with (read from names). */
function usePairs(): Map<string, { background: string; large: boolean }> {
  const { tokens } = useModel();
  return useMemo(() => {
    const out = new Map<string, { background: string; large: boolean }>();
    for (const pair of contrastPairs(tokens.colors.map((color) => color.name))) if (!out.has(pair.foreground)) out.set(pair.foreground, { background: pair.background, large: pair.large });
    return out;
  }, [tokens.colors]);
}

/** Every color as a swatch of the picker; picking one writes an alias (`{name}`). */
function useSwatches(theme: string): ColorSwatch[] {
  const { tokens } = useModel();
  return useMemo(
    () => tokens.colors.filter((color) => color.resolved[theme]).map((color) => ({ name: color.name, value: color.resolved[theme]!, css: `{${color.name}}`, group: colorStem(color.name) })),
    [tokens.colors, theme],
  );
}

interface SwatchProps {
  token: ThemedToken;
  theme: string;
  themeName: string;
  first: string;
  editable: boolean;
  /** The resolved background this color is read against, when it is a foreground. */
  against: { color: string; name: string; large: boolean } | null;
}

function Swatch({ token, theme, themeName, first, editable, against }: SwatchProps) {
  const resolved = token.resolved[theme] ?? '';
  // A theme without its own value uses the first theme's.
  const own = token.declared[theme];
  const declared = own ?? token.declared[first] ?? '';
  const alias = aliasTarget(declared);
  const swatches = useSwatches(theme);
  const fg = parseCssColor(resolved);
  const bg = against ? parseCssColor(against.color) : null;
  const ratio = fg && bg ? contrastRatio(fg, bg) : null;
  const required = against?.large ? CONTRAST.large : CONTRAST.text;
  const caption = alias ? uiFormat`alias of ${alias}` : declared;
  const hint = own === undefined ? uiFormat`${caption} (inherited)` : caption;
  const box = (
    <button
      type="button"
      aria-label={uiFormat`${token.name} in ${theme}: ${hint}`}
      title={resolved}
      disabled={!editable}
      className={cn('relative block h-10 w-full overflow-hidden rounded-md border border-line disabled:cursor-default', editable && 'cursor-pointer hover:ring-2 hover:ring-accent/40')}
      style={{ background: CHECKER }}
    >
      <span className="absolute inset-0" style={{ background: resolved }} />
    </button>
  );
  const write = (value: string, key?: string): boolean => {
    const text = value.trim();
    if (!text && theme !== first) return editTokens((raw) => clearThemeOverride(raw, 'color', token.name, theme));
    const target = aliasTarget(text);
    const color = literalColor(text) ?? literalColor(`#${text}`);
    if (!target && !color) {
      toast.add({ title: uiText('Enter a color or a reference to a color.') });
      return false;
    }
    return editTokens((raw) => {
      const next = setThemedValue(raw, 'color', token.name, color ?? text, theme);
      if (target) {
        const edited = normalizeTokens(next).tokens.colors.find((item) => item.name === token.name);
        if (aliasTarget(edited?.declared[theme] ?? edited?.declared[first]) !== target || !edited?.resolved[theme]) {
          toast.add({ title: uiFormat`Cannot use ${target} here. Check for a missing color or a circular reference.` });
          return raw;
        }
      }
      return next;
    }, key);
  };
  return (
    <div data-token-cell={theme} className="flex min-w-0 flex-col gap-1">
      <span className="ds-theme-label hidden text-[11px] font-medium text-fg-muted">{themeName}</span>
      {editable ? (
        <ColorPicker
          aria-label={uiFormat`${token.name} in ${theme}`}
          value={alias ? null : declared || null}
          fallback={resolved || null}
          trigger={box}
          swatches={swatches.filter((swatch) => swatch.name !== token.name)}
          contrastAgainst={against?.color ?? null}
          largeText={against?.large ?? false}
          onChange={(value) => write(value, `color:${token.name}:${theme}`)}
          onCommit={(value) => {
            const key = `color:${token.name}:${theme}`;
            write(value, key);
            finishEdit(key);
          }}
        />
      ) : (
        box
      )}
      {editable ? (
        <div className="flex min-w-0 items-center gap-0.5">
          <CommitInput
            keepDraft
            dir="ltr"
            spellCheck={false}
            value={own ?? ''}
            placeholder={own === undefined ? declared : undefined}
            title={own === undefined ? uiFormat`Same as ${first}` : undefined}
            aria-label={uiFormat`${token.name} value in ${theme}`}
            onCommit={(value) => write(value)}
            className="h-6 min-w-0 flex-1 font-mono text-[11px]"
          />
          {theme !== first && own !== undefined && <button type="button"
            aria-label={uiFormat`Clear ${alias ?? own} in ${theme}`}
            title={uiFormat`Same as ${first}`}
            className="flex size-6 shrink-0 items-center justify-center rounded-control text-fg-muted hover:bg-hover hover:text-fg"
            onClick={(event) => {
              event.currentTarget.parentElement?.querySelector('input')?.focus({ preventScroll: true });
              write('');
            }}><Undo2 size={13} /></button>}
        </div>
      ) : (
        <span className={cn('font-mono text-[11px] wrap-anywhere', own === undefined ? 'text-fg-subtle' : 'text-fg-muted')}>{declared}</span>
      )}
      {alias && <button type="button" className="w-fit text-start text-[11px] text-fg-subtle underline-offset-2 hover:underline wrap-anywhere"
        onClick={(event) => {
          event.stopPropagation();
          goToColor(alias);
        }}>{uiFormat`alias of ${`{${alias}}`}`}</button>}
      {against && ratio !== null ? (
        <span
          className={cn('ds-contrast flex items-center gap-1 truncate text-[11px] tabular-nums', ratio >= required ? 'text-fg-subtle' : 'text-danger')}
          title={uiFormat`On ${against.name}: needs ${required}:1`}
        >
          {ratio >= required ? <Check className="size-3 shrink-0" /> : <AlertTriangle className="size-3 shrink-0" />}
          {uiFormat`${ratio.toFixed(2)}:1 on ${against.name}`}
        </span>
      ) : null}
    </div>
  );
}

function ColorRow({ token, themes, editable }: { token: ThemedToken; themes: { id: string; name: string }[]; editable: boolean }) {
  const focus = useFocusProps({ kind: 'token', family: 'color', name: token.name });
  const primary = themes[0]?.id ?? '';
  const { row, menu } = useTokenRow('color', token.name, editable, (theme = primary) => ({
    value: token.resolved[theme] ?? '',
    alias: aliasTarget(token.declared[theme] ?? token.declared[primary]),
  }));
  const pairs = usePairs();
  const { tokens } = useModel();
  const pair = pairs.get(token.name);
  const background = pair ? tokens.colors.find((color) => color.name === pair.background) : undefined;
  return (
    <div
      id={anchorId('token', token.name)}
      {...focus}
      {...row}
      data-many-themes={themes.length > 3 || undefined}
      className="ds-color-row group grid items-start gap-3 rounded-lg px-2 py-2 hover:bg-hover/50 data-[focused]:bg-accent-soft"
      style={{ gridTemplateColumns: `minmax(160px, 1.2fr) repeat(${themes.length}, minmax(96px, 1fr)) 28px` }}
    >
      <div data-row-words="" className="min-w-0 pt-0.5">
        <div className="flex items-center gap-1">
          <span onPointerEnter={(event) => titleWhenCut(event.currentTarget)} className="truncate font-mono text-[13px] text-fg" dir="ltr">--{token.name}</span>
          <CommentBadge focus={{ kind: 'token', family: 'color', name: token.name }} />
        </div>
        <InlineText
          value={token.usage ?? ''}
          placeholder={uiText('Add usage\u2026')}
          readOnly={!editable}
          onCommit={(usage) => editTokens((raw) => updateEntry(raw, 'color', token.name, { usage: usage || undefined }), `usage:color:${token.name}`)}
        />
      </div>
      {themes.map((theme) => {
        const bg = background?.resolved[theme.id];
        return (
          <Swatch
            themeName={theme.name}
            key={theme.id}
            token={token}
            theme={theme.id}
            first={themes[0]!.id}
            editable={editable}
            against={pair && bg ? { color: bg, name: pair.background, large: pair.large } : null}
          />
        );
      })}
      <div className="ds-row-actions">{menu}</div>
    </div>
  );
}

/** A clean color group stem from what the viewer typed. */
export function groupStem(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mark}/gu, '')
    .replaceAll('\u00df', 'ss')
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^[^a-z0-9]+|-+$/g, '');
}

/** "Add color group": a new stem with its first color. */
function AddColorGroup() {
  const editable = useEditable();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  if (!editable) return null;
  const changeOpen = (next: boolean, reason?: string) => {
    setOpen(next);
    if (!next && reason !== 'outside-press') {
      setName('');
    }
  };
  const create = (): void => {
    const stem = groupStem(name);
    if (!stem) return;
    let first = '';
    if (!editTokens((current) => {
      first = freeTokenName(current, 'color', `${stem}-base`);
      const problem = tokenNameProblem(first);
      if (problem) {
        toast.add({ title: problem });
        return current;
      }
      return addEntry(current, 'color', { name: first, value: '#888888' });
    })) return;
    announceAdded(first);
    useView.getState().setFocus({ kind: 'token', family: 'color', name: first });
    useView.getState().go('colors', anchorId('token', first));
    changeOpen(false);
  };
  return (
    <>
      <Button icon={<FolderPlus className="size-3.5" />} onClick={() => setOpen(true)}>
        {uiText('Add color group')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={changeOpen}
        title={uiText('Add a color group')}
        description={uiText('Colors are grouped by the first part of their name (brand-500, brand-600 are the brand group). The group starts with one color.')}
        footer={
          <>
            <Button onClick={() => changeOpen(false)}>{uiText('Cancel')}</Button>
            <Button variant="primary" onClick={create} disabled={!groupStem(name)}>
              {uiText('Add')}
            </Button>
          </>
        }
      >
        <TextInput autoFocus placeholder={uiText('Name, e.g. brand')} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && !event.repeat && !isComposingKey(event.nativeEvent) && create()} />
      </Dialog>
    </>
  );
}

/** "Add color" within a group: the next name of the stem, placed after the group's last color. */
function addToGroup(stem: string): void {
  let name = '';
  const added = editTokens((current) => {
    const { prefix, groups } = colorGroups(normalizeTokens(current).tokens.colors);
    const list = groups.get(stem);
    if (!list) return current;
    const last = list.at(-1);
    name = freeTokenName(current, 'color', prefix + (stem ? `${stem}-${list.length + 1}` : 'color'));
    const problem = tokenNameProblem(name);
    if (problem) {
      toast.add({ title: problem });
      return current;
    }
    const value = last ? Object.values(last.declared)[0] ?? '#888888' : '#888888';
    const next = addEntry(current, 'color', { name, value: aliasTarget(value) ? '#888888' : value });
    const entries = familyEntries(next, 'color');
    const index = last ? entries.findIndex((entry) => entry.name === last.name) + 1 : entries.length;
    return moveEntry(next, 'color', name, index);
  });
  if (!added) return;
  announceAdded(name);
  useView.getState().setFocus({ kind: 'token', family: 'color', name });
  useView.getState().go('colors', anchorId('token', name));
}

/** Contrast pairs per theme. */
function useContrast(): { theme: { id: string; name: string }; rows: (ContrastIssue & { large: boolean; fg: string; bg: string })[] }[] {
  const { tokens } = useModel();
  return useMemo(() => {
    const pairs = contrastPairs(tokens.colors.map((color) => color.name));
    const byName = new Map(tokens.colors.map((color) => [color.name, color]));
    return tokens.themes.map((theme) => ({
      theme,
      rows: pairs.flatMap((pair) => {
        const fg = byName.get(pair.foreground)?.resolved[theme.id];
        const bg = byName.get(pair.background)?.resolved[theme.id];
        const a = fg ? parseCssColor(fg) : null;
        const b = bg ? parseCssColor(bg) : null;
        if (!a || !b || !fg || !bg) return [];
        const required = pair.large ? CONTRAST.large : CONTRAST.text;
        return [{ theme: theme.id, foreground: pair.foreground, background: pair.background, ratio: contrastRatio(a, b), required, large: pair.large, fg, bg }];
      }),
    }));
  }, [tokens]);
}

function ContrastTable() {
  const groups = useContrast();
  const failing = groups.flatMap((group) => group.rows.filter((row) => row.ratio < row.required));
  if (!groups.some((group) => group.rows.length)) return null;
  return (
    <section className="mt-10">
      <div className="mb-3 flex items-end gap-3">
        <div className="flex-1">
          <h2 className="text-[16px] font-semibold text-fg">{uiText('Contrast')}</h2>
          <p className="text-[12px] text-fg-muted">
            {uiFormat`Text pairs need ${CONTRAST.text}:1. Large text, icons and borders need ${CONTRAST.large}:1. Pairs are read from token names.`}
          </p>
        </div>
        {failing.length ? (
          <Button icon={<Bot className="size-3.5" />} onClick={() => void askToFixContrast(failing)}>
            {uiText('Ask agent to fix')} {failing.length}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col gap-6">
        {groups.map(({ theme, rows }) =>
          rows.length ? (
            <div key={theme.id}>
              {groups.length > 1 ? <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-fg-subtle">{theme.name}</h3> : null}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
                {rows.map((row) => {
                  const pass = row.ratio >= row.required;
                  return (
                    <div key={`${row.foreground}/${row.background}`} className={cn('flex items-center gap-3 rounded-lg border p-2', pass ? 'border-line' : 'border-danger/50 bg-danger/5')}>
                      <div className="flex size-11 shrink-0 items-center justify-center rounded-md border border-line text-[17px] font-semibold" style={{ background: row.bg, color: row.fg }}>
                        Aa
                      </div>
                      <div className="min-w-0 flex-1 text-[12px]">
                        <div className="truncate font-mono text-fg">{row.foreground}</div>
                        <div className="truncate font-mono text-fg-subtle">{uiFormat`on ${row.background}`}</div>
                      </div>
                      <div className="text-right text-[12px]">
                        <div className="font-semibold tabular-nums text-fg">{row.ratio.toFixed(2)}</div>
                        <div className={cn('flex items-center justify-end gap-0.5', pass ? 'text-success' : 'text-danger')}>
                          {pass ? <Check className="size-3" /> : <AlertTriangle className="size-3" />}
                          {row.large && pass ? uiText('large') : contrastGrade(row.ratio)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null,
        )}
      </div>
    </section>
  );
}

export function Colors() {
  const { tokens, raw } = useModel();
  const editable = useEditable();
  const { prefix, groups } = useMemo(() => {
    // Normalization can drop an unresolved alias and use a different theme's
    // color. Keep the authored reference in the editable field so it can be fixed.
    const entries = new Map(familyEntries(raw, 'color').map((item) => [cleanName(item.name), item.value]));
    return colorGroups(tokens.colors.map((token) => {
      const stored = entries.get(token.name);
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return token;
      const declared = { ...token.declared };
      const resolved = { ...token.resolved };
      for (const [key, text] of Object.entries(stored)) {
        const theme = key.toLowerCase();
        const alias = aliasTarget(text);
        if (alias && alias !== aliasTarget(declared[theme])) {
          declared[theme] = `{${alias}}`;
          delete resolved[theme];
        }
      }
      return { ...token, declared, resolved };
    }));
  }, [tokens.colors, raw]);
  const [removing, setRemoving] = useState<string | null>(null);
  const renameGroup = (stem: string, list: ThemedToken[], label: string) => {
    const next = groupStem(label);
    if (next && next !== stem && (stem || label !== uiText('Palette'))) {
      const changes = list.map(({ name }) => {
        const suffix = name.slice(prefix.length + stem.length);
        return { name, rename: prefix + next + (stem ? '' : '-') + suffix };
      });
      void changeTokens('color', changes);
    } else if (!next) {
      toast.add({ title: uiText('A token needs a name.') });
    }
    // Show the original stem until all references are loaded and the rename succeeds.
    return false;
  };

  return (
    <div>
      <PageHeader
        title={uiText('Colors')}
        coverage={{ family: 'color', shown: tokens.colors.length }}
        description={tokens.colorNote ?? (tokens.themes.length > 1
          ? uiFormat`${counted(tokens.colors.length, 'token')} in ${tokens.themes.length} themes. Use var(--name) to reference a color in CSS.`
          : uiFormat`${counted(tokens.colors.length, 'token')}. Use var(--name) to reference a color in CSS.`)}
        actions={
          <>
            <AddColorGroup />
            <AddTokenButton family="color" stem="color" entry={{ value: '#888888' }} />
          </>
        }
      />
      <TokenNotes filter={(message) => /colou?r|theme|alias/i.test(message)} />
      {tokens.colors.length ? (
        <>
          <div
            data-many-themes={tokens.themes.length > 3 || undefined}
            className="ds-theme-head sticky top-0 z-10 grid gap-3 border-b border-line bg-canvas px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle"
            style={{ gridTemplateColumns: `minmax(160px, 1.2fr) repeat(${tokens.themes.length}, minmax(96px, 1fr)) 28px` }}
          >
            <span>{uiText('Token')}</span>
            {tokens.themes.map((theme) => (
              <span key={theme.id}>{theme.name}</span>
            ))}
            <span />
          </div>
          {[...groups].map(([stem, list]) => (
            <section key={stem} className="group/stem mt-3">
              {groups.size > 1 || editable ? (
                <h2 className="ds-palette-tools flex flex-wrap items-center gap-2 px-2 pb-1 text-[12px] font-semibold text-fg-muted">
                  <span className="min-w-24 flex-1">{editable ? <CommitInput keepDraft aria-label={uiFormat`Rename ${stem || uiText('Palette')} group`} value={stem || uiText('Palette')}
                    onCommit={(label) => renameGroup(stem, list, label)} /> : stem || uiText('Palette')}</span>
                  {editable ? <button className="text-xs font-normal text-fg-muted" onClick={() => setRemoving(stem)}>{uiText('Delete group')}</button> : null}
                  {editable ? (
                    <button
                      type="button"
                      className="flex items-center gap-1 rounded px-1 font-normal text-fg-subtle opacity-0 pointer-coarse:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 group-hover/stem:opacity-100"
                      onClick={() => addToGroup(stem)}
                    >
                      <Plus className="size-3" /> {uiText('Add color')}
                    </button>
                  ) : null}
                </h2>
              ) : null}
              {list.map((token) => (
                <ColorRow key={token.name} token={token} themes={tokens.themes} editable={editable} />
              ))}
            </section>
          ))}
          <ConfirmDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null); }}
            title={uiFormat`Delete ${removing || uiText('Palette')}?`} description={uiText('Remove this group\u2019s color tokens from the system.')} confirmLabel={uiText('Delete')} danger
            onConfirm={() => {
              const list = groups.get(removing ?? '') ?? [];
              void changeTokens('color', list.map(({ name }) => ({ name })), removing || uiText('Palette'));
              setRemoving(null);
            }} />
          <ContrastTable />
        </>
      ) : (
        <p className="text-[13px] text-fg-subtle">{uiText('No colors yet.')}</p>
      )}
    </div>
  );
}
