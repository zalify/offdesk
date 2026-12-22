/**
 * Properties panel section for editing structured diagrams (`<div data-group data-diagram>`).
 */

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, IndentDecrease, IndentIncrease, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import {
  addDiagramStep,
  isDiagramNode,
  moveDiagramStep,
  readDiagramSteps,
  reflowDiagram,
  removeDiagramStep,
  setDiagramStepLevel,
  updateNodeAt,
  type BoxNode,
  type DiagramKind,
  type SlideNode,
} from '@openartifactsai/slides-core';
import { Button } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { ChromeMenu, ChromeMenuItem } from '@openartifactsai/editor-kit/react';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { changeCurrent } from '../services/commands.ts';
import { Note, Row, Section, SelectInput, TextInput, type Option } from '../components/properties/kit.tsx';
import { targetLocked, type Target } from '../components/properties/shared.tsx';

function diagramKindOptions(): Option<DiagramKind>[] {
  return [
    { value: 'list', label: uiText('List') },
    { value: 'row', label: uiText('Row') },
    { value: 'steps', label: uiText('Process') },
    { value: 'grid', label: uiText('Grid') },
    { value: 'cycle', label: uiText('Cycle') },
    { value: 'hub', label: uiText('Hub') },
    { value: 'tree', label: uiText('Tree') },
    { value: 'pyramid', label: uiText('Pyramid') },
    { value: 'venn', label: uiText('Venn') },
  ];
}

function setNodeTextLabel(node: SlideNode, label: string): SlideNode {
  if (node.kind === 'text') return { ...node, runs: [{ text: label }] };
  if (node.kind === 'shape' && node.label && node.label.kind === 'text') {
    return { ...node, label: { ...node.label, runs: [{ text: label }] } };
  }
  if (node.kind === 'box') {
    const idx = node.children.findIndex((c) => c.kind === 'text');
    if (idx >= 0) {
      const next = [...node.children];
      const existing = next[idx]!;
      if (existing.kind === 'text') next[idx] = { ...existing, runs: [{ text: label }] };
      return { ...node, children: next };
    }
  }
  return node;
}

function updateStepLabel(diagram: BoxNode, stepIndex: number, text: string): BoxNode {
  let seen = 0;
  return {
    ...diagram,
    children: diagram.children.map((child) => {
      if (child.kind === 'connector') return child;
      const cur = seen++;
      return cur === stepIndex ? setNodeTextLabel(child, text) : child;
    }),
  };
}

