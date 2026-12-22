/**
 * Video or picture files dropped anywhere on the page are added as if dropped on the add dialog: the dialog opens with
 * them, or takes them while it waits for files. While it is busy with others (reading, one video being trimmed,
 * converting, saving) they wait in a {@link FileQueue} and go once it is free.
 */

import { importSounds, isSoundFile } from '../media/sound-files.ts';
import { carriesFiles } from '@openartifactsai/editor-kit';
import { maybeSession } from '../host/session.ts';
import { useWorking } from '../stores/working.ts';
import { pickFiles } from './add-media.ts';
import { ADD_PHOTOS, addVideoAvailable, isVideoFileLike, openAddVideo, useAddVideo, type AddVideoState } from './add-video.ts';
import { FileQueue } from './file-queue.ts';
import { isPhotoFileLike } from './media-kinds.ts';

const queue = new FileQueue<File[]>();

/** The list of several files shows with no row being trimmed. */
const listTakes = (state: AddVideoState): boolean => state.phase === 'batch' && state.editing === null;
/** The dialog waits for files: picking, the list of several, or just added. */
const takesFiles = (state: AddVideoState): boolean => state.phase === 'pick' || state.phase === 'added' || listTakes(state);

function take(files: File[]): void {
  if (!useAddVideo.getState().open) {
    openAddVideo(null);
    if (!useAddVideo.getState().open) return;
  }
  void pickFiles(files);
}

function drain(): void {
  const state = useAddVideo.getState();
  const files = queue.take({ open: state.open, listTakes: listTakes(state), agentWorking: useWorking.getState().activity === 'working' });
  if (files !== null) take(files);
}

let draining = false;
function drainSoon(): void {
  if (draining || queue.size === 0) return;
  draining = true;
  queueMicrotask(() => {
    draining = false;
    drain();
  });
}

const canDrop = (): boolean => maybeSession()?.canEdit === true && addVideoAvailable();

function onDragOver(event: DragEvent): void {
  if (event.defaultPrevented || !carriesFiles(event) || !canDrop()) return;
  event.preventDefault();
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy';
}

function onDrop(event: DragEvent): void {
  if (event.defaultPrevented || !carriesFiles(event) || !canDrop()) return;
  const files = [...(event.dataTransfer?.files ?? [])];
  const sounds = files.filter(isSoundFile);
  if (sounds.length) {
    event.preventDefault();
    void importSounds(sounds);
  }
  const media = files.filter((file) => !isSoundFile(file) && (isVideoFileLike(file) || (ADD_PHOTOS && isPhotoFileLike(file))));
  if (media.length === 0) return;
  event.preventDefault();
  const state = useAddVideo.getState();
  if (queue.size > 0 || (state.open && !takesFiles(state))) {
    queue.push(media, state.open && state.phase === 'batch');
    return;
  }
  take(media);
}

export function watchDroppedMedia(): () => void {
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('drop', onDrop);
  const stopDialog = useAddVideo.subscribe(drainSoon);
  const stopWorking = useWorking.subscribe(drainSoon);
  return () => {
    document.removeEventListener('dragover', onDragOver);
    document.removeEventListener('drop', onDrop);
    stopDialog();
    stopWorking();
    queue.clear();
  };
}
