/**
 * The Theme tab: the look and the colors of the artboards in reach
 * (ThemeLooks.tsx), then the design systems installed on this canvas
 * (`project/ds/<folder>/` plus a `designSystems` record in canvas.json),
 * each with its colors, type styles, font families and scales.
 *
 * Picking a color or a type style applies it to the selected elements
 * (colors as `var(--token, literal)`, styles as plain declarations). Each
 * system's copied README opens read-only.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { boardsOnPage } from '@openartifactsai/design-core';
import { BookOpen, Bot } from 'lucide-react';
import { flush } from '../services/sync.ts';
import { useEffect, useState } from 'react';
import { Button, Dialog, cn } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { sendToAgent, useAgent } from '../services/agent.ts';
import { styleSelection } from '../services/commands.ts';
import { readmePath, swatchValue, systemStylePatch, useDesignSystems, type InstalledSystem } from '../services/design-systems.ts';
import { systemName } from '../lib/design-systems.ts';
import { session } from '../services/session.ts';
import { announce } from '../services/announce.ts';
import { PButton, PNote, PRow, PSection, PSegments } from './fields.tsx';
import { ColorsSection, LookSection } from './ThemeLooks.tsx';
import { pickThemeLook } from '../services/theme.ts';
import { withRole } from '../lib/theme/look.ts';
import { Tip, useSystemCopy, type SystemCopy } from '@openartifactsai/editor-kit/react';
import { boardsReached, elementGroupsOf } from '../lib/selection.ts';

type Target = 'fill' | 'text' | 'border';

const TARGET_PROPERTY: Record<Target, string> = { fill: 'background-color', text: 'color', border: 'border-color' };

/** The copied README of a system, read-only. */
function ReadmeDialog({ system, onClose }: { system: InstalledSystem | null; onClose(): void }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(null);
    setError(null);
    if (!system) return;
    let live = true;
    session()
      .artifact.readText(readmePath(system.namespace))
      .then(
        (value) => live && setText(value),
        () => live && setError(uiText('This copy has no README.md. Its tokens are listed in the Theme tab.')),
      );
    return () => {
      live = false;
    };
  }, [system]);
  return (
    <Dialog
      open={system !== null}
      onOpenChange={(open) => !open && onClose()}
      title={system ? uiFormat`${system.title} (read-only)` : ''}
      description={system ? uiFormat`project/ds/${system.namespace}/ \u00b7 copied from ${system.artifact || uiText('an unknown source')}${system.copiedAt ? ` on ${system.copiedAt.slice(0, 10)}` : ''}` : undefined}
      className="w-[min(42rem,calc(100vw-2rem))]"
      footer={<Button onClick={onClose}>{uiText("Close")}</Button>}
    >
      <div className="max-h-[60vh] overflow-y-auto rounded-[8px] bg-surface-2 p-3">
        {error ? <p className="text-[13px] text-fg-muted">{error}</p> : text === null ? <p className="text-[13px] text-fg-muted">{uiText("Loading\u2026")}</p> : <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-5">{text}</pre>}
      </div>
    </Dialog>
  );
}

const NO_COPY = {};

/** How the system's copy compares with the system it came from, and Sync for who can change the canvas. */
function CopyStatus({ system, copy: given }: { system: InstalledSystem; copy?: SystemCopy | null }) {
  // A card that asked already passes its answer: no second ask.
  const own = useSystemCopy(given === undefined ? session().artifact : NO_COPY, system.namespace, system.copiedAt, flush);
  const copy = given === undefined ? own : given;
  const readOnly = useDocument(s => s.readOnly);
  if (!copy) return null;
  const { status, failed, busy } = copy;
  const text = failed === 'sync' ? uiText('Could not sync this copy.') : failed ? uiText('Could not check the source.')
    : status?.state === 'behind' ? [status.changed ? uiText('Behind source') : '', status.removed ? uiFormat`${status.removed} removed from source` : ''].filter(Boolean).join(' \u00b7 ')
    : status?.state === 'current' ? uiText('Up to date') : status?.state === 'missing' ? uiText('Installed copy missing') : status ? uiText('Source not found') : uiText('Checking source\u2026');
  return <div className="flex items-center justify-between gap-2 px-3 py-1 text-[12px] text-chrome-secondary">
    <span role="status">{text}</span>
    {status?.changed && !readOnly ? <PButton disabled={busy} onClick={() => void copy.sync()}>{busy ? uiText('Syncing\u2026') : uiText('Sync')}</PButton> : null}
  </div>;
}

