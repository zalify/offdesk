import {
  HAND_TITLES_MODULE,
  LAID_MODULE,
  heardTakeLines,
  narrationChoices,
  laidScoreMix,
  laidVideoLines,
  takeHushSpans,
  narrationHush,
  parseLaidRecord,
  parseRetouchedRecord,
  readFilmSpeed,
  soundWithLaid,
  soundInPreview,
  withMusicTake,
} from '@openartifactsai/motion-core';
import type { FilmSeconds, LaidPart, LaidPlan, LaidRecord, PlaySeconds, ScoreData } from '@openartifactsai/motion-core';
import type { Chapter, NarrationReport, PlayedNarrationLine, StageFilm, StageMeta } from '../protocol.ts';
import { addAssets, assetUrl } from './assets.ts';
import { captionLayer, readNarration, type CaptionLine } from './captions.ts';
import { addClipCaptions, type LaidCaptions } from './clip-captions.ts';
import { narrationOverlaps, playedClipSound, soundingClips } from './clips.ts';
import { errorPhase, failedToLoad, reportError, setErrorPhase, setLateHandler, thrownLine } from './console.ts';
import { chaptersOf, readCut } from './cut.ts';
import type { Cut } from './film.ts';
import { shiftScriptClock } from './script-scope.ts';
import { filmTime, realNow, reseed, setFilmTime } from './determinism.ts';
import { film } from './film.ts';
import { fillStacks, fontFamilies, fontsIn, resetFonts } from './fonts.ts';
import { slotFamilies } from './slot-fonts.ts';
import { installFx, namesFx, ownsFx } from './fx/index.ts';
import { mixRgb, toHex } from './fx/color.ts';
import { readColor } from './fx/css-color.ts';
import { makeLayer } from './fx/paint.ts';
import { setTitles } from './hand-titles/index.ts';
import { holdEntrances } from './held.ts';
import { laidParts, makeLaidLayer } from './laid/layer.ts';
import { languageTag } from './clips.ts';
import { attachCards, registerCards } from './cards/index.ts';
import { makeKit } from './kit/index.ts';
import type { Kit } from './kit/index.ts';
import { addModules, findModule, injectScript, setScriptKit, tryScript } from './modules.ts';
import { say } from './port.ts';
import { scoreCues, scoreFiles, shapeScore } from './score-edits.ts';
import { filmParts, playedScore, plainClock, sceneClock } from './recut.ts';
import type { SceneClock } from './recut.ts';
import { forgetReading } from './layers/scan.ts';
import { installPlanRunner } from './plan.ts';
import { takeRecord } from './questions.ts';
import { afterSample, busy, hasPending, isPlaying, onShow, renderAt, renderState, showsAsked, syncClips, unretouched } from './render.ts';
import { noteBox } from './retouch/retouch.ts';
import { recordScore } from './score.ts';
import { scanStage } from './scan.ts';
import { adjustLens } from './kit/lens-effects.ts';
import { adjustment, markEffect } from './kit/controls.ts';
import { installScenes } from './scenes/install.ts';
import type { HoldFirstDraw } from './snapshot/hold-first-draw.ts';
import { setPlateHold } from './snapshot/plate.ts';
import { sketchScene } from './sketch/pen.ts';
import { buildStage, builtStage } from './stage.ts';
import { stageSize } from './stage-size.ts';
import { tellTexts } from './texts.ts';
import { installAnimationPlayer } from './anim/index.ts';
import { namesAnimFile } from './anim/names.ts';
import { forgetMotifs, installMotifs } from './kit/motif-host.ts';
import { namesMotifs } from './kit/motif-names.ts';

const messageOf = (error: unknown): string => String(error instanceof Error ? error.message : error);

let begun = false;

/**
 * Told of each scene's box as it comes up: the classes in it, so a class counts as an element's own alike in every
 * runner. Noted whether or not the film came with the record of what a person did by hand to how things look: the
 * editor's stage is given that after, and may be given one for the first time while it is open.
 */
export function sceneBox(node: HTMLElement): void {
  try {
    noteBox(node);
  } catch {
    unretouched();
  }
}

/**
 * What a person did to the scenes by hand moves what the page is told (length, chapters, score), never what the
 * cut sees. A fault costs their changes, not the film.
 */
