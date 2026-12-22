import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { Button, Row, Segmented, SelectInput } from '@openartifactsai/ui';
import type { ReactNode } from 'react';
import { useFilm, selectDuration } from '../stores/film.ts';
import { pick, saveSubtitles } from './run.ts';
import { frameSelection, sceneChoices, selectedWords, type CaptionChoice } from './selection.ts';
import { useExport } from './store.ts';

export function SceneOptions(): ReactNode {
  const state = useExport();
  const { format, scene, captions } = state;
  const meta = useFilm((s) => s.meta);
  const duration = useFilm(selectDuration);
  if (!meta || format === 'html' || format === 'zip') return null;
  const scenes = sceneChoices(meta, duration);
  const selection = frameSelection(meta, duration, state);
  const words = selectedWords(meta, duration, selection);
  const track = format === 'video';
  const value = captions === 'track' && !track ? 'picture' : captions;
  return (
    <>
      {videoFlags().sceneExport && scenes.length > 0 && (
        <Row label={uiText('Scene')}>
          <SelectInput
            className="min-w-0 flex-1"
            aria-label={uiText('Export scene')}
            options={[
              { value: '', label: uiText('Entire film') },
              ...scenes.map((item) => ({ value: String(item.number), label: `${item.number}. ${item.label}` })),
            ]}
            value={scene === null ? '' : String(scene)}
            onChange={(value) => pick({ scene: value ? Number(value) : null })}
          />
        </Row>
      )}
      {state.disk && track && (
        <span className="text-xs text-fg-muted">
          {uiText('Choose a save location before rendering. Optional subtitles use a regular download.')}
        </span>
      )}
      {words.some((item) => item.text) && (
        <>
          <Row label={uiText('Captions')}>
            <Segmented<CaptionChoice>
              aria-label={uiText('Export captions')}
              value={value}
              options={[
                { value: 'picture', label: uiText('On'), title: uiText('In the picture') },
                ...(track ? [{ value: 'track' as const, label: uiText('Optional'), title: uiText('For players with a subtitles menu, like QuickTime') }] : []),
                { value: 'off', label: uiText('Off') },
              ]}
              onChange={(captions) => pick({ captions })}
            />
          </Row>
          <div className="flex items-center gap-2 text-xs text-fg-muted">
            <Button size="sm" variant="ghost" onClick={() => void saveSubtitles()}>
              {uiText('Save subtitles')}
            </Button>
            <span>
              {value === 'track' ? uiText('Turn subtitles on or off in compatible players.') : uiText('Download a separate SRT file in a ZIP.')}
            </span>
          </div>
        </>
      )}
    </>
  );
}
