import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { ReviewDialog } from './ReviewDialog.tsx';
import { VisualLayer } from './VisualLayer.tsx';
import { VisualView, visualKeys } from './view.ts';
import './visuals.css';

addEditorExtension({ nodeViews: { embed: (node, view, at, decorations) => new VisualView(node, view, at, decorations) }, plugins: () => [visualKeys()] });
fillSlot('layer', 'visuals', VisualLayer, 31);
fillSlot('overlay', 'review-visuals', ReviewDialog, 32);
