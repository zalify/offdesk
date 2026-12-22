/**
 * Typography: each text style rendered with its own font, size and
 * spacing, with its values, sample and usage editable in place; then the
 * font families and font files. Type sets and styles can be added, fonts
 * picked (the system's own, installed, or Google Fonts) and font files
 * uploaded to `fonts/`.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { AlertTriangle, FolderPlus, Plus, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';
import { familyStack, normalizeTokens, compileTokensCss, updateStyle, type NormalizedStyle, type NormalizedTokens, type RawTokens } from '@openartifactsai/design-system-core';
import { Button, toast, COMMON_SYSTEM_FONTS, CommitInput, Dialog, FontPicker, IconButton, TextInput, type DesignSystemFont, type FontPick, isComposingKey } from '@openartifactsai/ui';
import { useFiles } from '../state/files.ts';
import { deriveModel, useModel } from '../state/model.ts';
import { anchorId, useView } from '../state/view.ts';
import { projectUrl } from '../lib/color.ts';
import { addTypeGroup, addTypeStyle, addFontFiles, ensureFamily, familiesWithoutFiles, guessFontFace, firstFamily, removeFontFile, removeTypeGroup, setFamilyStack, updateTypeGroup } from '../lib/type-edit.ts';
import { tokenInputName } from '../lib/token-edits.ts';
import { changeTokens } from '../services/token-actions.ts';
import { editTokens, uploadFonts } from '../services/edit.ts';
import { announceAdded, announceDeleted, announceRemoved } from '../services/announce.ts';
import { linkStylesheet, useHostedFonts } from '../services/fonts.ts';
import { CommentBadge } from '../components/Comments.tsx';
import { serializeAnchor } from '../lib/comment-anchors.ts';
import { StyleField } from './StyleField.tsx';
import { useTokenRow } from './token-row.tsx';
import { InlineText, PageHeader, counted, TokenNotes, useEditable, useFocusProps } from './common.tsx';

/** A font file's path inside the folder fonts live in (`fonts/` or `assets/`), as it is named in a message. */
function inFolder(file: string): string {
  const folder = ['fonts/', 'assets/'].find((prefix) => file.startsWith(prefix));
  return folder ? file.slice(folder.length) : file;
}

// Keep missing font references editable without asking the browser for files that aren't there.
function FontFaces({ tokens, paths }: { tokens: NormalizedTokens; paths: ReadonlySet<string> }) {
  const css = useMemo(
    () =>
      compileTokensCss({ ...tokens, fonts: tokens.fonts.filter((font) => paths.has(font.file)) }, { fontUrl: projectUrl })
        .split('\n')
        .filter((line) => line.startsWith('@font-face'))
        .join('\n'),
    [tokens, paths],
  );
  return css ? <style>{css}</style> : null;
}

/** Inline style of a sample (variables resolved: this page does not load the system's variables). */
function sampleStyle(style: NormalizedStyle, families: Record<string, string>): CSSProperties {
  const family = style.familyKey ? families[style.familyKey] : style.family;
  return {
    fontFamily: family ?? undefined,
    fontSize: style.fontSize,
    lineHeight: style.lineHeight ?? '1.4',
    fontWeight: (style.fontWeight ?? '400') as CSSProperties['fontWeight'],
    letterSpacing: style.letterSpacing ?? '0',
    fontStyle: style.fontStyle,
    textTransform: style.textTransform as CSSProperties['textTransform'],
    fontVariationSettings: style.opticalSize !== undefined ? `'opsz' ${style.opticalSize}` : undefined,
  };
}

const webSafe = ['Arial', 'Courier New', 'Garamond', 'Georgia', 'Helvetica', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];

/** The system's families for the font picker: its stacks and its font files. */
function useSystemFonts(): DesignSystemFont[] {
  const { tokens } = useModel();
  return useMemo(() => {
    const out = new Map<string, DesignSystemFont>();
    for (const [key, stack] of Object.entries(tokens.families)) {
      const family = firstFamily(stack);
      if (family && !out.has(family.toLowerCase())) out.set(family.toLowerCase(), { family, label: `--font-${key}` });
    }
    for (const font of tokens.fonts) if (!out.has(font.family.toLowerCase())) out.set(font.family.toLowerCase(), { family: font.family, label: uiText('uploaded') });
    return [...out.values()];
  }, [tokens.families, tokens.fonts]);
}

