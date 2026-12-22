import player from 'lottie-web/build/player/lottie_light_canvas';
import { ANIMATION_PLAYER_GLOBAL } from '../runtime/anim/names.ts';

Reflect.set(window, ANIMATION_PLAYER_GLOBAL, player);
