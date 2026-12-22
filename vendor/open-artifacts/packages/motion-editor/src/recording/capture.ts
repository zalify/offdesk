import { uiText } from '../i18n/labels.ts';
/**
 * Recording on the page: the screen (or the camera) with the voice, and the face in a circle when a camera is there.
 * The browser asks the person which screen to share and whether the page may use the camera and microphone.
 */

export type CaptureSource = 'screen' | 'camera' | 'both';

/** What this page can record. */
export interface RecordingOffer {
  screen: boolean;
  camera: boolean;
  microphone: boolean;
}

type FeaturePolicy = { allowsFeature(feature: string): boolean };

const allows = (feature: string): boolean => {
  const policy = (document as Document & { featurePolicy?: FeaturePolicy }).featurePolicy;
  try {
    return policy === undefined || policy.allowsFeature(feature);
  } catch {
    return true;
  }
};

const phoneLike = (): boolean => {
  const agent = navigator.userAgent;
  const data = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  return data?.mobile === true || /Android|iPhone|iPad|Mobile/.test(agent);
};

/** What can be recorded here; `null` when nothing can (no recorder, no camera or screen to record). */
export function recordingOffer(): RecordingOffer | null {
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (typeof MediaRecorder !== 'function' || typeof devices?.getUserMedia !== 'function' || !window.isSecureContext) return null;
  const screen = typeof devices.getDisplayMedia === 'function' && !phoneLike() && allows('display-capture');
  const camera = allows('camera');
  const microphone = allows('microphone');
  return screen || camera || microphone ? { screen, camera, microphone } : null;
}

/** What the recorder kept: the screen's (or the camera's) files in turn, and the face's. */
export interface CapturedTake {
  shows: 'screen' | 'camera';
  parts: Array<{ file: Blob; at: number }>;
  face: Blob | null;
  /** Which file holds the voice. */
  voice: 'face' | 'part' | null;
  seconds: number;
}

/** A recording going on. */
export interface Capture {
  /** The camera, to show the face while recording (null without one). */
  face: MediaStream | null;
  startedAt: number;
  /** Ends the recording; `done` then settles. */
  stop(): void;
  done: Promise<CapturedTake>;
}

export class CaptureError extends Error {
  /** `denied`: the person said no, or closed the browser's picker; `failed`: the recorder could not start. */
  readonly kind: 'denied' | 'failed';
  constructor(kind: 'denied' | 'failed', cause?: unknown) {
    super(kind, cause === undefined ? undefined : { cause });
    this.kind = kind;
  }
}

const RECORDED_TYPES = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

const recordedType = (): string => RECORDED_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';

/** Records one stream to a file; the file comes when the recorder stops. */
function recordStream(stream: MediaStream, bitsPerSecond: number): { recorder: MediaRecorder; file: Promise<Blob> } {
  const mimeType = recordedType();
  const recorder = new MediaRecorder(stream, { ...(mimeType === '' ? {} : { mimeType }), videoBitsPerSecond: bitsPerSecond });
  const chunks: Blob[] = [];
  const file = new Promise<Blob>((resolve, reject) => {
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.addEventListener('stop', () => resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'video/webm' })));
    recorder.addEventListener('error', (event) => reject(new CaptureError('failed', event)));
  });
  return { recorder, file };
}

const stopTracks = (...streams: Array<MediaStream | null>): void => {
  for (const stream of streams) for (const track of stream?.getTracks() ?? []) track.stop();
};

const pickerError = (error: unknown): CaptureError =>
  error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError') ? new CaptureError('denied', error) : new CaptureError('failed', error);

/**
 * Starts recording: the screen the person picks (and the camera for the face, when there is one), or the camera; the
 * voice from the microphone. Call it inside the press that asks for it: browsers ask only then.
 * `longest`: seconds after which the recording stops by itself.
 */