function validPick(raw: RawTokens, pick: FontPick): boolean {
  const name = pick.family.trim();
  if (!name || name.length > 80 || /[,"';{}]/.test(name) || !familyStack(pick.css)) {
    toast.add({ title: uiText('Enter one font name without quotes, commas or CSS punctuation.') });
    return false;
  }
  const { families } = normalizeTokens(raw).tokens;
  if (Object.keys(families).length < 12 || Object.values(families).some((stack) => firstFamily(stack).toLowerCase() === name.toLowerCase())) return true;
  toast.add({ title: uiText('This system already has 12 font families. Choose one of them.') });
  return false;
}

/** Applies a pick: its stylesheet loads here, its family gets a `families` key, and `apply` sets that key. */
function pickFamily(pick: FontPick, apply: (raw: RawTokens, key: string) => RawTokens): void {
  editTokens((raw) => {
    if (!validPick(raw, pick)) return raw;
    if (pick.stylesheet && pick.source === 'google') linkStylesheet(pick.stylesheet);
    const { raw: next, key } = ensureFamily(raw, pick.family, pick.css);
    return apply(next, key);
  });
}

function StyleRow({ style, families, editable }: { style: NormalizedStyle; families: Record<string, string>; editable: boolean }) {
  const focus = useFocusProps({ kind: 'style', name: style.name });
  const { row, menu, remove } = useTokenRow('type', style.name, editable, () => ({
    value: [style.fontSize, style.lineHeight].filter(Boolean).join(' / '),
  }));
  const systemFonts = useSystemFonts();
  const [preview, setPreview] = useState<Partial<NormalizedStyle>>({});
  const inputs = {
    editable,
    preview: (field: string, value?: string) => setPreview(value === undefined ? {} : { [field]: value }),
    commit: (field: string, value?: string | number) => {
      editTokens((raw) => updateStyle(raw, style.name, { [field]: value }), `style:${style.name}:${field}`);
    },
  };
  const stack = style.familyKey ? families[style.familyKey] : style.family;
  return (
    <div id={anchorId('style', style.name)} {...focus} {...row} className="ds-style-row group grid grid-cols-[minmax(0,1fr)_260px] gap-6 rounded-lg px-2 py-4 hover:bg-hover/50 data-[focused]:bg-accent-soft">
      <div className="min-w-0">
        <div data-row-words="" className="mb-1 flex items-baseline gap-2">
          <span className="min-w-0 font-mono text-[12px] text-fg">
            <InlineText value={`.${style.name}`} readOnly={!editable} placeholder={uiText('Style name')} className="!text-fg"
              onCommit={(next) => void changeTokens('type', [{ name: style.name, rename: tokenInputName(next) }])} />
          </span>
          <span className="text-[11px] text-fg-subtle">
            {style.fontSize}
            {style.lineHeight ? ` / ${style.lineHeight}` : ''}
            {style.fontWeight ? ` · ${style.fontWeight}` : ''}
          </span>
          <CommentBadge focus={{ kind: 'style', name: style.name }} className="self-center" />
          <div className="ml-auto flex items-center">{menu}</div>
          {editable ? (
            <IconButton
              size="sm"
              label={uiFormat`Remove ${style.name}`}
              icon={<Trash2 className="size-3.5" />}
              className="self-center opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                void remove();
              }}
            />
          ) : null}
        </div>
        <div data-comment-part="sample" className="overflow-hidden text-ellipsis break-words text-fg" style={sampleStyle({ ...style, ...preview }, families)}>
          {editable ? (
            <InlineText
              value={style.sample ?? ''}
              placeholder={uiText('The quick brown fox jumps over the lazy dog')}
              readOnly={false}
              onCommit={(sample) => editTokens((raw) => updateStyle(raw, style.name, { sample: sample || undefined }))}
              className="ds-type-sample"
            />
          ) : (
            style.sample || uiText('The quick brown fox jumps over the lazy dog')
          )}
        </div>
        <div className="mt-2 max-w-xl">
          <InlineText
            value={style.usage ?? ''}
            placeholder={uiText('Add usage\u2026')}
            readOnly={!editable}
            onCommit={(usage) => editTokens((raw) => updateStyle(raw, style.name, { usage: usage || undefined }))}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 self-start">
        <div className="col-span-2 flex min-w-0 flex-col gap-0.5">
          <span className="text-[10px] uppercase tracking-wide text-fg-subtle">{uiText('Font')}</span>
          {editable ? (
            <FontPicker
              aria-label={uiFormat`Font of ${style.name}`}
              value={stack ? firstFamily(stack) : null}
              placeholder={uiText('Set\'s font')}
              designSystemFonts={systemFonts} alphabeticalWith={webSafe}
              onChange={(pick) => pickFamily(pick, (raw, key) => updateStyle(raw, style.name, { family: key }))}
            />
          ) : (
            <span className="min-h-6 py-1 font-mono text-[11px] leading-4 text-fg-muted wrap-anywhere">{stack ?? '—'}</span>
          )}
        </div>
        <StyleField {...inputs} field="fontSize" label={uiText('Size')} value={style.fontSize} />
        <StyleField {...inputs} field="lineHeight" label={uiText('Line height')} value={style.lineHeight} />
        <StyleField {...inputs} field="fontWeight" label={uiText('Weight')} value={style.fontWeight} />
        <StyleField {...inputs} field="letterSpacing" label={uiText('Tracking')} value={style.letterSpacing} />
      </div>
    </div>
  );
}

