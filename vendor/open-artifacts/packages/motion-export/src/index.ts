export { createExportEngine } from './engine.ts';
export type { ExportEngine, ExportEngineOptions, ExportResult } from './engine.ts';
export type { FilmFacts, FrameRequest, FrameSource, StageFrame } from './frame-source.ts';
export type {
  ExportDimensions,
  ExportEstimate,
  ExportFrame,
  ExportPhase,
  ExportProgress,
  ExportRunOptions,
  MovieDestination,
  ExportedFile,
  FramePlan,
  HeldFrames,
  RenderedFile,
} from './types.ts';

export {
  EXPORT_AUDIO_BITRATE,
  GIF_HEAVY_BYTES,
  MAX_EXPORT_FPS,
  VIDEO_FRAME_RATES,
  VIDEO_HEIGHTS,
  chooseVideoBitrate,
  estimateVideoBytes,
  fitExportDimensions,
  isVideoHeight,
  planGifFrames,
  planVideoFrames,
  videoBitrateWithinBudget,
  resolveGifPreset,
  resolveVideoSettings,
} from './plan.ts';
export type { GifPlan, GifPreset, GifPresetName, VideoFramePlan, VideoHeight, VideoQuality, VideoSettings } from './plan.ts';
export { VideoPartError } from './clip/problem.ts';
export type { VideoFileFacts, VideoPart, VideoPartProblem } from './clip/problem.ts';
export { convertVideoPart, readVideoFile } from './clip/in-worker.ts';
export { localAudio } from './clip/local-audio.ts';
export { opusSoundAsWebm } from './clip/opus-sound.ts';
export { silenceVideoSpans, silentFrames } from './clip/silence.ts';
export type { ReadVideoOptions, StartVideoWorker, VideoPartOptions } from './clip/in-worker.ts';
export { describeVideoFormat } from './video/format.ts';
export type { ExportAudioCodec, ExportVideoCodec, VideoFormat, VideoPlan } from './video/format.ts';
export { newEncoderMemory } from './video/attempts.ts';
export type { EncoderMemory } from './video/attempts.ts';
export type { EncodeTryListener, EncodeTryOutcome } from './visibility.ts';
export { gifSeconds, videoSeconds } from './estimate.ts';
export {
  MOV_SETTINGS,
  STEREO_PCM_BYTES_PER_SECOND,
  estimateMovHeaderBytes,
  planMovFrames,
  storesWholeFrames,
} from './mov/plan.ts';
export type { MovChoices, MovPlan, MovSettings } from './mov/plan.ts';
export { movSeconds } from './mov/estimate.ts';
export { DISK_FRAMES_FOLDER, sweepDiskFrames } from './mov/disk.ts';

export { failedProblem, gifExportFormat, heldProblem, videoExportFormat } from './problems.ts';
export {
  BYTES_PER_MEBIBYTE,
  EncoderFailure,
  EncoderSilentError,
  ExportCheckError,
  FrameRenderError,
  FrameStallError,
  GifTooLargeError,
  MovMemoryError,
  SkippedVideoFramesError,
  SourceExportError,
  VideoUnsupportedError,
  isAbortError,
} from './errors.ts';
export type { ExportCheckCode, SourceRefusalCode } from './errors.ts';
export { exportFileStem, exportFilename } from './filename.ts';
export { createRasterHost } from './raster/host.ts';
export { stageExportFrame } from './stage-frame.ts';
export type { RasterCache, RasterHost, RasterHostOptions } from './raster/host.ts';

export { STANDALONE_MAX_BYTES, standaloneFile, standaloneFilm, standaloneHtml } from './standalone/html.ts';
export type { FontLicenceNotice, StandaloneInput } from './standalone/html.ts';
export { SOURCE_MAX_BYTES, buildSourceZip } from './source/zip.ts';
export type { SourceZip, SourceZipInput } from './source/zip.ts';
export { captionsFile, captionsTrackNames } from './captions-file.ts';
export type { CaptionsTrack } from './captions-file.ts';
export { SCORE_MIDI_FILE, sourceFolder } from './source/layout.ts';
export type { SourceAsset, SourceFolder, SourceFolderInput, SourceFont, SourceModule } from './source/layout.ts';

export { words as exportWords, formatLabels } from './words.ts';
export { encodeSoundFile } from './clip/sound-file.ts';
export { subtitleSamples, subtitlesText } from './subtitle-timing.ts';
export type { SubtitleSample, TimedWords } from './subtitle-timing.ts';
export { withSubtitles, subtitleLanguage } from './subtitle-track.ts';
export { pictureOnly } from './clip/video-only.ts';
export { FlashSequence } from './flash.ts';
