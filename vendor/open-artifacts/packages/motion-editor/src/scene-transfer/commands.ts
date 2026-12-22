import { uiText } from '../i18n/labels.ts';
import { announce, canWriteClipboard, writeClipboard } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { fromBase64, toBase64 } from '@openartifactsai/motion-stage';
import {
  decodeFilm,
  packScene,
  pasteTransfer,
  prepareTransfer,
  removeTransfer,
  readPacket,
  sceneOrigin,
  sceneModuleName,
  moduleText,
  transferCheck,
  SCENE_BYTES,
  MAX_ASSET_REF_CHARS,
  type ClockPart,
  type Film,
  type ScenePacket,
  type TransferFault,
  type SceneFileReader,
} from '@openartifactsai/motion-core';
import { assetBytes } from '../host/assets.ts';
import { maybeSession } from '../host/session.ts';
import { filmSource } from '../host/live-film.ts';
import { writeStep } from '../clips/edits.ts';
import { pause, seekTo } from '../engine/actions.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking, editingShown } from '../stores/working.ts';
import { usePlayback } from '../stores/playback.ts';
import { useVersions } from '../versions/store.ts';
import { pickScene, useScenePick } from '../timeline/scene-pick.ts';
import { focusedSceneCard } from '../timeline/scene-focus.ts';
import { partAt } from '../tweaks/scene-place.ts';

const errors: Record<TransferFault, string> = {
  scene: uiText('This scene isn\u2019t finished, so it can\u2019t be copied yet.'),
  video: uiText('Scenes with video can\u2019t be copied yet.'),
  big: uiText('This scene is too large to copy.'),
  list: uiText('Scenes can\u2019t be pasted into this animation.'),
  scenes: uiText('This animation has no room for another scene.'),
  length: uiText('That scene would make this animation too long.'),
  files: uiText('There are too many files to add this scene.'),
  changed: uiText('The animation changed while the scene was being added. Try again.'),
  missing: uiText('Wait for the scene\u2019s media to load, then copy it again.'),
  paste: uiText('Couldn\u2019t paste the scene. Try again.'),
  format: uiText('This scene can\u2019t be pasted here.'),
};
const stale = uiText('The scene has changed since it was pasted. Your edits are still here.');
const packetAttribute = 'data-open-artifacts-motion-scene';
let pasting = false;
const tell = (title: string) => {
  toast.add({ title });
  announce(title);
};
const editable = () => editingShown(useWorking.getState()) && maybeSession()?.canEdit === true && !useVersions.getState().grid;
const current = () => decodeFilm(filmSource.documents());
const readFile: SceneFileReader = async (asset) => {
  const bytes = await assetBytes(asset.ref);
  if (!bytes) return null;
  return { data: bytes.byteLength <= SCENE_BYTES ? toBase64(bytes) : '', bytes: bytes.byteLength };
};

export function selection(after = false) {
  const parts = useFilm.getState().clock?.parts ?? [];
  const focused = focusedSceneCard();
  const picked = useScenePick.getState().picked;
  return (
    (focused && parts[focused.index]) ||
    (picked && parts.find((part) => part.key === picked.key)) ||
    (after ? parts[partAt(parts, usePlayback.getState().time)] : null) ||
    null
  );
}
export function transferable(part: ClockPart) {
  const key = part.piece?.of ?? part.key;
  return !!key && !!useFilm.getState().meta?.scenes?.some((report) => report.id === key && report.state === 'final');
}
export function aCopy(film: Film | null, id: string | null) {
  return !!(id && film && sceneOrigin(moduleText(film, sceneModuleName(id)) ?? ''));
}
function pickedAfterLoad(id: string) {
  let timer: ReturnType<typeof setTimeout>;
  const view = useVersions.getState().view;
  const stop = useFilm.subscribe((state) => {
    if (state.stage !== 'ready') return;
    const part = state.clock?.parts.find((p) => p.key === id);
    if (!part) return;
    stop();
    clearTimeout(timer);
    if (view !== useVersions.getState().view) return;
    seekTo(part.playStart + Math.min(0.6, part.playDur * 0.5));
    pickScene(id);
  });
  timer = setTimeout(stop, 12000);
}

function encode(packet: ScenePacket) {
  const data = toBase64(new TextEncoder().encode(JSON.stringify(packet)).buffer);
  const body = document.createElement('span');
  body.setAttribute(packetAttribute, data);
  body.textContent = packet.entry.name;
  return body.outerHTML;
}
function decode(html: string) {
  if (html.length > 40 * 1024 * 1024) return null;
  const raw = new RegExp(packetAttribute + '=["\\x27]([a-zA-Z0-9+/=]+)["\\x27]').exec(html)?.[1];
  if (!raw) return null;
  try {
    return readPacket(JSON.parse(new TextDecoder().decode(fromBase64(raw))));
  } catch {
    return null;
  }
}

let prepared: { part: ClockPart; film: Film; value?: ScenePacket | TransferFault; reading: Promise<ScenePacket | TransferFault> } | undefined;
function prepare(part: ClockPart) {
  const film = useFilm.getState().film;
  if (!film || !transferable(part)) return;
  if (prepared?.part === part && prepared.film === film) return prepared;
  const reading = packScene(film, part, readFile).catch(() => 'missing' as const);
  prepared = { part, film, reading };
  void reading.then((value) => {
    if (prepared?.reading === reading) prepared.value = value;
  });
  return prepared;
}

