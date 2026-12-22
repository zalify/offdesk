/**
 * The words a screen reader hears for an object on the slide: what kind of
 * thing it is, what it holds, where it sits among its neighbours, and
 * whether it is locked ("Image, no alt text, 2 of 5", "Heading, “Q3 plan”").
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { contextKind, isDecorative, isUndescribed, nodeText, SHAPE_LABELS, truncate, VIDEO_PROVIDER_LABELS, type SlideNode } from '@openartifactsai/slides-core';

/** The kinds an object is named by. */
export type ObjectKind = 'heading' | 'text' | 'video' | 'image' | 'icon' | 'shape' | 'chart' | 'web embed' | 'table' | 'group' | 'layered group' | 'spacer';

const KIND_NAMES: Record<ObjectKind, string> = {
  heading: uiText('Heading'),
  text: uiText('Text'),
  video: uiText('Video'),
  image: uiText('Image'),
  icon: 'Icon',
  shape: uiText('Shape'),
  chart: uiText('Chart'),
  'web embed': uiText('Web embed'),
  table: uiText('Table'),
  group: uiText('Group'),
  'layered group': uiText('Layered group'),
  spacer: uiText('Spacer'),
};

/** Quoted words run this long at most. */
const QUOTE_MAX = 60;

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
const quote = (text: string): string => `“${truncate(text, QUOTE_MAX)}”`;

/** What kind of object `node` is. */
export function objectKind(node: SlideNode): ObjectKind {
  switch (node.kind) {
    case 'text':
      return node.tag === 'p' ? 'text' : 'heading';
    case 'list':
    case 'textbox':
      return 'text';
    case 'image':
      return node.video ? 'video' : 'image';
    case 'svg':
      return 'image';
    case 'icon':
      return 'icon';
    case 'shape':
    case 'connector':
    case 'rule':
      return 'shape';
    case 'chart':
      return 'chart';
    case 'embed':
      return 'web embed';
    case 'table':
      return 'table';
    case 'box': {
      const kind = contextKind(node);
      if (kind === 'spacer') return 'spacer';
      if (kind === 'overlay' && !node.group) return 'layered group';
      return 'group';
    }
  }
}

/** A box lays its children out side by side (a flex box without a direction is a row). */
function flowsInRow(style: Readonly<Record<string, string | undefined>>): boolean {
  return (style['flex-direction'] ?? (style['display'] === 'flex' ? 'row' : 'column')).trim().startsWith('row');
}

/** The first words inside a group, if any. */
function firstWords(nodes: readonly SlideNode[]): string | undefined {
  for (const node of nodes) {
    if (node.kind === 'box') {
      const inner = firstWords(node.children);
      if (inner) return inner;
      continue;
    }
    if (node.kind === 'text' || node.kind === 'list' || node.kind === 'textbox' || node.kind === 'shape') {
      const text = squash(nodeText(node));
      if (text) return text;
    }
  }
  return undefined;
}

/** What `node` holds, in words; empty when there is nothing to say. */
export function objectContent(node: SlideNode): string {
  switch (node.kind) {
    case 'text':
    case 'list':
    case 'textbox': {
      const text = squash(nodeText(node));
      return text === '' ? uiText('Empty') : quote(text);
    }
    case 'image': {
      const alt = squash(node.alt ?? '');
      if (alt === '' && node.video?.link) return VIDEO_PROVIDER_LABELS[node.video.link.provider];
      const bare = alt === '' && !isDecorative(node) && Boolean(node.src) && !node.video;
      if (isUndescribed(node) || bare) return uiText('no alt text');
      if (isDecorative(node)) return uiText('decorative');
      return alt === '' ? uiText('No description') : quote(alt);
    }
    case 'svg':
      return isDecorative(node) ? uiText('decorative') : node.alt ? quote(squash(node.alt)) : node.missingAlt ? uiText('no alt text') : uiText('No description');
    case 'icon':
      return node.name.replace(/-/g, ' ') || uiText('Unnamed');
    case 'shape': {
      const text = squash(nodeText(node));
      const name = uiText(SHAPE_LABELS[node.shape]);
      return text ? `${name}, ${quote(text)}` : name;
    }
    case 'connector':
      return uiText('Connector');
    case 'rule':
      return uiText('Line');
    case 'chart':
      return node.chart.title ? quote(squash(node.chart.title)) : uiText('Chart');
    case 'embed':
      return node.scene ? uiText('Code frame') : uiText('Interactive content');
    case 'table': {
      const columns = Math.max(0, ...node.rows.map((row) => row.cells.length));
      const rows = node.rows.length === 1 ? uiText('1 row') : uiFormat`${node.rows.length} rows`;
      const cols = columns === 1 ? uiText('1 column') : uiFormat`${columns} columns`;
      return `${rows}, ${cols}`;
    }
    case 'box': {
      const kind = contextKind(node);
      if (kind === 'spacer') return '';
      const stops = node.children.filter((child) => contextKind(child) !== 'spacer').length;
      let shape: string;
      if (node.group) shape = node.children.length === 1 ? uiText('1 object') : uiFormat`${node.children.length} objects`;
      else if (kind === 'grid') shape = uiFormat`Grid of ${stops}`;
      else if (kind === 'overlay') shape = stops === 1 ? uiText('Stack of 1 layer') : uiFormat`Stack of ${stops} layers`;
      else shape = flowsInRow(node.style) ? uiFormat`Row of ${stops}` : uiFormat`Column of ${stops}`;
      const text = firstWords(node.children);
      return text === undefined ? shape : `${shape}, ${quote(text)}`;
    }
  }
}

/** Where an object sits among the objects at its level (index from 0). */
export interface ObjectPlace {
  index: number;
  count: number;
}

/** The name of `node`: kind, content, place and lock. */
export function objectName(node: SlideNode, place: ObjectPlace | null, locked: boolean): string {
  const kind = KIND_NAMES[objectKind(node)];
  const content = objectContent(node);
  const name = content === '' ? kind : place === null ? `${kind}, ${content}` : uiFormat`${kind}, ${content}, ${place.index + 1} of ${place.count}`;
  return locked ? uiFormat`${name}, locked` : name;
}

/** Announce the kind that was removed, without repeating the object's contents. */
export function deletedObjectsWords(count: number, node?: SlideNode): string {
  const what = node && count === 1 ? KIND_NAMES[objectKind(node)] : uiFormat`${count} elements`;
  return uiFormat`${what} deleted`;
}

/** Said when several objects are selected: how many, then the one just reached. */
export function selectedObjectsWords(count: number, name: string): string {
  return count > 1 ? uiFormat`${count} objects selected; ${name}` : name;
}
