import { getFirstEncodableVideoCodec } from 'mediabunny';
import { firstAudioCodec } from '@openartifactsai/editor-kit/video-codecs';
import type { FilmFacts } from '../frame-source.ts';
import { EXPORT_AUDIO_BITRATE, planVideoFrames } from '../plan.ts';
import type { VideoFramePlan, VideoSettings } from '../plan.ts';
import type { ExportDimensions } from '../types.ts';
import { formatLabels } from '../words.ts';
import { avcBaselineCodecString, supportsEncoderAttempt } from './attempts.ts';

export type ExportVideoCodec = 'avc' | 'vp9' | 'av1';
export type ExportAudioCodec = 'aac' | 'opus';

/** The codecs a video is made with, and how that is said to people. */
export interface VideoFormat {
  label: string;
  note?: string;
  videoCodec: ExportVideoCodec;
  audioCodec: ExportAudioCodec | null;
  /** The H.264 encoder takes the Constrained Baseline profile only. */
  baselineOnly?: true;
}

export interface VideoPlan extends VideoFramePlan {
  format: VideoFormat;
}

const isVideoCodec = (codec: string | null): codec is ExportVideoCodec => codec === 'avc' || codec === 'vp9' || codec === 'av1';
const isAudioCodec = (codec: string | null): codec is ExportAudioCodec => codec === 'aac' || codec === 'opus';

/** The format a pair of codecs makes: H.264 with AAC first, else whatever this browser can encode. */
export function describeVideoFormat(videoCodec: ExportVideoCodec, audioCodec: ExportAudioCodec | null): VideoFormat {
  if (videoCodec === 'avc') {
    if (audioCodec === 'aac') return { label: formatLabels.avcAac, videoCodec, audioCodec };
    if (audioCodec === 'opus') return { label: formatLabels.avcOpus, note: formatLabels.avcOpusNote, videoCodec, audioCodec };
    return { label: formatLabels.avcSilent, note: formatLabels.avcSilentNote, videoCodec, audioCodec: null };
  }
  const audio = audioCodec === 'opus' ? audioCodec : null;
  return { label: formatLabels.other(videoCodec, audio !== null), note: formatLabels.otherNote(audio !== null), videoCodec, audioCodec: audio };
}

/** The best codecs this browser encodes at that size (H.264 with Opus where AAC fails); null when it encodes no video at all. */
export async function chooseExportCodecs(size: ExportDimensions, bitrate: number): Promise<VideoFormat | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const asked = { width: size.width, height: size.height, bitrate };
  const avc = await getFirstEncodableVideoCodec(['avc'], asked);
  // An encoder that takes H.264 only as Constrained Baseline, at the level the size needs, still makes H.264.
  const baselineOnly =
    avc === null &&
    (await supportsEncoderAttempt({ ...size, videoBitrate: bitrate, format: { videoCodec: 'avc' } }, { fullCodecString: avcBaselineCodecString(size) }, undefined));
  const videoCodec = avc !== null || baselineOnly ? 'avc' : await getFirstEncodableVideoCodec(['vp9', 'av1'], asked);
  if (!isVideoCodec(videoCodec)) return null;
  const audioCodec =
    typeof AudioEncoder === 'undefined'
      ? null
      : await firstAudioCodec(videoCodec === 'avc' ? ['aac', 'opus'] : ['opus'], { numberOfChannels: 2, sampleRate: 48_000, bitrate: EXPORT_AUDIO_BITRATE });
  const format = describeVideoFormat(videoCodec, isAudioCodec(audioCodec) ? audioCodec : null);
  return baselineOnly ? { ...format, baselineOnly: true } : format;
}

export async function planVideoExport(film: FilmFacts, settings: VideoSettings): Promise<VideoPlan | null> {
  const frames = planVideoFrames(film, settings);
  const format = await chooseExportCodecs(frames, frames.videoBitrate);
  return format === null ? null : { ...frames, format };
}
