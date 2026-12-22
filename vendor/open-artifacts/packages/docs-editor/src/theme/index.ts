/**
 * Registers the Theme & Format right-hand panel, the Format ("Aa") trigger in the foot bar, and the Theme row in More.
 */
import { fillSlot } from '../app/slots.ts';
import { FormatFootButton, RightPanel, ThemeMoreRow } from './RightPanel.tsx';

fillSlot('foot', 'theme-format', FormatFootButton, 25);
fillSlot('more', 'doc-theme', ThemeMoreRow, 10);
fillSlot('rail', 'theme-right-panel', RightPanel, 15);
