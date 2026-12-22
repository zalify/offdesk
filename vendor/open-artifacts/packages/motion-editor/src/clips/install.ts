/** Trimming and splitting video scenes on the timeline, adding a video or photo from the toolbar or a scene's menu, and taking one back out. */

import { videoFlags } from '../host/flags.ts';
import { installTransfers } from '../scene-transfer/entries.tsx';
import { createElement } from 'react';
import { setSceneEnds } from '../timeline/lanes.ts';
import { registerSceneMenuItem } from '../timeline/scene-menu.ts';
import { registerToolbarItem } from '../transport/slots.ts';
import { closeAddVideo } from './add-video.ts';
import { AddPhotoMenuItem, AddVideoMenuItem, AddVideoToolbar, RemoveVideoMenuItem } from './AddVideoEntries.tsx';
import { registerStageOverlay } from '../player/overlays.ts';
import { watchCopies } from '../footage/copies.ts';
import { ShareCopies } from '../footage/ShareCopies.tsx';
import { FootageSign } from '../footage/Links.tsx';
import { watchLocalVideos } from './local-videos.ts';
import { feedAddingCard } from './adding-card-feed.ts';
import { watchDroppedMedia } from './page-drop.ts';
import { watchPastedMedia } from './paste.ts';
import { SceneEnds } from './TrimHandles.tsx';

/** After the scene's name, length and speed. */
const ADD_VIDEO_MENU_ORDER = 40;
/** Right after it. */
const REMOVE_VIDEO_MENU_ORDER = 41;
/** Between adding a video and taking one out. */
const ADD_PHOTO_MENU_ORDER = 40.5;
/** After the playback controls and anything else added there. */
const ADD_VIDEO_TOOLBAR_ORDER = 90;

export function installClips(): () => void {
  const flags = videoFlags();
  const stops = [
    ...(flags.trimClips ? [setSceneEnds((span, context, edge) => createElement(SceneEnds, { span, context, grip: edge }))] : []),
    watchLocalVideos(),
    watchCopies(),
    registerStageOverlay({ id: 'share-copies', order: 960, render: () => createElement(ShareCopies) }),
    registerStageOverlay({ id: 'footage', order: 950, render: () => createElement(FootageSign) }),
    ...(flags.sceneCopy ? [installTransfers()] : []),
  ];
  if (flags.addClips) stops.push(
    registerToolbarItem({ id: 'add-video', side: 'start', order: ADD_VIDEO_TOOLBAR_ORDER, render: () => createElement(AddVideoToolbar) }),
    registerSceneMenuItem({ id: 'add-video', order: ADD_VIDEO_MENU_ORDER, writes: true, render: (context) => createElement(AddVideoMenuItem, context) }),
    registerSceneMenuItem({ id: 'add-photo', order: ADD_PHOTO_MENU_ORDER, writes: true, render: (context) => createElement(AddPhotoMenuItem, context) }),
    watchPastedMedia(),
    watchDroppedMedia(),
    feedAddingCard(),
    registerSceneMenuItem({ id: 'remove-video', order: REMOVE_VIDEO_MENU_ORDER, writes: true, render: (context) => createElement(RemoveVideoMenuItem, context) }),
  );
  return () => {
    closeAddVideo();
    for (const stop of stops) stop();
  };
}
