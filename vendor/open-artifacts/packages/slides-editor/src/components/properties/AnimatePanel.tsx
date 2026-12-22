/**
 * The Animate tab in the right-hand properties panel.
 *
 * Shows the selected object's animation controls (`data-timing`), slide
 * advance / loop controls, and the full ordered list of animations on the
 * current slide with click-step badges, reordering, and live preview.
 */

import { type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Play, Plus, Trash2 } from 'lucide-react';
import {
  TIMING_BOUNDS,
  TIMING_EASINGS,
  TIMING_EFFECTS,
  pathKey,
  samePath,
  type NodeTiming,
  type TimingEasing,
  type TimingEffect,
} from '@openartifactsai/slides-core';
import { Button } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { uiFormat, uiText } from '../../i18n/locale.ts';
import { objectName } from '../../lib/object-names.ts';
import { changeCurrent } from '../../services/commands.ts';
import { moveAnimationItem, nextAnimationStep, setNodeTiming, slideAnimations } from '../../services/animation-order.ts';
import { useView } from '../../state/view.ts';
import { IconButton, Note, NumberInput, Row, Section, Segmented, SelectInput, SwitchInput, type Option } from './kit.tsx';
import { targetLocked, type Target } from './shared.tsx';

function effectOptions(): Option<TimingEffect>[] {
  return TIMING_EFFECTS.map((effect) => ({
    value: effect,
    label: effect.charAt(0).toUpperCase() + effect.slice(1),
  }));
}

function easingOptions(): Option<TimingEasing>[] {
  return TIMING_EASINGS.map((easing) => ({
    value: easing,
    label: easing,
  }));
}

