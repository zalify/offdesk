import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { useLayoutEffect, type ReactElement } from 'react';
import { handFocusBack } from './focus-back.ts';
import { pickSounds } from '../media/sound-files.ts';
import { AudioLines, CircleDot, Clapperboard, Film, ImageIcon, Plus, Trash2 } from 'lucide-react';
import { isPhotoSceneId, splitGoesOn } from '@openartifactsai/motion-core';
import { ChromeButton, ChromeMenu, ChromeMenuItem, ToolButton } from '@openartifactsai/editor-kit/react';
import { Button, MenuItem } from '@openartifactsai/ui';
import type { SceneMenuContext } from '../timeline/scene-menu.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { toolbarPlace, usePopupSide, useToolbarWidths } from '../transport/placement.ts';
import { useUi } from '../stores/ui.ts';
import { useFloatingTools } from '../timeline/strip-fit.ts';
import { clockParts } from '../recut/actions.ts';
import { addPhotoAvailable } from './add-media.ts';
import { addVideoAvailable, filmIsBlank, openAddPhoto, openAddVideo } from './add-video.ts';
import { AddVideoDialog } from './AddVideoDialog.tsx';
import { canRemoveVideo, removeVideo } from './remove-video.ts';
import { useFilmDocuments } from './scene-clip.ts';
import { recordOff, recordShown, startRecord, useRecord } from '../recording/record.ts';
import { RecordLayer } from '../recording/RecordViews.tsx';
import { voiceTakesShown } from '../recording/voice-take.ts';
import { VoiceLayer, VoiceMenuItems } from '../recording/VoiceViews.tsx';
import { laidParts } from '../laid/state.ts';
import * as recordWords from '../recording/words.ts';
import * as words from './words.ts';

/** Whether the editing tools under the stage are showing (they hold "Add video or photo" for a film with scenes). */
function useToolsUnderStage(): boolean {
  const fullscreen = useUi((s) => s.fullscreen);
  const place = useToolbarWidths((widths) => toolbarPlace(widths, fullscreen));
  const floating = useFloatingTools();
  return floating && place === 'top';
}

/** The rows of the add menu: a picture, a video, a recording, a voiceover take (each off with its reason). */
export function AddMediaItems({ after }: { after: string | null }): ReactElement {
  const recordOffWhy = recordShown() ? recordOff() : null;
  return (
    <>
      {addPhotoAvailable() ? (
        <ChromeMenuItem icon={<ImageIcon />} onSelect={() => openAddPhoto(after)}>
          {words.IMAGE}
        </ChromeMenuItem>
      ) : null}
      <ChromeMenuItem icon={<Film />} onSelect={() => openAddVideo(after)}>
        {words.VIDEO}
      </ChromeMenuItem>
      {recordShown() ? (
        <ChromeMenuItem icon={<CircleDot />} disabled={recordOffWhy !== null} title={recordOffWhy ?? undefined} onSelect={() => startRecord(after)}>
          {recordWords.RECORD}
        </ChromeMenuItem>
      ) : null}
      {videoFlags().soundFiles && laidParts().length > 0 && (
        <ChromeMenuItem icon={<AudioLines />} onSelect={() => pickSounds()}>
          {uiText('Sound file')}
        </ChromeMenuItem>
      )}
      <VoiceMenuItems />
    </>
  );
}

/** Whether adding offers more than a video (a photo or a recording), so it opens a menu. */
export const addsMore = (): boolean => addPhotoAvailable() || recordShown() || (voiceTakesShown() && laidParts().length > 0);

/**
 * On the toolbar of a film with nothing in it yet: add a video, a photo or a recording to start from. When the tools
 * under the stage are hidden, a film with scenes gets the same here too, adding after the last scene. With only video
 * to offer it is a button; with more, a menu. The dialogs live here as well.
 */