function recut(cut: Cut, chapters: readonly Chapter<FilmSeconds>[], ids: readonly string[] | null): SceneClock {
  const record = findModule('recut.json');
  try {
    const clock = sceneClock(filmParts(cut.duration, chapters, ids), record ? record.text : null);
    if (clock.aside) console.info('a person’s scene lengths (modules/recut.json) would take the film past 300 s, so every scene plays at its own length.');
    if (clock.moved)
      console.info(
        'a person changed scene lengths (modules/recut.json): the film plays ' +
          clock.duration +
          ' s, its own time is ' +
          Math.round(cut.duration * 1e6) / 1e6 +
          ' s. Times given to and by this player are as played; render(t) and scenes.json are the film’s own. meta.parts lists both.',
      );
    return clock;
  } catch {
    if (record) console.warn('what a person did to the scenes (modules/recut.json) could not be applied, so the film plays as written.');
    return plainClock(cut.duration);
  }
}

function recordedScore(cut: Cut, kit: Kit): ScoreData | null {
  const write = cut.score;
  if (!write) return null;
  try {
    return recordScore((builder) => {
      write(builder, kit);
    });
  } catch (error) {
    console.error('score(S) threw: ' + messageOf(error));
    return null;
  }
}

/** The music variation picked in laid.json, once its module has run: its score, or null when it wrote none. */
interface TakenVariation {
  take: number;
  write: ((builder: unknown) => void) | null;
}

function handLaid(): LaidRecord | null {
  const laid = findModule(LAID_MODULE);
  if (!laid) return null;
  try {
    return parseLaidRecord(laid.text);
  } catch {
    return null;
  }
}

/**
 * The score as a person set it in laid.json: a picked variation's notes and drums over score.js's effects, and the
 * music and the effects at their levels. Every event stays at any level, so loudness is measured on the whole mix.
 */
function handScore(score: ScoreData | null, taken: TakenVariation | null, record: LaidRecord | null): ScoreData | null {
  if (score === null) return null;
  let played = score;
  if (taken !== null) {
    const module = `score-${taken.take}.js`;
    try {
      const write = taken.write;
      if (write === null) throw new Error('it calls no kit.score');
      const variation = recordScore((builder) => write(builder));
      const mixed = withMusicTake(score, variation, taken.take);
      if (mixed.droppedEffects) console.warn(`${module}: its effects and beds are not played; score.js’s play with every variation`);
      if (mixed.score === null) throw new Error('it has no notes or drums');
      played = mixed.score;
    } catch (error) {
      played = { ...score, failed: taken.take };
      console.error(`${module} could not be played, so the music of score.js plays: ${messageOf(error)}`);
    }
  }
  const mix = laidScoreMix(record);
  if (mix !== undefined) played = { ...played, mix };
  if (played.take !== undefined || mix !== undefined) {
    const music = played.take !== undefined ? `score-${played.take}.js` : 'the score';
    console.info(`the score was changed by hand (modules/laid.json): the music of ${music} plays at level ${mix?.music ?? 1}, the effects at ${mix?.effects ?? 1}.`);
  }
  return played;
}

/** What the laid videos and the heard takes say, and where the agent's lines then go unshown. */
function laidCaptions(record: LaidRecord | null, plan: LaidPlan, parts: LaidPart[]): LaidCaptions {
  if (record === null) return { lines: [], hushed: [] };
  return { lines: [...laidVideoLines(plan.shown, languageTag), ...heardTakeLines(record, parts)], hushed: takeHushSpans(record, parts) };
}

/** The cut's narration: what the host plays (`report`), and every line it shows as a caption, those with no recording too. */
interface FilmNarration {
  report: NarrationReport;
  captions: CaptionLine[];
}

function narrationOf(cut: Cut, given: StageFilm, clock: SceneClock): FilmNarration | null {
  const limits = given.narration;
  if (!limits || cut.narration === undefined || cut.narration === null) return null;
  try {
    const clips = new Set(given.assets.filter((asset) => asset.mime.startsWith('video/')).map((asset) => asset.name));
    const read = readNarration(cut.narration, cut.duration, limits, clips);
    if (!read) return null;
    // A line starts on the action it speaks of, so its start moves with the picture; its length is the take's own.
    const lines: PlayedNarrationLine[] = read.lines
      .filter((line) => !clock.hides(line.at))
      .map((line) => ({
        at: clock.back(line.at),
        dur: line.dur,
        text: line.text,
        audio: line.audio,
        ...(line.from !== undefined ? { from: line.from } : {}),
      }))
      .sort((a, b) => a.at - b.at);
    const unvoiced = read.unvoiced.filter((line) => !clock.hides(line.at)).map((line) => ({ at: clock.back(line.at), dur: line.dur, text: line.text }));
    const captions: CaptionLine[] = [...lines, ...unvoiced].sort((a, b) => a.at - b.at);
    if (read.captions === false) return { report: { lines, duck: read.duck }, captions: [] };
    film.captions = captionLayer(captions, read.captions.style, Math.min(cut.width, cut.height), fontFamilies.sans);
    return { report: { lines, duck: read.duck }, captions };
  } catch (error) {
    film.captions = null;
    console.error('the narration could not be read, so the film plays without it: ' + messageOf(error));
    return null;
  }
}

