import { makeMotifSet } from './set.ts';
import { MOTIFS_GLOBAL } from '../runtime/kit/motif-names.ts';
import type { MakeMotifs } from '../runtime/kit/motif-host.ts';

const make: MakeMotifs = (host) => makeMotifSet(host);
Reflect.set(window, MOTIFS_GLOBAL, make);