/** Ask for clipboard access during the user gesture, even when images are still being read. */
export async function copy(part: ClockPart, event?: ClipboardEvent) {
  const scene = prepare(part);
  if (!scene) return tell(errors.scene);
  if (typeof scene.value === 'string') return tell(errors[scene.value]);
  const done = () => tell(uiText('Scene copied. Paste it here or in another animation.'));
  if (event?.clipboardData && scene.value) {
    event.clipboardData.setData('text/html', encode(scene.value));
    event.clipboardData.setData('text/plain', part.label);
    done();
    return;
  }
  const shell = maybeSession()?.shell;
  if (!canWriteClipboard(shell)) return tell(uiText('Select the scene and use the Copy shortcut.'));
  try {
    await writeClipboard(
      {
        'text/plain': new Blob([part.label], { type: 'text/plain' }),
        'text/html': scene.reading.then((value) => {
          if (typeof value === 'string') throw new Error(errors[value]);
          return new Blob([encode(value)], { type: 'text/html' });
        }),
      },
      shell,
    );
    done();
  } catch {
    const problem = await scene.reading;
    tell(typeof problem === 'string' ? errors[problem] : uiText('Couldn\u2019t copy the scene. Select it and use the Copy shortcut.'));
  }
}

async function insert(packet: ScenePacket, after: ClockPart | null, duplicate = false) {
  if (!editable() || pasting) return;
  if (useWorking.getState().activity === 'working') return tell(uiText('Pasting scenes is off while {0} is working.', useWorking.getState().name));
  pasting = true;
  pause();
  const film = current();
  const view = useVersions.getState().view;
  try {
    const issue = transferCheck(film, packet, 0, useFilm.getState().clock?.playTotal ?? 0);
    if (issue) return tell(errors[issue]);
    const plan = await prepareTransfer(film, packet, async (file, existing) => {
      const bytes = await assetBytes(existing.ref);
      if (!bytes || 4 * Math.ceil(bytes.byteLength / 3) !== file.data.length) return false;
      const source = fromBase64(file.data);
      const other = new Uint8Array(bytes);
      return source.byteLength === bytes.byteLength && new Uint8Array(source).every((value, i) => value === other[i]);
    });
    const full = transferCheck(film, packet, plan.uploads.length);
    if (full) return tell(errors[full]);
    const refs = new Map<string, string>();
    for (const { name, file } of plan.uploads) {
      if (file.mime === 'image/svg+xml') {
        const uri = 'data:image/svg+xml;base64,' + file.data;
        if (uri.length > MAX_ASSET_REF_CHARS) return tell(errors.big);
        refs.set(name, uri);
        continue;
      }
      const store = maybeSession()?.assets;
      if (!store) return tell(errors.paste);
      const result = await store.upload(new Blob([fromBase64(file.data)], { type: file.mime }), { name });
      refs.set(name, result.url);
    }
    if (!editable() || view !== useVersions.getState().view || useWorking.getState().activity === 'working') return tell(errors.changed);
    const next = pasteTransfer(current(), packet, plan, after?.key ?? null, refs, uiText('Untitled animation'));
    if (typeof next === 'string') return tell(errors[next]);
    const label = duplicate ? uiText('Duplicate scene') : uiText('Paste scene');
    if (writeStep(next, label, stale, { undo: uiText('Removed the new scene'), redo: uiText('Restored the scene') })) {
      pickedAfterLoad(plan.id);
      tell(duplicate ? uiText('Scene duplicated') : uiText('Scene pasted'));
    }
  } catch {
    tell(errors.paste);
  } finally {
    pasting = false;
  }
}

export async function duplicate(part: ClockPart) {
  if (!transferable(part)) return tell(errors.scene);
  const value = await packScene(current(), part);
  if (typeof value === 'string') return tell(errors[value]);
  await insert(value, part, true);
}
export function remove(part: ClockPart) {
  if (!editable() || !part.key || useWorking.getState().activity === 'working') return;
  const next = removeTransfer(current(), part.key);
  if (!next) return tell(uiText('Leave at least one scene in the animation.'));
  pause();
  if (writeStep(next, uiText('Remove pasted scene'), uiText('That scene was edited after you pasted it, so it stays.'))) tell(uiText('Paste undone'));
}

export async function pasteAt(part: ClockPart) {
  try {
    for (const item of await navigator.clipboard.read()) {
      if (!item.types.includes('text/html')) continue;
      const value = decode(await (await item.getType('text/html')).text());
      if (value) return await insert(value, part);
    }
    tell(uiText('Copy a scene first.'));
  } catch {
    tell(uiText('Click a scene and use the Paste shortcut.'));
  }
}
export function watchTransfers() {
  const textField = (e: ClipboardEvent) =>
    e.defaultPrevented ||
    (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]') !== null);
  const onCopy = (e: ClipboardEvent) => {
    if (textField(e) || !editable() || document.getSelection()?.toString()) return;
    const part = selection();
    if (!part) return;
    e.preventDefault();
    void copy(part, e);
  };
  const onPaste = (e: ClipboardEvent) => {
    if (textField(e) || !editable()) return;
    const html = e.clipboardData?.getData('text/html');
    if (!html || !html.includes(packetAttribute)) return;
    e.preventDefault();
    const packet = decode(html);
    if (packet) void insert(packet, selection(true));
    else tell(errors.format);
  };
  const prime = () => {
    const part = selection();
    if (part && editable()) prepare(part);
    else prepared = undefined;
  };
  const stops = [
    useScenePick.subscribe(prime),
    useFilm.subscribe((s, prev) => {
      if (s.film !== prev.film) prime();
    }),
  ];
  document.addEventListener('copy', onCopy);
  document.addEventListener('paste', onPaste);
  return () => {
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('paste', onPaste);
    for (const stop of stops) stop();
    prepared = undefined;
  };
}
