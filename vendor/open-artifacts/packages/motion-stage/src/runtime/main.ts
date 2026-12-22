import { respectMotion } from './svg-motion.ts';
import type { HostToStage } from '../protocol.ts';
import { captureConsole, catchErrors } from './console.ts';
import { installFilmClock, realNow } from './determinism.ts';
import { film } from './film.ts';
import { containFocus, holdLinks, watchNavigation } from './focus.ts';
import { pullFrame } from './frame.ts';
import { guardFilm } from './guard.ts';
import { guardMarkup } from './markup-guard.ts';
import { fxRepaint } from './fx/index.ts';
import { setTitles } from './hand-titles/index.ts';
import { showTuning } from './kit/controls.ts';
import { loadFilm } from './load.ts';
import { connect, say } from './port.ts';
import { lookAt, readLayers, tryLook } from './questions.ts';
import { askRender, isPlaying, redraw, showsAsked, syncClips, takeTurn } from './render.ts';
import { scanStage } from './scan.ts';
import { makeHoldFirstDraw } from './snapshot/hold-first-draw.ts';
import { watchForcedColors } from './snapshot/serialize.ts';
import { fit, stageParts } from './stage.ts';
import { retell, setTextsGuard, setWatch, tellTexts } from './texts.ts';
import { setTyping, untype } from './typing/index.ts';

// Both are taken before the film clock and the film's own code can replace what they read.
const hold = makeHoldFirstDraw();
watchForcedColors();
respectMotion(document);
installFilmClock();
watchNavigation();
captureConsole();
catchErrors();
containFocus();
holdLinks();
guardMarkup();
guardFilm();
setTextsGuard(showsAsked);

window.addEventListener('resize', () => {
  fit();
  fxRepaint(realNow);
  retell();
});

/** What is laid over the film, drawn again on the moment on show without rendering the film. */
function drawLaid(): void {
  const parts = stageParts();
  if (!film.loaded || parts === null) return;
  film.laid?.draw(film.played, parts.stage);
  if (!isPlaying()) void syncClips('hold');
}

function dispatch(message: HostToStage): void {
  switch (message.type) {
    case 'load':
      void loadFilm(message.film, hold);
      return;
    case 'render':
      film.pace = message.playing && message.pace !== undefined ? message.pace : 1;
      askRender({ t: message.t, seq: message.seq, playing: message.playing });
      return;
    case 'mode':
      film.mode = message.mode;
      if (film.loaded) redraw();
      return;
    case 'frame':
      pullFrame(message);
      return;
    case 'watch':
      setWatch(message.on, message.places);
      // Before the page's first render of a load the stage shows moment 0, which it never asked for: that render tells.
      if (showsAsked()) tellTexts();
      return;
    case 'scan':
      scanStage();
      return;
    case 'layers':
      readLayers(message);
      return;
    case 'retouch':
      tryLook(message.record);
      return;
    case 'captions': {
      film.captionOverride = message.show;
      const stage = stageParts()?.stage;
      if (stage) film.captions?.draw(film.played, stage, message.show ?? !film.meta?.captionsOff);
      return;
    }
    case 'laid':
      film.laid?.set(message.record);
      drawLaid();
      return;
    case 'look':
      lookAt(message);
      return;
    case 'tune':
      if (film.kit) {
        showTuning(film.kit, message.text);
        if (film.loaded) redraw();
      }
      return;
    case 'titles':
      untype();
      takeTurn(async () => setTitles(message.text));
      return;
    case 'typing':
      setTyping(message.ask);
      return;
    case 'ping':
      say({ type: 'pong' });
      return;
    default: {
      const never: never = message;
      void never;
    }
  }
}

connect(dispatch);
