import { uiFormat, uiText } from './locale.ts';
import type { SystemAnchor } from '../lib/comment-anchors.ts';

/** Only system-owned words are translated. Keep custom families and item names intact. */
export function itemLabel(anchor: SystemAnchor): string {
  if (!anchor) return uiText('Whole design system');
  const { kind, name, family } = anchor;
  switch (kind) {
    case 'token': {
      const prefix = family === 'color' ? uiText('Color')
        : family === 'type' ? uiText('Font')
        : family === 'spacing' ? uiText('Spacing')
        : family === 'radius' ? uiText('Radius')
        : family === 'shadow' ? uiText('Shadow')
        : family ? family.charAt(0).toUpperCase() + family.slice(1) : uiText('Token');
      return `${prefix} ${name}`;
    }
    case 'asset': return `${uiText('Asset')} ${name}`;
    case 'component': return `${uiText('Component')} ${name}`;
    case 'cover': return uiText('Cover');
    case 'file': return `${uiText('File')} ${name}`;
    case 'section': return name.startsWith('assets/') ? uiFormat`Asset group ${name.slice(7)}` : `${uiText('Section')} ${name}`;
    case 'style': return `${uiText('Text style')} ${name}`;
    case 'page': return uiFormat`${sectionName(name)} page`;
  }
}

export function sectionName(section: string): string {
  switch (section) {
    case 'overview': return uiText('Overview');
    case 'colors': return uiText('Colors');
    case 'typography': return uiText('Typography');
    case 'spacing': return uiText('Spacing');
    case 'radius': return uiText('Corner radius');
    case 'shadow': return uiText('Shadows');
    case 'components': return uiText('Components');
    case 'assets': return uiText('Assets');
    case 'files': return uiText('Files');
    default: return section.startsWith('family:') ? section.slice(7) : section;
  }
}
