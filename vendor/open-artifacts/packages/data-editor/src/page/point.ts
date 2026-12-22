import { readSourceAddress, stripColumnNamespace } from '@openartifactsai/data-core';
import { formatRowAddress } from '../ask/prompt.ts';

function property(value: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

function record(value: unknown): value is object {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function limit(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 600 ? clean.slice(0, 599) + '\u2026' : clean;
}

/** Keep only a small, flat row bound to a mark. D3 also binds entire series and arbitrary page objects. */
export function pointLabel(value: unknown): string {
  try {
    if (!record(value)) return '';
    const nested = property(value, 'data');
    const row = record(nested) ? nested : value;
    const fields: string[] = [];
    for (const key of Object.keys(row)) {
      const item = property(row, key);
      if (Array.isArray(item)) return '';
      if (fields.length === 12) continue;
      let text: string;
      if (item instanceof Date) text = Date.prototype.toISOString.call(item);
      else if (item === null || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') text = String(item);
      else continue;
      fields.push(`${stripColumnNamespace(key)} = ${text}`);
    }
    return fields.length < 2 ? '' : limit(fields.join(', '));
  } catch {
    return '';
  }
}

export function pointAt(hit: Element, frame: Element): string {
  if (!frame.contains(hit)) return '';
  for (let node: Element | null = hit; node && node !== frame; node = node.parentElement) {
    const address = readSourceAddress(node);
    const label = address.row === -1 ? '' : formatRowAddress(address);
    if (label) return limit(label);
    const datum = pointLabel(property(node, '__data__'));
    if (datum) return datum;
  }
  return '';
}