export function DiagramSection({ target }: { target: Target }): ReactNode {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  if (target.nodes.length !== 1 || !isDiagramNode(target.nodes[0])) return null;
  const diagram = target.nodes[0];
  const path = target.paths[0]!;
  const locked = targetLocked(target);
  const steps = readDiagramSteps(diagram);
  const kind = diagram.diagram;
  const supportsIndent = kind === 'tree' || kind === 'list';

  const commit = (label: string, fn: (d: BoxNode) => BoxNode, coalesce?: string): void => {
    if (locked) return;
    changeCurrent(
      label,
      (slide) => updateNodeAt(slide, path, (node) => (isDiagramNode(node) ? fn(node) : node)),
      coalesce ? { coalesce } : {},
    );
  };

  const focusStep = (index: number): void => {
    requestAnimationFrame(() => inputRefs.current[index]?.focus());
  };

  const addAfter = (afterIndex: number, level = 0): void => {
    const nextNum = steps.length + 1;
    const label = uiFormat`Step ${nextNum}`;
    commit(uiText('Add step'), (d) => addDiagramStep(d, label, { afterIndex, level }));
    announce(uiFormat`Step ${afterIndex + 2} added`);
    focusStep(afterIndex + 1);
  };

  const removeAt = (index: number): void => {
    if (steps.length <= 1) return;
    commit(uiText('Remove step'), (d) => removeDiagramStep(d, index));
    announce(uiText('Step removed'));
    focusStep(Math.max(0, index - 1));
  };

  const moveAt = (index: number, delta: -1 | 1): void => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= steps.length) return;
    commit(delta < 0 ? uiText('Move earlier') : uiText('Move later'), (d) => moveDiagramStep(d, index, delta));
    announce(uiFormat`Now step ${nextIdx + 1}`);
    focusStep(nextIdx);
  };

  const indentAt = (index: number, delta: -1 | 1): void => {
    const step = steps[index];
    if (!step) return;
    const nextLevel = Math.max(0, Math.min(3, step.level + delta));
    if (nextLevel === step.level) return;
    commit(delta > 0 ? uiText('Indent') : uiText('Outdent'), (d) => setDiagramStepLevel(d, index, nextLevel));
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      addAfter(index, steps[index]?.level ?? 0);
    } else if (e.key === 'Tab' && supportsIndent) {
      e.preventDefault();
      indentAt(index, e.shiftKey ? -1 : 1);
    }
  };

  return (
    <Section title={uiText('Diagram')}>
      <Row label={uiText('Type')}>
        <SelectInput<DiagramKind>
          aria-label={uiText('Diagram type')}
          disabled={locked}
          value={kind ?? null}
          placeholder={uiText('Diagram type')}
          options={diagramKindOptions()}
          onChange={(next) => commit(uiText('Diagram type'), (d) => reflowDiagram(d, next))}
        />
      </Row>
      {!kind ? (
        <Note>{uiText('Pick a type to add or remove steps.')}</Note>
      ) : (
        <div className="flex flex-col gap-1.5 px-4 py-1">
          <div className="flex items-center justify-between text-[12px] text-chrome-muted">
            <span>{uiText('Edit steps')}</span>
            {!locked ? (
              <Button size="sm" variant="ghost" icon={<Plus className="size-3" />} onClick={() => addAfter(steps.length - 1, 0)}>
                {uiText('Add step')}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            {steps.map((step, i) => (
              <div key={step.id} className="flex items-center gap-1" style={{ paddingLeft: supportsIndent ? `${step.level * 12}px` : undefined }}>
                <TextInput
                  ref={(el) => {
                    inputRefs.current[i] = el;
                  }}
                  aria-label={uiFormat`Step ${i + 1}`}
                  disabled={locked}
                  value={step.label}
                  onChange={(e) => commit(uiText('Edit steps'), (d) => updateStepLabel(d, i, e.target.value), `diagram-step:${i}`)}
                  onKeyDown={(e) => handleKeyDown(i, e)}
                  className="min-w-0 flex-1"
                />
                {!locked ? (
                  <ChromeMenu
                    align="end"
                    tip={{ label: uiText('Step options') }}
                    trigger={
                      <button
                        type="button"
                        aria-label={uiText('Step options')}
                        className="flex size-6 shrink-0 items-center justify-center rounded text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    }
                  >
                    <ChromeMenuItem onSelect={() => addAfter(i, step.level)}>
                      <Plus className="size-3.5" />
                      {uiText('Add step')}
                    </ChromeMenuItem>
                    {supportsIndent ? (
                      <ChromeMenuItem onSelect={() => addAfter(i, Math.min(3, step.level + 1))}>
                        <IndentIncrease className="size-3.5" />
                        {uiText('Add substep')}
                      </ChromeMenuItem>
                    ) : null}
                    <ChromeMenuItem disabled={i === 0} onSelect={() => moveAt(i, -1)}>
                      <ArrowUp className="size-3.5" />
                      {uiText('Move earlier')}
                    </ChromeMenuItem>
                    <ChromeMenuItem disabled={i === steps.length - 1} onSelect={() => moveAt(i, 1)}>
                      <ArrowDown className="size-3.5" />
                      {uiText('Move later')}
                    </ChromeMenuItem>
                    {supportsIndent ? (
                      <>
                        <ChromeMenuItem disabled={step.level >= 3} onSelect={() => indentAt(i, 1)}>
                          <IndentIncrease className="size-3.5" />
                          {uiText('Indent')}
                        </ChromeMenuItem>
                        <ChromeMenuItem disabled={step.level <= 0} onSelect={() => indentAt(i, -1)}>
                          <IndentDecrease className="size-3.5" />
                          {uiText('Outdent')}
                        </ChromeMenuItem>
                      </>
                    ) : null}
                    <ChromeMenuItem disabled={steps.length <= 1} onSelect={() => removeAt(i)}>
                      <Trash2 className="size-3.5" />
                      {uiText('Remove step')}
                    </ChromeMenuItem>
                  </ChromeMenu>
                ) : null}
              </div>
            ))}
          </div>
          <Note className="px-0 pt-1">
            {supportsIndent
              ? uiText('Enter adds a step. Tab indents it. Esc, then Tab, moves on.')
              : uiText('Enter adds a step.')}
          </Note>
        </div>
      )}
    </Section>
  );
}