/** Focuses and scrolls to a style just made. */
function reveal(name: string): void {
  const view = useView.getState();
  view.setFocus({ kind: 'style', name });
  view.go('typography', anchorId('style', name));
}

/** "Add type set": a named group with its font, starting with one style. */
function AddTypeSet() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [font, setFont] = useState<FontPick | null>(null);
  const systemFonts = useSystemFonts();
  const changeOpen = (next: boolean, reason?: string) => {
    setOpen(next);
    if (!next && reason !== 'outside-press') {
      setName('');
      setFont(null);
    }
  };
  const create = (): void => {
    if (!name.trim()) return;
    let made = '';
    const added = editTokens((raw) => {
      if (font && !validPick(raw, font)) return raw;
      if (font?.stylesheet && font.source === 'google') linkStylesheet(font.stylesheet);
      let next = raw;
      let key: string | undefined;
      if (font) ({ raw: next, key } = ensureFamily(next, font.family, font.css));
      const group = addTypeGroup(next, name, key);
      const style = addTypeStyle(group.raw, group.name, name);
      made = style.name;
      return style.raw;
    });
    if (!added) return;
    changeOpen(false);
    if (made) {
      announceAdded(made);
      reveal(made);
    }
  };
  return (
    <>
      <Button icon={<FolderPlus className="size-3.5" />} onClick={() => setOpen(true)}>
        {uiText('Add type set')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={changeOpen}
        title={uiText('Add a type set')}
        description={uiText('A set groups text styles that share a font, like Display, Body or Code.')}
        footer={
          <>
            <Button onClick={() => changeOpen(false)}>{uiText('Cancel')}</Button>
            <Button variant="primary" onClick={create} disabled={!name.trim()}>
              {uiText('Add')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <TextInput autoFocus placeholder={uiText('Name, e.g. Display')} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && !event.repeat && !isComposingKey(event.nativeEvent) && create()} />
          <FontPicker aria-label={uiText('Font of the set')} value={font?.family ?? null} placeholder={uiText('Font (optional)')} designSystemFonts={systemFonts} alphabeticalWith={webSafe} onChange={setFont} />
        </div>
      </Dialog>
    </>
  );
}

/** The families the text styles use with nothing behind them: no font file, no system font, no hosted font. */
function NoFontFileNotice({ tokens }: { tokens: NormalizedTokens }) {
  const unhosted = useHostedFonts((state) => state.unhosted);
  const missing = useMemo(() => {
    const stacks = tokens.groups.flatMap((group) => group.styles.flatMap((style) => {
      const stack = style.familyKey ? tokens.families[style.familyKey] : style.family;
      return stack && !stack.startsWith('var(') ? [stack] : [];
    }));
    return familiesWithoutFiles(stacks, tokens.fonts.map((font) => font.family), COMMON_SYSTEM_FONTS, new Set(unhosted));
  }, [tokens, unhosted]);
  if (!missing.length) return null;
  const list = missing.join(', ');
  return (
    <p className="mb-4 flex items-start gap-2 text-[12px] text-warning">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      {missing.length === 1
        ? uiFormat`No font file for ${list}, so people who don\u2019t have it installed see a substitute. Add it with Upload font.`
        : uiFormat`No font files for ${list}, so people who don\u2019t have them installed see substitutes. Add them with Upload font.`}
    </p>
  );
}

/** "Upload font": font files into `fonts/`, listed in the tokens. */
function UploadFont({ button }: { button: Ref<HTMLButtonElement> }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button ref={button} icon={<Upload className="size-3.5" />} onClick={() => input.current?.click()}>
        {uiText('Upload font')}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept=".woff2,.woff,.ttf,.otf,.ttc,font/woff2,font/woff,font/ttf,font/otf"
        className="hidden"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length) void uploadFonts(files);
        }}
      />
    </>
  );
}