export function AddVideoToolbar(): ReactElement {
  const documents = useFilmDocuments();
  useWorking(editingShown);
  useRecord((s) => s.phase.kind);
  const tipSide = usePopupSide();
  const underStage = useToolsUnderStage();
  const blank = filmIsBlank(documents);
  const add = addVideoAvailable() && (blank || !underStage);
  const label = addPhotoAvailable() ? words.ADD_VIDEO_OR_PHOTO : words.ADD_VIDEO;
  const icon = blank ? <Film /> : <Clapperboard />;
  return (
    <>
      {add && addsMore() ? (
        <ChromeMenu side={tipSide} align={blank ? 'start' : 'end'} tip={{ label, side: tipSide }} trigger={<ChromeButton square size="lg" aria-label={label} className="[&_svg]:size-[18px]" data-add-media="">{icon}</ChromeButton>}>
          <AddMediaItems after={null} />
        </ChromeMenu>
      ) : add ? (
        <ToolButton label={words.ADD_VIDEO} size="lg" tipSide={tipSide} icon={icon} data-add-video="" onClick={() => openAddVideo(null)} />
      ) : null}
      <AddVideoDialog />
      <RecordLayer />
      <VoiceLayer />
    </>
  );
}

/** When the empty film's add button goes (the film has something now) while it had the focus or its menu open, the focus goes on to a scene control. */
function useHandBackOnLeave(): void {
  // A layout effect: its clean-up runs while the button is still in the page, so it can still tell it had the focus.
  useLayoutEffect(
    () => () => {
      if (document.querySelector('[data-empty-add]:focus, [data-empty-add][aria-expanded="true"]') !== null) handFocusBack(null);
    },
    [],
  );
}

/** On the empty stage: the same add, as a button or a menu. */
export function EmptyFilmAdd(): ReactElement | null {
  useFilmDocuments();
  useHandBackOnLeave();
  useWorking(editingShown);
  useRecord((s) => s.phase.kind);
  if (!addVideoAvailable()) return null;
  const label = addPhotoAvailable() ? words.ADD_VIDEO_OR_PHOTO : words.ADD_VIDEO;
  if (addsMore())
    return (
      <ChromeMenu side="bottom" align="center" trigger={<Button className="mt-2 self-center" icon={<Plus className="size-4" />} data-empty-add="">{label}</Button>}>
        <AddMediaItems after={null} />
      </ChromeMenu>
    );
  return (
    <Button className="mt-2 self-center" icon={<Plus className="size-4" />} onClick={() => openAddVideo(null)} data-empty-add="">
      {words.ADD_VIDEO}
    </Button>
  );
}

/** In a scene's menu: add a video right after this scene; on a split scene, only on its last piece. */
export function AddVideoMenuItem({ span }: SceneMenuContext): ReactElement | null {
  if (!addVideoAvailable() || splitGoesOn(clockParts(), span.index)) return null;
  return (
    <MenuItem icon={<Film className="size-4" />} onSelect={() => openAddVideo(span.key)}>
      {words.ADD_VIDEO_AFTER}
    </MenuItem>
  );
}

/** In a scene's menu: add a photo right after this scene; on a split scene, only on its last piece. */
export function AddPhotoMenuItem({ span }: SceneMenuContext): ReactElement | null {
  if (!addPhotoAvailable() || splitGoesOn(clockParts(), span.index)) return null;
  return (
    <MenuItem icon={<ImageIcon className="size-4" />} onSelect={() => openAddPhoto(span.key)}>
      {words.ADD_PHOTO_AFTER}
    </MenuItem>
  );
}

/** In the menu of a scene made from a video added here: take it back out (one undo step puts it back). */
export function RemoveVideoMenuItem({ span }: SceneMenuContext): ReactElement | null {
  const documents = useFilmDocuments();
  useWorking(editingShown);
  if (!canRemoveVideo(span.key, documents)) return null;
  const sceneId = span.key;
  return (
    <MenuItem icon={<Trash2 className="size-4" />} onSelect={() => sceneId !== null && removeVideo(sceneId)}>
      {isPhotoSceneId(sceneId ?? '') ? words.REMOVE_PHOTO : words.REMOVE_VIDEO}
    </MenuItem>
  );
}