/**
 * A sample the first frame's draw began: once it has painted, the moment on show is drawn again, unless a frame is on
 * its way or a pull holds the stage, and the clips and the words follow it. After 'ready': the page takes an error
 * before it for a failed load.
 */
function afterReady(sampled: boolean): void {
  const again = afterSample(sampled, onShow, () => !hasPending() && !busy.framing);
  if (!again) return;
  const after = (): void => {
    try {
      if (!hasPending() && !busy.framing && !isPlaying()) void syncClips('hold');
      // The words wait for the page's first render: until then the stage shows moment 0, which it never asked for.
      if (showsAsked()) tellTexts();
    } catch {
      // The next frame does it.
    }
  };
  void again.then((a) => {
    if (a.q)
      a.q.then(after, (error: unknown) => {
        reportError(errorPhase(), error);
        after();
      });
    else after();
  });
}

/** Runs the film's script, builds its stage, records its score and draws its first frame; then says 'ready'. */
export async function loadFilm(given: StageFilm, hold: HoldFirstDraw): Promise<void> {
  if (begun) {
    reportError('load', new Error('already loaded; mount a fresh runner'));
    return;
  }
  begun = true;
  const began = realNow();
  try {
    resetFonts();
    setPlateHold(hold, given.clippedTextWaitMs);
    film.mode = given.mode;
    addAssets(given.assets, given.unlinked);
    addModules(given.modules);
    registerCards(given.modules);
    fillStacks(given.faces, slotFamilies(given.modules, assetUrl, new Set(given.assets.filter((asset) => asset.upright === true).map((asset) => asset.name))));
    const texts = [given.script, ...given.modules.map((module) => module.text)];
    if (namesAnimFile(texts)) installAnimationPlayer(given.animPlayer ?? null);
    if (namesFx(texts) && !ownsFx(texts)) installFx({ filmTime, reseed, ground: () => getComputedStyle(builtStage().stage).backgroundColor, fit: () => stageSize.fit });
    const kit = makeKit();
    installPlanRunner(window, {
      hex: (css) => toHex(readColor(css)),
      mix: (a, b, k) => {
        const [ar, ag, ab] = readColor(a);
        const [br, bg, bb] = readColor(b);
        return toHex(mixRgb([ar, ag, ab], [br, bg, bb], k));
      },
      canvas: makeLayer,
      kit: () => kit,
      lens: (id, time, view, explicit) => adjustLens(kit, id, time, view, explicit),
      adjustment: (name, scene) => adjustment(kit, name, scene),
      mark: (id) => markEffect(kit, id),
      tracking: () => film.meta === null,
    });
    let taken: TakenVariation | null = null;
    const scenes = installScenes(kit, {
      run: (name, scopedKit, own) => {
        const module = findModule(name);
        return module ? tryScript(module.text, 'module ' + name, scopedKit, own) : new Error('no module ' + name);
      },
      reseed,
      thrownAt: thrownLine,
      late: setLateHandler,
      now: realNow,
      resetFx: () => builtStage().fxWatch.reset(),
      voice: given.narration !== null,
      box: sceneBox,
      sketch: sketchScene,
      mode: () => film.mode,
      take: () => handLaid()?.music?.take ?? 1,
      taken: (take, write) => {
        taken = { take, write };
      },
    });
    Object.assign(kit, scenes.api);
    if (namesMotifs(texts)) installMotifs(kit, given.motifs ?? null, scenes.mounting);
    else forgetMotifs();
    setScriptKit(kit);
    film.kit = kit;
    buildStage(1920, 1080, '#ffffff');
    setErrorPhase('load');
    shiftScriptClock(0, '');
    setFilmTime(0 as FilmSeconds);
    Reflect.set(window, 'CUT', undefined);
    injectScript(given.script, 'cut.js');
    // The SyntaxError or throw was reported with its line.
    if (failedToLoad()) return;
    if (builtStage().stage.childNodes.length > 3) console.warn('cut.js built DOM at top level; it is discarded when the stage is sized, so build the scene in init(kit)');
    const cut = readCut(Reflect.get(window, 'CUT'));
    if (typeof cut === 'string') {
      reportError('load', new Error(cut));
      return;
    }
    film.cut = cut;
    const { stage } = buildStage(cut.width, cut.height, cut.background);
    // Fonts are in before init() measures anything.
    await fontsIn();
    attachCards(builtStage());
    if (cut.init) await cut.init(kit);
    try {
      await document.fonts.ready;
    } catch {
      // No font loading API: carry on.
    }
    // The pictures that scenes come on over, made while nothing is on show yet.
    await holdEntrances(scenes.entrances);
    const painted = getComputedStyle(stage);
    const states = scenes.states();
    const chapters = chaptersOf(cut);
    // The picture's hits follow score.js's drums, whichever music plays.
    const score = recordedScore(cut, kit);
    film.score = score;
    film.scored = true;
    const clock = recut(cut, chapters, states ? states.map((state) => state.id) : null);
    if (clock.moved) film.clock = clock;
    const meta: StageMeta = {
      width: cut.width,
      height: cut.height,
      fps: cut.fps,
      duration: clock.moved ? clock.duration : (cut.duration as PlaySeconds),
      filmDuration: cut.duration as FilmSeconds,
      chapters: chapters
        .map((chapter) => {
          const part = clock.parts.find((each) => Math.abs(each.a0 - chapter.t) <= 0.05 && each.own === chapter.label);
          return { t: clock.back(chapter.t), label: part ? part.label : chapter.label };
        })
        .sort((a, b) => a.t - b.t),
      scenes: states,
      background: [painted.backgroundColor, painted.backgroundImage],
      parts: clock.parts,
      entrances: scenes.entrances.all(),
    };
    const speed = readFilmSpeed(cut.speed, meta.duration);
    if (speed !== 1) meta.speed = speed;
    film.meta = meta;
    // No record clears one: a look may have been tried ahead of the load.
    const looks = findModule('retouched.json');
    takeRecord(looks ? parseRetouchedRecord(looks.text) : null);
    setTitles(findModule(HAND_TITLES_MODULE)?.text ?? null);
    forgetReading();
    const said = narrationOf(cut, given, clock);
    const narration = said?.report ?? null;
    if (narration) meta.narrators = narrationChoices(cut.narration);
    const laidRecord = handLaid();
    film.laid = makeLaidLayer(laidRecord, clock.parts);
    addClipCaptions(cut, said?.captions ?? [], clock, laidCaptions(laidRecord, film.laid.plan, laidParts(clock.parts)));
    if (film.captions?.cues.length) meta.captionCues = film.captions.cues;
    if (laidRecord?.captions?.off) meta.captionsOff = true;
    const hush = narration === null || laidRecord === null ? null : narrationHush(laidRecord, laidParts(clock.parts));
    setErrorPhase('render');
    const sampled = renderState.gavePromise;
    // track() catches this promise's failure, so the window never hears of it: it is reported here.
    renderAt(0 as PlaySeconds)?.then(undefined, (error: unknown) => reportError(errorPhase(), error));
    void syncClips('hold');
    scanStage();
    // After the first render: a clip that render moves with kit.seek is known by now.
    const sounding = soundingClips(cut.duration);
    for (const overlap of narrationOverlaps(cut.narration, sounding)) console.warn(overlap);
    const own = playedClipSound(sounding, clock);
    const clips = laidRecord === null ? own : soundWithLaid(own, laidRecord, laidParts(clock.parts), film.laid.plan.sounds);
    const heard = handScore(score, taken, laidRecord);
    const played = heard
      ? shapeScore(
          playedScore(scoreCues(heard, filmParts(cut.duration, chapters, states?.map((s) => s.id) ?? null)), clock),
          laidRecord,
          meta.duration,
          new Map(given.assets.map((a) => [a.name, a.dur ?? 0])),
        )
      : null;
    const soundFiles = scoreFiles(played, new Set(given.assets.map((asset) => asset.name)), meta.duration);
    const silent = new Set(given.silentMedia);
    const copies = new Map(given.assets.map((a) => [a.name, a.preview]));
    const allClips = [...clips, ...soundFiles].flatMap((use) => {
      if (silent.has(use.name)) return [];
      const copy = copies.get(use.name);
      if (!copy) return [use];
      const piece = soundInPreview(use, copy);
      return piece ? [piece] : [];
    });
    film.loaded = true;
    say({
      type: 'ready',
      meta,
      score: played,
      narration: hush === null || narration === null ? narration : { ...narration, hush },
      loadMs: Math.round(realNow() - began),
      ...(allClips.length > 0 ? { clips: allClips } : {}),
    });
    say({ type: 'clip-sound', own });
    afterReady(sampled);
  } catch (error) {
    reportError('load', error);
  }
}
