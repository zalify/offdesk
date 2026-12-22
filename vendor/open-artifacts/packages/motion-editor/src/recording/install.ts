/** Recording a scene: in a scene's menu, recording after it and taking a recording back out; on the picture, its face. */

import { videoFlags } from '../host/flags.ts';
import { createElement } from 'react';
import { registerStageOverlay } from '../player/overlays.ts';
import { registerSceneMenuItem } from '../timeline/scene-menu.ts';
import { MORE_GROUP, registerMoreItem } from '../transport/more.ts';
import { addsMore } from '../clips/AddVideoEntries.tsx';
import { laidParts, shownLaid, useLaidUi } from '../laid/state.ts';
import { registerTimelineLane } from '../timeline/lanes.ts';
import { useFilm } from '../stores/film.ts';
import { FaceOverlay } from './FaceOverlay.tsx';
import { closeRecord } from './record.ts';
import { RecordAfterMenuItem, RemoveRecordingMenuItem } from './RecordViews.tsx';
import { installTakeWords } from './script-import.ts';
import { ScriptMenuItem, RecordSceneMenuItem } from './ScriptSection.tsx';
import { installTakeFiles } from './take-files.ts';
import { dropVoiceTake, stopVoiceTake, voiceTakesShown } from './voice-take.ts';
import { ReadAlongOverlay, RecordVoiceRow, TakeFaceOverlay, UnmuteAgentRow, VoiceHeads, unmuteAgentRowShown, voiceHeadsShown } from './VoiceViews.tsx';

/** After adding a photo, before taking a video out. */
const RECORD_MENU_ORDER = 40.7;
/** Where taking a video out goes: a scene is either. */
const REMOVE_RECORDING_MENU_ORDER = 41;
/** Over the boxes of what was laid on the picture, under the text bar. */
const FACE_OVERLAY_ORDER = 26;
/** Over everything else on the picture while a voiceover records. */
const READ_ALONG_ORDER = 90;

/** Under the voiceover's lane. */
const VOICE_HEADS_ORDER = 25;
const VOICE_HEADS_HEIGHT = 26;

/** The voices' mute buttons get a row of the timeline once there is something to mute. */
function voiceHeadsLane(): () => void {
  let unregister: (() => void) | null = null;
  const follow = (): void => {
    const wanted = voiceHeadsShown(shownLaid());
    if (wanted && unregister === null) unregister = registerTimelineLane({ id: 'voice-heads', order: VOICE_HEADS_ORDER, height: VOICE_HEADS_HEIGHT, render: () => createElement(VoiceHeads) });
    else if (!wanted && unregister !== null) {
      unregister();
      unregister = null;
    }
  };
  follow();
  const stops = [useFilm.subscribe(follow), useLaidUi.subscribe(follow)];
  return () => {
    for (const stop of stops) stop();
    unregister?.();
  };
}

export function installRecording(): () => void {
  const stops = [
    voiceHeadsLane(),
    installTakeFiles(),
    ...(videoFlags().script ? [installTakeWords()] : []),
    ...(videoFlags().script ? [registerSceneMenuItem({ id: 'script', order: 34, writes: true, render: (context) => createElement(ScriptMenuItem, context) })] : []),
    registerSceneMenuItem({ id: 'narrate', order: 35, writes: true, render: (context) => createElement(RecordSceneMenuItem, context) }),
    registerSceneMenuItem({
      id: 'record-after',
      order: RECORD_MENU_ORDER,
      writes: true,
      render: (context) => createElement(RecordAfterMenuItem, context),
    }),
    registerStageOverlay({ id: 'recording-face', order: FACE_OVERLAY_ORDER, render: (context) => createElement(FaceOverlay, context) }),
    registerSceneMenuItem({ id: 'remove-recording', order: REMOVE_RECORDING_MENU_ORDER, writes: true, render: (context) => createElement(RemoveRecordingMenuItem, context) }),
    registerStageOverlay({ id: 'read-along', order: READ_ALONG_ORDER, render: (context) => createElement(ReadAlongOverlay, context) }),
    registerStageOverlay({ id: 'take-face', order: FACE_OVERLAY_ORDER, render: (context) => createElement(TakeFaceOverlay, context) }),
    registerMoreItem({
      id: 'record-voice',
      group: MORE_GROUP.playback,
      order: 50,
      shown: () => voiceTakesShown() && !addsMore() && laidParts().length > 0,
      render: () => createElement(RecordVoiceRow),
    }),
    registerMoreItem({ id: 'unmute-agent', group: MORE_GROUP.playback, order: 51, shown: unmuteAgentRowShown, render: () => createElement(UnmuteAgentRow) }),
  ];
  return () => {
    stopVoiceTake();
    dropVoiceTake();
    closeRecord();
    for (const stop of stops) stop();
  };
}
