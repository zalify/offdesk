import { useMemo } from 'react';
import { clearOfSpans, laidAssetKind, laidDescriptionsByPart, parseHandTitles, takeHushSpans, type RetypedLine } from '@openartifactsai/motion-core';
import { useLaidParts, useLaidRecord, useLaidSaid } from '../laid/state.ts';
import { filmCaptions } from '../captions/scene-captions.ts';
import { useFilmDocuments } from '../clips/scene-clip.ts';
import { selectDuration, selectParts, selectSceneReports, useFilm } from '../stores/film.ts';
import { useTitlesText } from '../titles/store.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { sceneTexts, spokenLines, textParts, type SceneText, type SpokenLine } from './film-text.ts';
import { readingsToShow } from './earlier.ts';
import { useFilmText } from './reader.ts';
import { sceneSounds, type SceneSound } from './scene-sounds.ts';
import { useScoreBands } from '../score-bands/state.ts';
import * as words from './words.ts';

/** A scene's sound as the lines read out: the music first, then each effect. */
const soundLines = (sound: SceneSound): string[] => [...(sound.music === null ? [] : [words.musicLine(sound.music)]), ...sound.effects.map(words.effectName)];

const NO_RETYPED: readonly RetypedLine[] = [];

/** What is said in the film on show: the voiceover's lines, the videos' captions and what was laid by hand says, in order. */
export function useSpokenLines(): SpokenLine[] {
  const lines = useVoiceover((s) => s.lines);
  const parts = useFilm((s) => s.clock?.parts ?? null);
  const documents = useFilmDocuments();
  const record = useLaidRecord();
  const laidParts = useLaidParts();
  const laid = useLaidSaid();
  return useMemo(() => {
    // The agent's lines under a heard take go unheard while its voice is off, so they are not said either.
    const voiced = clearOfSpans(lines ?? [], takeHushSpans(record, laidParts));
    return spokenLines(voiced, [...(parts === null ? [] : filmCaptions(parts, documents)), ...laid]);
  }, [lines, parts, documents, record, laidParts, laid]);
}

/** The film on show as text, scene by scene, with what has been read of its words so far. */
export function useSceneTexts(): SceneText[] {
  const make = useSceneTextBuilder();
  const reading = useFilmText();
  return useMemo(() => make(), [make, reading]);
}

/** Snapshot the current edit. Resolve screen words after all outstanding layer reads. */
export function useSceneTextBuilder(): () => SceneText[] {
  const parts = useFilm(selectParts);
  const duration = useFilm(selectDuration);
  const reports = useFilm(selectSceneReports);
  const scenes = useFilm((s) => s.scenes?.scenes ?? null);
  const meta = useFilm((s) => s.meta);
  const retyped = useFilm((s) => s.records.retyped?.lines ?? NO_RETYPED);
  const spoken = useSpokenLines();
  const titlesText = useTitlesText();
  const titles = useMemo(() => (titlesText === null ? [] : parseHandTitles(titlesText)), [titlesText]);
  const score = useScoreBands((s) => s.score);
  const laid = useLaidRecord();
  const laidParts = useLaidParts();
  const assets = useFilm((s) => s.film?.assets ?? null);
  return useMemo(() => {
    const stretches = textParts(parts, duration);
    const sounds = score === null ? undefined : sceneSounds(score, stretches, duration).map(soundLines);
    const mimes = new Map((assets ?? []).map((asset) => [asset.name, asset.mime]));
    const also =
      laidParts.length === stretches.length ? laidDescriptionsByPart(laid, laidParts, (name) => laidAssetKind(mimes.get(name))) : undefined;
    return () =>
      sceneTexts({
        parts: stretches,
        scenes,
        reports,
        read: readingsToShow(useFilmText.getState(), meta, retyped),
        retyped,
        spoken,
        titles,
        ...(sounds === undefined ? {} : { sounds }),
        ...(also === undefined ? {} : { also }),
      });
  }, [parts, duration, scenes, reports, meta, retyped, spoken, titles, score, laid, laidParts, assets]);
}
