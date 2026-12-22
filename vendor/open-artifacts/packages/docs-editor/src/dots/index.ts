/** The dots beside a picture, a code block or a panel: drag to move it, click for its menu. */
import { fillSlot } from '../app/slots.ts';
import { BlockDots } from './BlockDots.tsx';
import './dots.css';

fillSlot('layer', 'block-dots', BlockDots, 5);