export async function startCapture(source: CaptureSource, offer: RecordingOffer, longest: number, signal?: AbortSignal): Promise<Capture> {
  const shows = source === 'camera' ? 'camera' : 'screen';
  const both = source === 'both';
  const check = (): void => {
    if (signal?.aborted) throw new DOMException(uiText('Cancelled'), 'AbortError');
  };
  const devices = navigator.mediaDevices;
  let screen: MediaStream | null = null;
  let camera: MediaStream | null = null;
  try {
    check();
    if (shows === 'screen') {
      if (!offer.screen) throw new Error(uiText('No screen capture'));
      screen = await devices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: false });
      check();
      if (!screen.getVideoTracks().length) throw new Error(uiText('No display selected'));
    }
    // Screen alone never requests the camera. A denied camera or microphone aborts this
    // choice so the person can decide which devices to retry with.
    if (source !== 'screen' || offer.microphone) {
      const video =
        source === 'screen' ? false : { width: { ideal: both ? 640 : 1280 }, height: { ideal: both ? 640 : 720 }, facingMode: 'user' };
      if (video && !offer.camera) throw new Error(uiText('No camera'));
      camera = await devices.getUserMedia({ audio: offer.microphone, video });
      check();
      if (video && !camera.getVideoTracks().length) throw new Error(uiText('No video track'));
      if (offer.microphone && !camera.getAudioTracks().length) throw new Error(uiText('No audio track'));
    }
  } catch (error) {
    stopTracks(screen, camera);
    throw pickerError(error);
  }
  const voiceTracks = camera?.getAudioTracks() ?? [];
  const faceTracks = shows === 'screen' ? (camera?.getVideoTracks() ?? []) : [];
  let partStream: MediaStream;
  let faceStream: MediaStream | null = null;
  let voice: CapturedTake['voice'] = null;
  if (shows === 'camera') {
    partStream = camera as MediaStream;
    voice = voiceTracks.length > 0 ? 'part' : null;
  } else if (faceTracks.length > 0) {
    partStream = new MediaStream([...(screen?.getVideoTracks() ?? []), ...voiceTracks]);
    faceStream = new MediaStream(faceTracks);
    voice = voiceTracks.length > 0 ? 'part' : null;
  } else {
    partStream = new MediaStream([...(screen?.getVideoTracks() ?? []), ...voiceTracks]);
    voice = voiceTracks.length > 0 ? 'part' : null;
  }
  let part: ReturnType<typeof recordStream>;
  let face: ReturnType<typeof recordStream> | null = null;
  try {
    part = recordStream(partStream, shows === 'screen' ? 2_500_000 : 2_000_000);
    face = faceStream === null ? null : recordStream(faceStream, 600_000);
    part.recorder.start(1000);
    face?.recorder.start(1000);
  } catch (error) {
    stopTracks(screen, camera);
    throw new CaptureError('failed', error);
  }
  const startedAt = performance.now();
  let stopped = false;
  let endedAt = 0;
  let limit: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    endedAt = performance.now();
    signal?.removeEventListener('abort', stop);
    clearTimeout(limit);
    for (const recorder of [part.recorder, face?.recorder]) if (recorder !== undefined && recorder.state !== 'inactive') recorder.stop();
    stopTracks(screen, camera);
  };
  limit = setTimeout(stop, Math.max(1, longest) * 1000);
  // The person stopping the share from the browser's own bar ends the recording too.
  signal?.addEventListener('abort', stop, { once: true });
  for (const track of [...partStream.getTracks(), ...faceTracks]) {
    track.addEventListener('ended', stop, { once: true });
    if (track.readyState === 'ended') stop();
  }
  for (const recorder of [part.recorder, face?.recorder]) recorder?.addEventListener('error', stop, { once: true });
  const done = (async (): Promise<CapturedTake> => {
    const [partFile, faceFile] = await Promise.all([part.file, face?.file ?? Promise.resolve(null)]);
    const seconds = ((endedAt || performance.now()) - startedAt) / 1000;
    return { shows, parts: [{ file: partFile, at: 0 }], face: faceFile, voice, seconds };
  })();
  return { face: faceStream === null ? null : new MediaStream(faceTracks), startedAt, stop, done };
}