function GroupHeader({ group, editable }: { group: NormalizedTokens['groups'][number]; editable: boolean }) {
  const { tokens } = useModel();
  const systemFonts = useSystemFonts();
  const stack = group.family ? (tokens.families[group.family.toLowerCase()] ?? group.family) : null;
  return (
    <h2 className="ds-type-set group/set mb-1 flex items-center gap-2 border-b border-line px-2 pb-2 text-[13px] font-semibold text-fg-muted">
      {editable ? (
        <InlineText value={group.name} placeholder={uiText('Set name')} readOnly={false} onCommit={(name) => name.trim() && editTokens((raw) => {
          if (normalizeTokens(raw).tokens.groups.some((other) => other.name !== group.name && other.name === name.trim())) {
            toast.add({ title: uiFormat`${name.trim()} already exists` });
            return raw;
          }
          return updateTypeGroup(raw, group.name, { name });
        })} className="!font-semibold !not-italic !text-fg-muted" />
      ) : (
        <span>{group.name}</span>
      )}
      {editable ? (
        <div className="min-w-24 max-w-48 flex-[1_1_8rem] font-normal">
          <FontPicker
            aria-label={uiFormat`Font of ${group.name}`}
            value={stack ? firstFamily(stack) : null}
            placeholder={uiText('No font')}
            designSystemFonts={systemFonts} alphabeticalWith={webSafe}
            onChange={(pick) => pickFamily(pick, (raw, key) => updateTypeGroup(raw, group.name, { family: key }))}
          />
        </div>
      ) : group.family ? (
        <span className="font-normal text-fg-subtle">{group.family}</span>
      ) : null}
      {editable ? (
        <>
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus className="size-3.5" />}
            onClick={() => {
              let made = '';
              editTokens((raw) => {
                const result = addTypeStyle(raw, group.name, group.styles[group.styles.length - 1]?.name.replace(/-\d+$/, '') ?? 'text');
                made = result.name;
                return result.raw;
              });
              if (made) {
                announceAdded(made);
                reveal(made);
              }
            }}
          >
            {uiText('Add style')}
          </Button>
          {!group.styles.length ? <IconButton size="sm" label={uiFormat`Remove ${group.name}`} icon={<Trash2 className="size-3.5" />} onClick={() => editTokens((raw) => removeTypeGroup(raw, group.name)) && announceDeleted(group.name)} /> : null}
        </>
      ) : null}
    </h2>
  );
}

function fontPaths({ files, index }: ReturnType<typeof useModel>) {
  return new Set([...files.keys(), ...Object.values(index.blobs).flatMap((record) =>
    typeof (record as { name?: unknown } | null)?.name === 'string' ? [(record as { name: string }).name] : [])]);
}

function dropMissing() {
  const model = deriveModel(useFiles.getState());
  const paths = fontPaths(model);
  const missing = model.tokens.fonts.filter((font) => !paths.has(font.file));
  if (editTokens((raw) => missing.reduce((next, font) => removeFontFile(next, font.file), raw))) announceRemoved(uiText('missing font references'));
}

