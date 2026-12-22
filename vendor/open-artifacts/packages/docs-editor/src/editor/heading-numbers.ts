/**
 * Hierarchical heading numbering: headings marked with `attrs.numbered === 1` receive automatic section numbers
 * (`1.`, `1.1`, `1.2`, `2.`) via ProseMirror node decorations (`data-heading-no` + `--heading-no`).
 */
import { headingLabels } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

export interface NumberedHeadingEntry {
  pos: number;
  nodeSize: number;
  level: number;
  label: string;
}

/** Computes hierarchical labels (`1.`, `1.1`, `1.2.1`) for every numbered heading in `doc`. */
export function computeHeadingNumbers(doc: PMNode): NumberedHeadingEntry[] {
  const entries: Omit<NumberedHeadingEntry, 'label'>[] = [];
  doc.descendants((node, pos) => {
    const level = node.attrs.heading;
    if (node.type.name === 'paragraph' && node.attrs.numbered === 1 && Number.isInteger(level) && level >= 1 && level <= 6) {
      entries.push({ pos, nodeSize: node.nodeSize, level });
    }
    return !node.isTextblock;
  });
  const labels = headingLabels(entries.map(entry => entry.level));
  return entries.map((entry, index) => ({ ...entry, label: labels[index]! }));
}

function buildDecorations(doc: PMNode): DecorationSet {
  const entries = computeHeadingNumbers(doc);
  if (!entries.length) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    entries.map(entry =>
      Decoration.node(entry.pos, entry.pos + entry.nodeSize, {
        'data-heading-no': entry.label,
        style: `--heading-no: "${entry.label}"`,
      }),
    ),
  );
}

const headingNumbersKey = new PluginKey<DecorationSet>('docHeadingNumbers');

export function headingNumbersPlugin(): Plugin {
  return new Plugin<DecorationSet>({
    key: headingNumbersKey,
    state: {
      init: (_config, state) => buildDecorations(state.doc),
      apply: (tr, prev, _oldState, nextState) => (tr.docChanged ? buildDecorations(nextState.doc) : prev),
    },
    props: {
      decorations: state => headingNumbersKey.getState(state) ?? DecorationSet.empty,
    },
  });
}
