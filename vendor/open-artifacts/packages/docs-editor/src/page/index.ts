/** The page's own controls: the zoom in its top right card. */
import { fillSlot } from '../app/slots.ts';
import { ZoomControl } from './ZoomControl.tsx';

fillSlot('pageBar', 'zoom', ZoomControl, 95);