export function Typography() {
  const model = useModel();
  const { tokens } = model;
  const upload = useRef<HTMLButtonElement>(null);
  // The last missing file can take the entire table, including its action, away.
  const returnToUpload = (action: HTMLButtonElement) => {
    requestAnimationFrame(() => {
      const target = upload.current;
      if (action.isConnected || !target || document.activeElement !== document.body) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  };
  const paths = useMemo(() => fontPaths(model), [model]);
  const stray = [...paths].filter((path) => /^fonts\/.+\.(?:woff2?|otf|ttf|ttc)$/i.test(path) && !tokens.fonts.some((font) => font.file === path));
  const editable = useEditable();
  const systemFonts = useSystemFonts();
  const count = tokens.groups.reduce((n, group) => n + group.styles.length, 0);
  return (
    <div>
      <FontFaces tokens={tokens} paths={paths} />
      <PageHeader
        title={uiText('Typography')}
        coverage={{ family: 'type', shown: count }}
        description={uiFormat`${counted(count, 'text style')}. Use the style name as a CSS class.`}
        actions={
          editable ? (
            <>
              <UploadFont button={upload} />
              <AddTypeSet />
            </>
          ) : null
        }
      />
      {editable ? <NoFontFileNotice tokens={tokens} /> : null}
      <TokenNotes filter={(message) => /type|font|style|famil/i.test(message)} />
      {tokens.groups.map((group) => (
        <section key={group.name} className="mb-8">
          <GroupHeader group={group} editable={editable} />
          <div className="divide-y divide-line">
            {group.styles.map((style) => (
              <StyleRow key={style.name} style={style} families={tokens.families} editable={editable} />
            ))}
          </div>
        </section>
      ))}
      {!tokens.groups.length ? <p className="text-[13px] text-fg-subtle">{uiText('No text styles yet.')}</p> : null}

      {Object.keys(tokens.families).length ? (
        <section className="mt-10">
          <h2 className="mb-3 text-[16px] font-semibold text-fg">{uiText('Font families')}</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] gap-3">
            {Object.entries(tokens.families).map(([key, stack]) => (
              <div key={key} data-comment-item={serializeAnchor({ kind: 'token', family: 'type', name: key })} className="group rounded-lg border border-line p-3">
                <div className="truncate text-[28px] text-fg" style={{ fontFamily: stack }}>
                  Aa Bb Cc 123
                </div>
                <div className="mt-2 flex items-center gap-1">
                  <span className="flex-1 font-mono text-[12px] text-fg">--font-{key}</span>
                  <CommentBadge focus={{ kind: 'token', family: 'type', name: key }} />
                </div>
                {editable ? (
                  <div className="mt-1 flex flex-col gap-1">
                    <FontPicker
                      aria-label={uiFormat`Font of --font-${key}`}
                      value={firstFamily(stack)}
                      designSystemFonts={systemFonts} alphabeticalWith={webSafe}
                      onChange={(pick) => {
                        if (pick.stylesheet && pick.source === 'google') linkStylesheet(pick.stylesheet);
                        editTokens((raw) => setFamilyStack(raw, key, pick.css));
                      }}
                    />
                    <CommitInput keepDraft value={stack} aria-label={uiFormat`Stack of --font-${key}`} onCommit={(value) => {
                      if (value.trim()) editTokens((raw) => setFamilyStack(raw, key, value.trim()));
                    }} className="h-6 font-mono text-[11px]" />
                  </div>
                ) : (
                  <div className="truncate font-mono text-[11px] text-fg-subtle" title={stack}>
                    {stack}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {tokens.fonts.length || stray.length ? (
        <section className="mt-10">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-fg">{uiText('Font files')}</h2>
            {editable && tokens.fonts.some((font) => !paths.has(font.file)) && (
              <Button size="sm" onClick={(event) => {
                dropMissing();
                returnToUpload(event.currentTarget);
              }}>{uiText('Remove missing font references')}</Button>
            )}
          </div>
          <table className="w-full text-[12px] wrap-anywhere">
            <thead className="text-left text-fg-subtle">
              <tr>
                <th className="py-1 font-medium">{uiText('Family')}</th>
                <th className="py-1 font-medium">{uiText('Weight')}</th>
                <th className="py-1 font-medium">{uiText('Style')}</th>
                <th className="py-1 font-medium">{uiText('File')}</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {tokens.fonts.map((font) => (
                <tr key={`${font.file}:${font.weight}:${font.style}`} className="group border-t border-line">
                  <td className="py-1.5 text-fg" style={{ fontFamily: `"${font.family}"`, fontWeight: font.weight.split(' ')[0] as CSSProperties['fontWeight'], fontStyle: font.style }}>
                    {font.family}
                  </td>
                  <td className="py-1.5 font-mono text-fg-muted">{font.weight}</td>
                  <td className="py-1.5 text-fg-muted">{font.style}</td>
                  <td className="py-1.5 font-mono text-fg-muted">{font.file}{!paths.has(font.file) && <>{' \u00b7 '}{uiText('Missing')}</>}</td>
                  <td>
                    {editable ? (
                      <IconButton
                        size="sm"
                        label={uiFormat`Stop using ${font.file}`}
                        icon={<Trash2 className="size-3.5" />}
                        className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                        onClick={(event) => {
                          if (editTokens((raw) => removeFontFile(raw, font.file))) {
                            announceRemoved(inFolder(font.file));
                            returnToUpload(event.currentTarget);
                          }
                        }}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
              {stray.map((path) => (
                <tr key={path} className="border-t border-line">
                  <td colSpan={3}>{uiText('Unlisted font')}</td><td className="font-mono">{path}</td><td>
                    {editable ? <Button size="sm" onClick={() => editTokens((raw) => addFontFiles(raw, [{ ...guessFontFace(path.split('/').pop()!), file: path }]))}>{uiText('Use font')}</Button> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