function SystemCard({ system, target, onReadme }: { system: InstalledSystem; target: Target; onReadme(): void }) {
  const copy = useSystemCopy(session().artifact, system.namespace, system.copiedAt, flush);
  const open = copy?.status?.open;
  const readOnly = useDocument((s) => s.readOnly);
  const hasElements = useView((s) => elementGroupsOf(s.selection).length > 0);
  const selection = useView(s => s.selection);
  const page = useView(s => s.page);
  const canvas = useDocument(s => s.canvas);
  const selected = boardsReached(selection);
  const paths = selected.length ? selected : boardsOnPage(canvas, page);
  const can = hasElements && !readOnly;
  return (
    <PSection
      title={open ? <a href={open} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">{system.title}</a> : system.title}
      action={
        <Tip label={uiText("View this system (read-only)")}>
          <button type="button" aria-label={uiFormat`View ${system.title}`} onClick={onReadme} className="flex size-6 items-center justify-center rounded-[6px] text-chrome-secondary hover:bg-chrome-hover hover:text-chrome-fg">
            <BookOpen className="size-3.5" />
          </button>
        </Tip>
      }
    >
      <PNote className="py-0.5 font-mono text-[11px]">ds/{system.namespace}/{system.version ? ` · v${system.version}` : ''}</PNote>
      <CopyStatus system={system} copy={copy} />
      {system.look?.style.themes.length ? <div className="px-3 py-1.5">
        <div className="mb-1 text-[12px] text-chrome-muted">{selected.length ? uiText('Apply look to selection') : uiText('Apply look to page')}</div>
        <div className="flex flex-wrap gap-1">{system.look.style.themes.map(theme => <PButton key={theme.id} disabled={readOnly || !paths.length}
          aria-label={uiFormat`Apply ${theme.name} look`} onClick={() => {
            pickThemeLook(system.namespace, theme.id);
          }}>
          <span className="inline-flex overflow-hidden rounded-sm" aria-hidden="true">{(['background', 'text', 'accent'] as const).map(role => <i key={role} className="h-3 w-2" style={{ backgroundColor: withRole(theme, role)[0]?.value ?? 'transparent' }} />)}</span>
          {theme.name}
        </PButton>)}</div>
      </div> : null}
      {system.colors.length ? (
        <div className="px-3 pb-1 pt-1.5">
          <div className="mb-1 text-[12px] text-chrome-muted">{uiText("Colors")}</div>
          <div role="list" aria-label={uiFormat`${system.title} colors`} className="flex flex-wrap gap-1.5">
            {system.colors.map((color) => (
              <Tip key={color.name} label={`--${color.name} · ${color.value}${color.usage ? ` — ${color.usage}` : ''}`}>
                <button
                  type="button"
                  role="listitem"
                  aria-label={`${color.name}, ${color.value}`}
                  disabled={!can}
                  onClick={() => {
                    styleSelection({ [TARGET_PROPERTY[target]]: swatchValue(color) });
                    announce(uiFormat`Applied ${color.name}`);
                  }}
                  className={cn('size-[22px] rounded-[6px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]', can ? 'cursor-pointer hover:outline-2 hover:outline-offset-1 hover:outline-chrome-accent' : 'cursor-default')}
                  style={{ background: color.value }}
                />
              </Tip>
            ))}
          </div>
        </div>
      ) : null}
      {system.styles.length ? (
        <div className="px-1.5 pt-1.5">
          <div className="mb-1 px-1.5 text-[12px] text-chrome-muted">{uiText("Text styles")}</div>
          {system.styles.map((style) => {
            const size = Number.parseFloat(style.declarations['font-size'] ?? '16');
            return (
              <button
                key={style.id}
                type="button"
                disabled={!can}
                onClick={() => {
                  styleSelection(systemStylePatch(style));
                  announce(uiFormat`Applied text style ${style.name}`);
                }}
                className="flex w-full items-baseline gap-2 rounded-[6px] px-1.5 py-1 text-left enabled:hover:bg-chrome-hover disabled:cursor-default"
              >
                <span
                  className="min-w-0 flex-1 truncate text-chrome-fg"
                  style={{
                    fontFamily: style.declarations['font-family'],
                    fontWeight: style.declarations['font-weight'] as never,
                    fontStyle: style.declarations['font-style'],
                    textTransform: style.declarations['text-transform'] as never,
                    fontSize: Math.min(26, Math.max(11, size)),
                    lineHeight: 1.25,
                  }}
                >
                  {style.name}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-chrome-muted">{Math.round(size)}px</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {system.families.length ? (
        <div className="px-3 pt-2">
          <div className="mb-1 text-[12px] text-chrome-muted">{uiText("Fonts")}</div>
          {system.families.map((family) => (
            <div key={family.key} className="flex items-baseline gap-2 text-[12px]">
              <span className="w-16 shrink-0 truncate text-chrome-muted">{family.key}</span>
              <span className="min-w-0 truncate text-chrome-fg" style={{ fontFamily: family.stack }}>
                {family.stack}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {system.spacing.length || system.radius.length ? (
        <div className="px-3 pt-2 text-[12px]">
          {system.spacing.length ? (
            <div className="flex flex-wrap gap-x-2 gap-y-0.5">
              <span className="text-chrome-muted">{uiText("Spacing")}</span>
              {system.spacing.slice(0, 12).map((entry) => (
                <span key={entry.name} title={`--${entry.name}`} className="tabular-nums text-chrome-secondary">
                  {entry.value}
                </span>
              ))}
            </div>
          ) : null}
          {system.radius.length ? (
            <div className="flex flex-wrap gap-x-2 gap-y-0.5">
              <span className="text-chrome-muted">{uiText("Radius")}</span>
              {system.radius.slice(0, 12).map((entry) => (
                <span key={entry.name} title={`--${entry.name}`} className="tabular-nums text-chrome-secondary">
                  {entry.value}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </PSection>
  );
}

/** The Theme tab body. */
export function ThemePanel() {
  const systems = useDesignSystems((s) => s.systems);
  const missing = useDesignSystems((s) => s.missing);
  const loaded = useDesignSystems((s) => s.loaded);
  const readOnly = useDocument((s) => s.readOnly);
  const agent = useAgent((s) => s.status);
  const [target, setTarget] = useState<Target>('fill');
  const [readme, setReadme] = useState<InstalledSystem | null>(null);

  if (!loaded) return <PNote className="py-3">{uiText("Reading design systems\u2026")}</PNote>;

  return (
    <div className="flex min-w-0 flex-col">
      <LookSection
        extra={(system) =>
          system ? (
            <>
              <button type="button" onClick={() => setReadme(system)} className="mx-3 mt-1.5 block text-left text-[12px] text-chrome-secondary underline underline-offset-2 hover:text-chrome-fg">
                {uiFormat`View ${systemName(system.title)} design system`}
              </button>
              <CopyStatus system={system} />
            </>
          ) : null
        }
      />
      <ColorsSection />
      {systems.length ? (
        <PSection title={uiText("Apply colors to")}>
          <PRow label={uiText("Target")}>
            <PSegments
              className="flex-1"
              value={target}
              options={[
                { value: 'fill', label: uiText('Fill'), icon: <span className="text-[12px]">{uiText("Fill")}</span> },
                { value: 'text', label: uiText('Text'), icon: <span className="text-[12px]">{uiText("Text")}</span> },
                { value: 'border', label: uiText('Border'), icon: <span className="text-[12px]">{uiText("Border")}</span> },
              ]}
              onChange={(value) => setTarget(value as Target)}
            />
          </PRow>
          <PNote className="py-0.5">{uiText("Select elements on an artboard, then pick a color or a text style.")}</PNote>
        </PSection>
      ) : (
        <PSection title={uiText("Design systems")}>
          <PNote className="py-1">{uiText("No design system is installed on this canvas. Installed systems offer their colors and text styles here and in the properties panel.")}</PNote>
          {agent.available && !readOnly ? (
            <div className="px-3 pt-1">
              <PButton onClick={() => void sendToAgent('Install a design system on this canvas (copy it under project/ds/<folder>/ and add its record to designSystems in project/canvas.json) so its colors and text styles show in the Theme tab.')}>
                <Bot className="size-3.5" /> {uiFormat`Ask ${agent.name} to add one`}
              </PButton>
            </div>
          ) : null}
        </PSection>
      )}
      {systems.map((system) => (
        <SystemCard key={system.namespace} system={system} target={target} onReadme={() => setReadme(system)} />
      ))}
      {missing.length ? <PNote className="py-2">{uiFormat`${missing.map((ns) => `ds/${ns}`).join(', ')}: listed in canvas.json, but its tokens.json is missing or unreadable.`}</PNote> : null}
      <ReadmeDialog system={readme} onClose={() => setReadme(null)} />
    </div>
  );
}
