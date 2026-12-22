import type { ReactElement } from 'react';
import { ChromeButton } from '@openartifactsai/editor-kit/react';
import { FoldSection } from '../panels/FoldSection.tsx';
import { showScene, hiddenScenesNow } from '../recut/actions.ts';
import * as recutWords from '../recut/words.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';

/** The scenes hidden by hand, each with a way to show it again, as a section that folds. Nothing while none is hidden. */
export function HiddenScenes(): ReactElement | null {
  useFilm((s) => s.records.recut);
  const listed = useFilm((s) => s.scenes?.scenes ?? null);
  const writable = useWorking(editingShown);
  const hidden = listed === null ? [] : hiddenScenesNow();
  if (hidden.length === 0) return null;
  return (
    <FoldSection fold="hidden" title={recutWords.HIDDEN_SCENES}>
      <div data-hidden-scenes="" className="max-h-32 overflow-y-auto text-xs">
        {hidden.map((scene) => (
          <div key={scene.id} className="flex items-center justify-between gap-2 pt-1">
            <span className="min-w-0 break-words">{scene.name}</span>
            <ChromeButton aria-label={recutWords.showNamed(scene.name)} disabled={!writable} onClick={() => showScene(scene.id)}>
              {recutWords.SHOW}
            </ChromeButton>
          </div>
        ))}
      </div>
    </FoldSection>
  );
}