export function AnimatePanel({ target }: { target: Target | null }): ReactNode {
  const previewTiming = useView((s) => s.previewTiming);
  if (!target) return null;
  const { slide, paths, nodes } = target;
  const locked = targetLocked(target);
  const single = nodes.length === 1 ? nodes[0]! : null;
  const singlePath = nodes.length === 1 ? paths[0]! : null;
  const animations = slideAnimations(slide);

  const selectedTiming: NodeTiming | null =
    single && single.timing && single.timing !== 'none'
      ? single.timing
      : single?.buildIn
        ? {
            effect: single.buildIn.effect === 'rise' || single.buildIn.effect === 'scale' ? single.buildIn.effect : 'fade',
            step: single.buildIn.order,
          }
        : null;

  const updateSelected = (label: string, patch: Partial<NodeTiming>): void => {
    if (!singlePath || locked) return;
    changeCurrent(label, (s) => {
      const base: NodeTiming = selectedTiming ?? { effect: 'fade', step: nextAnimationStep(s), duration: 500 };
      return setNodeTiming(s, singlePath, { ...base, ...patch });
    });
  };

  const triggerPreview = (key: string): void => {
    useView.getState().setPreviewTiming(key);
    window.setTimeout(() => {
      if (useView.getState().previewTiming === key) useView.getState().setPreviewTiming(null);
    }, 1200);
  };

  return (
    <div className="flex flex-col pb-2">
      {single && singlePath ? (
        <Section
          title={uiText('Animate')}
          actions={
            selectedTiming ? (
              <IconButton
                size="sm"
                label={uiText('Play animation')}
                icon={<Play className="size-3.5" />}
                onClick={() => triggerPreview(pathKey(singlePath))}
              />
            ) : undefined
          }
        >
          {!selectedTiming ? (
            <Row>
              <Button
                size="sm"
                variant="ghost"
                disabled={locked}
                icon={<Plus className="size-3.5" />}
                className="w-full justify-center"
                onClick={() => updateSelected(uiText('Animate'), { effect: 'fade', duration: 500 })}
              >
                {uiText('Animate')}
              </Button>
            </Row>
          ) : (
            <>
              <Row label={uiText('Effect')}>
                <SelectInput<TimingEffect>
                  aria-label={uiText('Effect')}
                  disabled={locked}
                  value={selectedTiming.effect ?? 'fade'}
                  options={effectOptions()}
                  onChange={(effect) => updateSelected(uiText('Animate'), { effect })}
                />
              </Row>
              <Row label={uiText('Start')}>
                <Segmented<'click' | 'with' | 'after'>
                  aria-label={uiText('Start')}
                  value={selectedTiming.with ? 'with' : selectedTiming.auto ? 'after' : 'click'}
                  options={[
                    { value: 'click', label: uiText('On click') },
                    { value: 'with', label: uiText('With') },
                    { value: 'after', label: uiText('After') },
                  ]}
                  onChange={(mode) =>
                    updateSelected(uiText('Animate'), {
                      with: mode === 'with' ? true : undefined,
                      auto: mode === 'after' ? true : undefined,
                    })
                  }
                />
              </Row>
              <Row label={uiText('Click')}>
                <NumberInput
                  aria-label={uiText('Click')}
                  disabled={locked}
                  value={selectedTiming.step ?? 1}
                  min={0}
                  max={50}
                  onCommit={(v) => updateSelected(uiText('Animate'), { step: v ?? 1 })}
                />
              </Row>
              <Row label={uiText('Duration')}>
                <NumberInput
                  aria-label={uiText('Duration')}
                  disabled={locked}
                  value={(selectedTiming.duration ?? 500) / 1000}
                  min={TIMING_BOUNDS.durationMin / 1000}
                  max={TIMING_BOUNDS.durationMax / 1000}
                  step={0.1}
                  unit="s"
                  onCommit={(v) =>
                    updateSelected(uiText('Animate'), {
                      duration: v !== null ? Math.round(v * 1000) : 500,
                    })
                  }
                />
              </Row>
              <Row label={uiText('Delay')}>
                <NumberInput
                  aria-label={uiText('Delay')}
                  disabled={locked}
                  value={(selectedTiming.delay ?? 0) / 1000}
                  min={0}
                  max={60}
                  step={0.1}
                  unit="s"
                  onCommit={(v) =>
                    updateSelected(uiText('Animate'), {
                      delay: v ? Math.round(v * 1000) : undefined,
                    })
                  }
                />
              </Row>
              <Row label={uiText('Easing')}>
                <SelectInput<TimingEasing>
                  aria-label={uiText('Easing')}
                  disabled={locked}
                  value={selectedTiming.easing ?? 'ease-out'}
                  options={easingOptions()}
                  onChange={(easing) => updateSelected(uiText('Animate'), { easing })}
                />
              </Row>
              <Row label={uiText('Exit')}>
                <SwitchInput
                  aria-label={uiText('Exit')}
                  checked={Boolean(selectedTiming.exit)}
                  onChange={(on) => updateSelected(uiText('Animate'), { exit: on ? true : undefined })}
                />
              </Row>
              {!locked ? (
                <Row>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 className="size-3.5" />}
                    onClick={() => changeCurrent(uiText('Remove'), (s) => setNodeTiming(s, singlePath, null))}
                  >
                    {uiText('Remove')}
                  </Button>
                </Row>
              ) : null}
            </>
          )}
        </Section>
      ) : null}

      <Section
        title={uiText('Order')}
        actions={
          animations.length > 0 ? (
            <IconButton
              size="sm"
              label={uiText('Play animation')}
              icon={<Play className="size-3.5" />}
              onClick={() => triggerPreview('*')}
            />
          ) : undefined
        }
      >
        {animations.length === 0 ? (
          <Note>{uiText('Select an element to add an animation.')}</Note>
        ) : (
          <div className="flex flex-col gap-1 px-3 py-1">
            {animations.map((item, idx) => {
              const key = pathKey(item.path);
              const selected = paths.some((p) => samePath(p, item.path));
              const active = previewTiming === '*' || previewTiming === key;
              return (
                <div
                  key={key}
                  className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ${
                    selected ? 'bg-chrome-accent/15 text-chrome-fg' : 'hover:bg-chrome-hover'
                  } ${active ? 'ring-1 ring-chrome-accent' : ''}`}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
                    onClick={() => useView.getState().select([item.path])}
                  >
                    <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded bg-chrome-field px-1 text-[10px] font-medium tabular-nums text-chrome-muted">
                      {item.step}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{objectName(item.node, null, false)}</span>
                    <span className="shrink-0 text-[11px] text-chrome-muted">
                      {item.auto || item.withPrev ? item.effect : uiFormat`On click ${item.step}`}
                    </span>
                  </button>
                  <span className="sr-only">{uiFormat`Click ${item.step}`}</span>
                  {!locked ? (
                    <div className="flex shrink-0 items-center">
                      <IconButton
                        size="sm"
                        label={uiText('Move earlier')}
                        disabled={idx === 0}
                        icon={<ArrowUp className="size-3" />}
                        onClick={() => {
                          changeCurrent(uiText('Order changed'), (s) => moveAnimationItem(s, idx, -1));
                          announce(uiText('Order changed'));
                        }}
                      />
                      <IconButton
                        size="sm"
                        label={uiText('Move later')}
                        disabled={idx === animations.length - 1}
                        icon={<ArrowDown className="size-3" />}
                        onClick={() => {
                          changeCurrent(uiText('Order changed'), (s) => moveAnimationItem(s, idx, 1));
                          announce(uiText('Order changed'));
                        }}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}
