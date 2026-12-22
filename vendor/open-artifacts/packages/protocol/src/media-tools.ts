/**
 * A media source made of one tool of a connector: the third way a source answers, next to a vendor of the provider
 * package (`provider`) and a program of the person's own (`command`).
 *
 * The person binds a tool (`tool: {server, name}`: a connector of `connectors.json`, or `host:<name>`, a server an agent
 * app lends) to some kinds, with a mapping that says how a request becomes the tool's arguments and where the result's
 * files are: a shipped one ({@link MEDIA_TOOL_PRESETS}, by `preset`) or their own (`map`), or both (their own fields
 * over the shipped ones). Binding it is their consent that media calls use that tool: an agent's call is not confirmed
 * as a connector call is, and a page's call asks the media question, not the connector's.
 *
 * The mapping is data, never code:
 *
 * - arguments are templates ({@link MediaToolValue}): `"{text}"` is a value of the request (its type kept), `"Say: {text}"`
 *   a string around it, `{"$from": "quality", "map": {"draft": "1K"}, "default": "2K"}` a value looked up; an argument
 *   whose value the request does not have is left out;
 * - files come from three places only ({@link MediaToolOrigin}): the result's `audio`, `image` and `resource` blocks;
 *   files the tool wrote in the folder the daemon made for the call (`{outDir}`); and `https` addresses, fetched with a
 *   size limit, their type checked, never to an address of this computer or its network. Any other path is refused;
 * - only the bound tool is called, the tool that lists voices when the mapping names one ({@link MediaToolVoices}), and
 *   the tool asked how a long job is going when the mapping names one ({@link MediaToolWait}).
 *
 * What the source can do comes from the mapping (`caps`); what it does not say is the least: no word times, no
 * reference pictures, one picture a call; for music and sound effects one clip a request (unless `perCall`, or
 * `maxCount` with `{count}` in the arguments), no singing left out and no loops; for video no first frame, no
 * pictures to follow and no sound track.
 *
 * One call of the tool takes at most {@link MEDIA_TOOL_CALL_MAX_MS} (a connector of `connectors.json`) or
 * {@link MEDIA_TOOL_LENT_CALL_MAX_MS} (a server an agent app lends); a request that waits on a long job
 * ({@link MediaToolWait}) keeps to its kind's own limit, each of its calls short.
 *
 * Everything here is platform neutral: no Node or DOM APIs.
 */

import type { MediaKind, MediaVoice } from './media.ts';
import { MEDIA_MAX_CLIPS } from './media-kinds.ts';

// ---- names ----------------------------------------------------------------------------------------------------------

/** A server a source binds: a key of `connectors.json`, or `host:<name>` (as a page declares one). */
export const MEDIA_TOOL_SERVER = /^[A-Za-z0-9_.:@/-]{1,128}$/;
/** A tool's name. */
export const MEDIA_TOOL_NAME = /^[A-Za-z0-9_.:/-]{1,128}$/;
/** A shipped mapping's name. */
export const MEDIA_TOOL_PRESET_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** A kind a mapping speaks of: any (a kind added later is bound the same way). */
export const MEDIA_TOOL_KIND = /^[a-z][a-z0-9_-]{0,31}$/;
/** The largest mapping, as JSON. */
export const MEDIA_TOOL_MAP_MAX_BYTES = 32_768;
/** The largest file fetched from an address a tool answered, bytes. */
export const MEDIA_TOOL_FETCH_MAX_BYTES = 64 << 20;
/** How long fetching one address may take, ms. */
export const MEDIA_TOOL_FETCH_TIMEOUT_MS = 60_000;
/** Redirects followed (each checked again) when fetching an address. */
export const MEDIA_TOOL_FETCH_REDIRECTS = 3;

// ---- the binding ----------------------------------------------------------------------------------------------------

/** The tool a source calls. */
export interface MediaToolBinding {
  /** The connector: its key in `connectors.json`, or `host:<name>` for a server an agent app lends. */
  server: string;
  /** The tool's name, as the server lists it. */
  name: string;
}

/**
 * A value looked up: the request's `$from`, through `map` (by its text) or the number of `nearest` closest to it, else
 * `default`.
 */
export interface MediaToolLookup {
  $from: string;
  map?: Record<string, string | number | boolean | null>;
  /** The numbers the tool takes (a clip's 6 or 10 seconds, say): the one closest to the request's. Not with `map`. */
  nearest?: number[];
  default?: string | number | boolean | null;
}

/** A template of an argument's value. */
export type MediaToolValue = string | number | boolean | null | MediaToolLookup | MediaToolValue[] | { [key: string]: MediaToolValue };

/** Where a call's files come from. */
export type MediaToolOrigin = 'content' | 'dir' | 'url';
export const MEDIA_TOOL_ORIGINS: readonly MediaToolOrigin[] = Object.freeze(['content', 'dir', 'url']);

/**
 * Where things are in a tool's result: places ({@link mediaToolPick}) tried in order, the first that has something
 * winning. A place is a path from `structuredContent`, `content`, `json` (every text block read as JSON) or `text`
 * (the text blocks, one string): `structuredContent.images[*].url`, `json[*]`.
 */
export interface MediaToolResultMap {
  /** Where its files come from, tried in order; default `["content", "dir"]` (an address is fetched only when named). */
  from?: MediaToolOrigin[];
  /** `dir`: where the result names its files; none: every file the tool wrote in `{outDir}`. */
  paths?: string[];
  /** `url`: where the result names its addresses; none: every `https` address in its text and structured content. */
  urls?: string[];
  /** A transcript's text; default `["structuredContent.text", "text"]`. */
  text?: string[];
  /** A transcript's segments (`{start, end, text}`, seconds). */
  segments?: string[];
  /** A transcript's language. */
  language?: string[];
  /** The model that made it, where the result says. */
  model?: string[];
  /**
   * Music and sound effects: each file's clip number, in the files' order, counted in the call (1 for the first clip
   * the call was asked for). Unsaid: the files in order.
   */
  n?: string[];
  /** Music and sound effects: the clips the call could not make, as numbers counted in the call or `{n, message}`. */
  failed?: string[];
  /** A picture's or a video's prompt as the service rewrote it. */
  revisedPrompt?: string[];
}

/** The tool that lists a speech source's voices: named here, it is the only other tool of the server a source calls. */
export interface MediaToolVoices {
  tool: string;
  args?: Record<string, MediaToolValue>;
  /** Where each voice is in its result. */
  items: string[];
  /** The voice's id in each item (a path such as `voice_id`). */
  id: string;
  /** Its name. */
  name?: string;
}

/**
 * A tool that starts a long job and answers its id: the job is then asked after with another tool of the same server
 * until it answers files. Only that tool is called, every `every` seconds (5 at least), within the kind's time limit,
 * and no more once the call is cancelled or the daemon stops. An answer that gives no file and does not say the job is
 * still running ends the call.
 */
export interface MediaToolWait {
  /** The tool asked how the job is going. */
  tool: string;
  /** Its arguments: the request's values, `{outDir}`, and `{task}`, the job's id. */
  args?: Record<string, MediaToolValue>;
  /** Where the first answer gives the job's id: places in it, or the word after a marker in its text (`"Task ID: "`). */
  task: { places?: string[]; after?: string };
  /** How an answer says the job still runs: words in its text (case ignored), or one of `values` at `places`. */
  pending: { text?: string[]; places?: string[]; values?: string[] };
  /** Seconds between two questions: 5 at least, 10 when unsaid. */
  every?: number;
}

/** The least time between two questions of a {@link MediaToolWait}, seconds. */
export const MEDIA_TOOL_WAIT_MIN_SECONDS = 5;

/**
 * The most one call of a tool of `connectors.json` takes for a media source, ms: the connector client's own limit
 * (`MCP_CALL_TIMEOUT.maxMs`), whatever the kind allows. A longer job needs a mapping that waits on it.
 */
export const MEDIA_TOOL_CALL_MAX_MS = 600_000;

/**
 * The most one call of a server an agent app lends (`host:<name>`) takes, ms: the app's own limit
 * (`HARNESS_MCP_CALL_TIMEOUT_MS`), which a source does not change.
 */
export const MEDIA_TOOL_LENT_CALL_MAX_MS = 120_000;

/** Kinds whose one call may take longer than {@link MEDIA_TOOL_LENT_CALL_MAX_MS}: a piece of music, a video. */
export const MEDIA_TOOL_SLOW_KINDS: readonly MediaKind[] = Object.freeze(['music', 'video'] as MediaKind[]);

/** How one kind is asked of the tool. */
export interface MediaToolKindMap {
  /** The tool's arguments (a shipped mapping's own, when this one is laid over it, are kept unless named again). */
  args?: Record<string, MediaToolValue>;
  result?: MediaToolResultMap;
  /** What it can do (the kind's caps: `MediaSpeechCaps`, `MediaImageCaps`, …); unsaid is the least. */
  caps?: Record<string, unknown>;
  voices?: MediaToolVoices;
  /**
   * Music and sound effects: the most clips one call makes (with `{count}` in the arguments when more than one). A
   * request for more is made in as many calls as it needs, each with its own `{count}` and `{n}` (its first clip's
   * number). Unsaid: one call makes them all, up to `caps.maxCount`.
   */
  perCall?: number;
  /** A tool that starts a long job: how its end is waited for. */
  wait?: MediaToolWait;
}

/** A mapping, by kind. */
export type MediaToolMap = Record<string, MediaToolKindMap>;

/** A mapping shipped with Open Artifacts, checked against the server's official repository or documentation. */
export interface MediaToolPreset {
  name: string;
  /** What lists call a source of it. */
  label: string;
  /** The tool it maps (a source with it binds a tool of that name). */
  tool: string;
  /** The kinds it maps. */
  kinds: string[];
  /** It sends what it is given off this computer. */
  remote: boolean;
  /** Where its tool's name and arguments were checked. */
  checked: string;
  map: MediaToolMap;
}

// ---- the shipped mappings -------------------------------------------------------------------------------------------

/**
 * The shipped mappings: only official servers whose tool names and arguments were read in their own repository.
 * ElevenLabs' tools write their file in `output_directory` (or answer it as a `resource` block, by the server's output
 * mode); MiniMax's tools answer an address (its default) or write in `output_directory`. MiniMax's `generate_video`
 * waits for its job inside the call unless `async_mode` is set; set, it answers the job's id and
 * `query_video_generation` is asked until the clip is there, so a clip may take the kind's whole time limit.
 */
export const MEDIA_TOOL_PRESETS: readonly MediaToolPreset[] = Object.freeze<MediaToolPreset[]>([
  {
    name: 'elevenlabs-speech',
    label: 'ElevenLabs (MCP)',
    tool: 'text_to_speech',
    kinds: ['speech'],
    remote: true,
    checked: 'github.com/elevenlabs/elevenlabs-mcp, elevenlabs_mcp/server.py (0.12.2)',
    map: {
      speech: {
        args: { text: '{text}', voice_id: '{voice}', model_id: '{model}', output_directory: '{outDir}' },
        result: { from: ['content', 'dir'] },
        caps: { timestamps: false, formats: ['mp3'], instructions: false },
        voices: { tool: 'search_voices', items: ['structuredContent.result[*]', 'json[*]'], id: 'id', name: 'name' },
      },
    },
  },
  {
    name: 'minimax-speech',
    label: 'MiniMax (MCP)',
    tool: 'text_to_audio',
    kinds: ['speech'],
    remote: true,
    checked: 'github.com/MiniMax-AI/MiniMax-MCP, minimax_mcp/server.py',
    map: {
      speech: {
        args: { text: '{text}', voice_id: '{voice}', model: '{model}', output_directory: '{outDir}' },
        result: { from: ['content', 'url', 'dir'] },
        caps: {
          timestamps: false,
          formats: ['mp3'],
          instructions: false,
          defaultVoice: 'female-shaonv',
          voices: [{ id: 'female-shaonv' }, { id: 'male-qn-qingse' }, { id: 'audiobook_female_1' }, { id: 'cute_boy' }, { id: 'Charming_Lady' }],
        },
      },
    },
  },
  {
    name: 'minimax-image',
    label: 'MiniMax (MCP)',
    tool: 'text_to_image',
    kinds: ['image'],
    remote: true,
    checked: 'github.com/MiniMax-AI/MiniMax-MCP, minimax_mcp/server.py',
    map: {
      image: {
        args: {
          prompt: '{prompt}',
          aspect_ratio: '{aspect}',
          n: '{count}',
          model: '{model}',
          area: { $from: 'quality', map: { draft: '1K', standard: '2K', high: '4K' }, default: '2K' },
          output_directory: '{outDir}',
        },
        result: { from: ['content', 'url', 'dir'] },
        caps: { references: false, transparent: false, maxCount: 4, aspects: ['1:1', '16:9', '4:3', '3:2', '2:3', '3:4', '9:16', '21:9'] },
      },
    },
  },
  {
    name: 'elevenlabs-sfx',
    label: 'ElevenLabs (MCP)',
    tool: 'text_to_sound_effects',
    kinds: ['sfx'],
    remote: true,
    checked: 'github.com/elevenlabs/elevenlabs-mcp, elevenlabs_mcp/server.py (0.12.2)',
    map: {
      sfx: {
        // One sound a call, 0.5 to 5 seconds (the tool refuses others).
        args: { text: '{prompt}', duration_seconds: '{seconds}', loop: '{loop}', output_directory: '{outDir}' },
        result: { from: ['content', 'dir'] },
        caps: { loop: true, seconds: { min: 0.5, max: 5 } },
        perCall: 1,
      },
    },
  },
  {
    name: 'elevenlabs-music',
    label: 'ElevenLabs (MCP)',
    tool: 'compose_music',
    kinds: ['music'],
    remote: true,
    checked: 'github.com/elevenlabs/elevenlabs-mcp, elevenlabs_mcp/server.py (0.12.2)',
    map: {
      music: {
        // One piece a call, 3 to 600 seconds, by `music_length_ms`.
        args: { prompt: '{prompt}', music_length_ms: '{ms}', force_instrumental: '{instrumental}', model_id: '{model}', output_directory: '{outDir}' },
        result: { from: ['content', 'dir'] },
        caps: { instrumental: true, seconds: { min: 3, max: 600 } },
        perCall: 1,
      },
    },
  },
  {
    name: 'minimax-video',
    label: 'MiniMax (MCP)',
    tool: 'generate_video',
    kinds: ['video'],
    remote: true,
    checked: 'github.com/MiniMax-AI/MiniMax-MCP, minimax_mcp/server.py (generate_video, query_video_generation)',
    map: {
      video: {
        // Its models take 6 or 10 seconds; the resolution is left to the model's default, which takes both.
        args: {
          prompt: '{prompt}',
          model: '{model}',
          first_frame_image: '{firstFrame}',
          duration: { $from: 'seconds', nearest: [6, 10] },
          output_directory: '{outDir}',
          async_mode: true,
        },
        result: { from: ['content', 'url', 'dir'] },
        caps: { seconds: { min: 6, max: 10 }, firstFrame: true },
        wait: {
          tool: 'query_video_generation',
          args: { task_id: '{task}', output_directory: '{outDir}' },
          task: { after: 'Task ID: ' },
          pending: { text: ['still processing'] },
          every: 20,
        },
      },
    },
  },
] satisfies MediaToolPreset[]);

/** A shipped mapping by name. */
export const mediaToolPreset = (name: string | undefined): MediaToolPreset | undefined => (name ? MEDIA_TOOL_PRESETS.find((p) => p.name === name) : undefined);

/** The shipped mappings for a tool of that name (making `kind`, when given). */
export const mediaToolPresetsFor = (tool: string, kind?: string): MediaToolPreset[] => MEDIA_TOOL_PRESETS.filter((p) => p.tool === tool && (!kind || p.kinds.includes(kind)));

// ---- checking an entry ----------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isScalar = (value: unknown): boolean => value === null || ['string', 'number', 'boolean'].includes(typeof value);
/** A place in a result: `root(.key|[*])*`. */
const PLACE = /^(structuredContent|content|json|text)(\[\*\]|\.\*|\.[A-Za-z0-9_$-]+(\[\*\])?)*$/;
/** A path in a voice item. */
const ITEM_PATH = /^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/;

function placesProblem(value: unknown, at: string): string | null {
  if (!Array.isArray(value) || !value.length || value.length > 8 || value.some((p) => typeof p !== 'string' || p.length > 200 || !PLACE.test(p))) {
    return `${at}: places in the result, such as "structuredContent.url" or "json[*]".`;
  }
  return null;
}

function valueProblem(value: unknown, at: string, depth = 0): string | null {
  if (depth > 8) return `${at}: nested too deep.`;
  if (isScalar(value)) return null;
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const problem = valueProblem(item, `${at}[${i}]`, depth + 1);
      if (problem) return problem;
    }
    return null;
  }
  if (!isRecord(value)) return `${at}: text, a number, true/false, a list or an object.`;
  if ('$from' in value) {
    if (typeof value.$from !== 'string' || !/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(value.$from)) return `${at}.$from: the name of a value of the request.`;
    if (Object.keys(value).some((k) => !['$from', 'map', 'nearest', 'default'].includes(k))) return `${at}: a lookup has $from, map or nearest, and default only.`;
    if (value.map !== undefined && (!isRecord(value.map) || Object.values(value.map).some((v) => !isScalar(v)))) return `${at}.map: values by the request's text.`;
    if (value.nearest !== undefined) {
      if (value.map !== undefined) return `${at}: map or nearest, not both.`;
      if (!Array.isArray(value.nearest) || !value.nearest.length || value.nearest.length > 32 || value.nearest.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return `${at}.nearest: the numbers the tool takes.`;
    }
    if (value.default !== undefined && !isScalar(value.default)) return `${at}.default: text, a number or true/false.`;
    return null;
  }
  for (const [key, item] of Object.entries(value)) {
    const problem = valueProblem(item, `${at}.${key}`, depth + 1);
    if (problem) return problem;
  }
  return null;
}

/** Why a mapping is unusable, or null. */
export function mediaToolMapProblem(value: unknown, at = 'map'): string | null {
  if (!isRecord(value)) return `${at}: an object, by kind ({"speech": {"args": {…}}}).`;
  if (JSON.stringify(value).length > MEDIA_TOOL_MAP_MAX_BYTES) return `${at}: at most ${MEDIA_TOOL_MAP_MAX_BYTES} bytes.`;
  for (const [kind, entry] of Object.entries(value)) {
    const here = `${at}.${kind}`;
    if (!MEDIA_TOOL_KIND.test(kind)) return `${here}: not a kind's name.`;
    if (!isRecord(entry)) return `${here}: {args, result?, caps?, voices?, perCall?, wait?}.`;
    if (Object.keys(entry).some((k) => !['args', 'result', 'caps', 'voices', 'perCall', 'wait'].includes(k))) return `${here}: args, result, caps, voices, perCall and wait only.`;
    if (entry.args !== undefined) {
      if (!isRecord(entry.args)) return `${here}.args: the tool's arguments, an object.`;
      const problem = valueProblem(entry.args, `${here}.args`);
      if (problem) return problem;
    }
    if (entry.result !== undefined) {
      const result = entry.result;
      if (!isRecord(result)) return `${here}.result: {from?, paths?, urls?, text?, …}.`;
      for (const key of Object.keys(result)) if (!['from', 'paths', 'urls', 'text', 'segments', 'language', 'model', 'n', 'failed', 'revisedPrompt'].includes(key)) return `${here}.result.${key}: not a field of a result's mapping.`;
      if (result.from !== undefined) {
        const from = result.from;
        if (!Array.isArray(from) || !from.length || from.some((o) => !MEDIA_TOOL_ORIGINS.includes(o as MediaToolOrigin)) || new Set(from).size !== from.length) {
          return `${here}.result.from: some of ${MEDIA_TOOL_ORIGINS.join(', ')}, in the order tried.`;
        }
      }
      for (const key of ['paths', 'urls', 'text', 'segments', 'language', 'model', 'n', 'failed', 'revisedPrompt'] as const) {
        if (result[key] === undefined) continue;
        const problem = placesProblem(result[key], `${here}.result.${key}`);
        if (problem) return problem;
      }
    }
    if (entry.caps !== undefined && !isRecord(entry.caps)) return `${here}.caps: what it can do, an object.`;
    if (entry.voices !== undefined) {
      const voices = entry.voices;
      if (!isRecord(voices)) return `${here}.voices: {tool, args?, items, id, name?}.`;
      if (typeof voices.tool !== 'string' || !MEDIA_TOOL_NAME.test(voices.tool)) return `${here}.voices.tool: the name of the tool that lists voices.`;
      if (voices.args !== undefined) {
        if (!isRecord(voices.args)) return `${here}.voices.args: an object.`;
        const problem = valueProblem(voices.args, `${here}.voices.args`);
        if (problem) return problem;
      }
      const items = placesProblem(voices.items, `${here}.voices.items`);
      if (items) return items;
      if (typeof voices.id !== 'string' || !ITEM_PATH.test(voices.id)) return `${here}.voices.id: where each voice's id is (such as voice_id).`;
      if (voices.name !== undefined && (typeof voices.name !== 'string' || !ITEM_PATH.test(voices.name))) return `${here}.voices.name: where each voice's name is.`;
    }
    if (entry.perCall !== undefined && (typeof entry.perCall !== 'number' || !Number.isInteger(entry.perCall) || entry.perCall < 1 || entry.perCall > MEDIA_MAX_CLIPS)) {
      return `${here}.perCall: the most clips one call makes, 1 to ${MEDIA_MAX_CLIPS}.`;
    }
    if (entry.wait !== undefined) {
      const problem = waitProblem(entry.wait, `${here}.wait`);
      if (problem) return problem;
    }
  }
  return null;
}

/** Why a mapping's wait for a long job is unusable, or null. */
function waitProblem(wait: unknown, at: string): string | null {
  if (!isRecord(wait)) return `${at}: {tool, args?, task, pending, every?}.`;
  if (Object.keys(wait).some((k) => !['tool', 'args', 'task', 'pending', 'every'].includes(k))) return `${at}: tool, args, task, pending and every only.`;
  if (typeof wait.tool !== 'string' || !MEDIA_TOOL_NAME.test(wait.tool)) return `${at}.tool: the name of the tool asked how the job is going.`;
  if (wait.args !== undefined) {
    if (!isRecord(wait.args)) return `${at}.args: an object.`;
    const problem = valueProblem(wait.args, `${at}.args`);
    if (problem) return problem;
  }
  const task = wait.task;
  if (!isRecord(task) || Object.keys(task).some((k) => k !== 'places' && k !== 'after') || (task.places === undefined && task.after === undefined)) {
    return `${at}.task: where the first answer gives the job's id ({"places": [...]} or {"after": "Task ID: "}).`;
  }
  if (task.places !== undefined) {
    const problem = placesProblem(task.places, `${at}.task.places`);
    if (problem) return problem;
  }
  if (task.after !== undefined && (typeof task.after !== 'string' || !task.after.trim() || task.after.length > 80)) return `${at}.task.after: the words just before the job's id, up to 80 characters.`;
  const pending = wait.pending;
  const words = (value: unknown): boolean => Array.isArray(value) && value.length > 0 && value.length <= 8 && value.every((v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 120);
  if (!isRecord(pending) || Object.keys(pending).some((k) => !['text', 'places', 'values'].includes(k))) return `${at}.pending: how an answer says the job still runs ({"text": [...]} or {"places": [...], "values": [...]}).`;
  if (pending.text === undefined && pending.places === undefined) return `${at}.pending: text, or places with values.`;
  if (pending.text !== undefined && !words(pending.text)) return `${at}.pending.text: up to 8 words or phrases.`;
  if (pending.places !== undefined) {
    const problem = placesProblem(pending.places, `${at}.pending.places`);
    if (problem) return problem;
    if (!words(pending.values)) return `${at}.pending.values: the values at those places while the job runs.`;
  } else if (pending.values !== undefined) return `${at}.pending.values: with places.`;
  if (wait.every !== undefined && (typeof wait.every !== 'number' || !Number.isFinite(wait.every) || wait.every < MEDIA_TOOL_WAIT_MIN_SECONDS || wait.every > 600)) {
    return `${at}.every: seconds between two questions, ${MEDIA_TOOL_WAIT_MIN_SECONDS} to 600.`;
  }
  return null;
}

/**
 * Why a source entry that binds a tool is unusable, or null: the binding, a shipped mapping's name or a mapping of its
 * own (one at least), and none of what the other two ways have (a key: the connector keeps its own).
 */
export function mediaToolEntryProblem(value: Record<string, unknown>): string | null {
  const tool = value.tool;
  if (!isRecord(tool)) return 'tool: {server, name}, the connector and its tool.';
  if (typeof tool.server !== 'string' || !MEDIA_TOOL_SERVER.test(tool.server)) return "tool.server: the connector's name in connectors.json, or host:<name>.";
  if (typeof tool.name !== 'string' || !MEDIA_TOOL_NAME.test(tool.name)) return "tool.name: the tool's name.";
  if (Object.keys(tool).some((k) => k !== 'server' && k !== 'name')) return 'tool: server and name only.';
  if (value.provider !== undefined || value.command !== undefined) return 'tool, provider or command: one of the three.';
  if (value.apiKey !== undefined) return 'apiKey: a tool of a connector has no key here (the connector keeps its own, in connectors.json).';
  if (value.baseUrl !== undefined) return "baseUrl: a tool of a connector has no address here (the connector's is in connectors.json).";
  if (value.preset === undefined && value.map === undefined) return 'preset (a shipped mapping) or map (your own), one at least.';
  if (value.preset !== undefined && (typeof value.preset !== 'string' || !MEDIA_TOOL_PRESET_NAME.test(value.preset))) return "preset: a shipped mapping's name.";
  if (value.map !== undefined) return mediaToolMapProblem(value.map);
  return null;
}

/** A tool entry's own fields, cleaned (the rest of the entry is cleaned as any source's). */
export function cleanMediaToolEntry(value: Record<string, unknown>): { tool?: MediaToolBinding; preset?: string; map?: MediaToolMap } {
  if (!isRecord(value.tool)) return {};
  const tool = value.tool as unknown as MediaToolBinding;
  return {
    tool: { server: tool.server, name: tool.name },
    ...(typeof value.preset === 'string' ? { preset: value.preset } : {}),
    ...(isRecord(value.map) ? { map: JSON.parse(JSON.stringify(value.map)) as MediaToolMap } : {}),
  };
}

// ---- the mapping a source uses --------------------------------------------------------------------------------------

/** A source's mapping as it is used: the shipped one with the person's laid over it. */
export interface MediaToolResolved {
  map: MediaToolMap;
  label?: string;
  remote: boolean;
  preset?: MediaToolPreset;
}

/**
 * The mapping a tool source uses, or why it has none: its shipped mapping (which must map a tool of the bound name),
 * with its own laid over it kind by kind (`args`, `result` and `caps` field by field; `voices`, `perCall` and `wait`
 * whole), for every kind
 * the source answers.
 */
export function mediaToolResolve(entry: { tool?: MediaToolBinding; preset?: string; map?: MediaToolMap; kinds: readonly string[] }): MediaToolResolved | { problem: string } {
  if (!entry.tool) return { problem: 'It binds no tool.' };
  let preset: MediaToolPreset | undefined;
  if (entry.preset) {
    preset = mediaToolPreset(entry.preset);
    if (!preset) return { problem: `No shipped mapping is named ${entry.preset} in this version (there are ${MEDIA_TOOL_PRESETS.map((p) => p.name).join(', ')}).` };
    if (preset.tool !== entry.tool.name) return { problem: `The shipped mapping ${preset.name} is for a tool named ${preset.tool}, not ${entry.tool.name}.` };
  }
  const map: MediaToolMap = {};
  for (const kind of new Set([...Object.keys(preset?.map ?? {}), ...Object.keys(entry.map ?? {})])) {
    const base = preset?.map[kind] ?? {};
    const own = entry.map?.[kind] ?? {};
    const args = { ...(base.args ?? {}), ...(own.args ?? {}) };
    const result = { ...(base.result ?? {}), ...(own.result ?? {}) };
    const caps = { ...(base.caps ?? {}), ...(own.caps ?? {}) };
    const voices = own.voices ?? base.voices;
    const perCall = own.perCall ?? base.perCall;
    const wait = own.wait ?? base.wait;
    map[kind] = {
      args,
      ...(Object.keys(result).length ? { result } : {}),
      ...(Object.keys(caps).length ? { caps } : {}),
      ...(voices ? { voices } : {}),
      ...(perCall !== undefined ? { perCall } : {}),
      ...(wait ? { wait } : {}),
    };
  }
  // Check the original mappings because the merge fills in missing args. An explicit `args: {}` takes no parameters.
  const missing = entry.kinds.find((kind) => !entry.map?.[kind]?.args && !preset?.map[kind]?.args);
  if (missing) return { problem: `Its mapping says nothing of ${missing}: give map.${missing}.args, or a shipped mapping that makes it.` };
  return { map, ...(preset ? { label: preset.label, preset } : {}), remote: preset?.remote ?? true };
}

/**
 * The kinds of a mapping that one call of a server an agent app lends may not finish: those of
 * {@link MEDIA_TOOL_SLOW_KINDS} it makes in one call (no `wait`). Lists, the doctor and the add-a-source steps say so
 * for a `host:<name>` server; the caller knows whether the server is lent.
 */
export function mediaToolLentSlowKinds(kinds: readonly string[], map: MediaToolMap): MediaKind[] {
  return MEDIA_TOOL_SLOW_KINDS.filter((kind) => kinds.includes(kind) && !map[kind]?.wait);
}

// ---- templates ------------------------------------------------------------------------------------------------------

const ONE = /^\{([A-Za-z][A-Za-z0-9_.]{0,63})\}$/;
const ANY = /\{([A-Za-z][A-Za-z0-9_.]{0,63})\}/g;

/** A value by its name, dotted into objects (`size.w`). */
function valueOf(values: Record<string, unknown>, name: string): unknown {
  let at: unknown = values;
  for (const part of name.split('.')) {
    if (!isRecord(at)) return undefined;
    at = at[part];
  }
  return at;
}

const SKIP = Symbol('skip');

function render(template: MediaToolValue, values: Record<string, unknown>): unknown {
  if (typeof template === 'string') {
    const one = ONE.exec(template);
    if (one) {
      const value = valueOf(values, one[1]!);
      return value === undefined || value === null || value === '' ? SKIP : value;
    }
    let missing = false;
    const text = template.replace(ANY, (_, name: string) => {
      const value = valueOf(values, name);
      if (value === undefined || value === null || typeof value === 'object') {
        missing = true;
        return '';
      }
      return String(value);
    });
    return missing ? SKIP : text;
  }
  if (template === null || typeof template !== 'object') return template;
  if (Array.isArray(template)) return template.map((item) => render(item, values)).filter((item) => item !== SKIP);
  if ('$from' in template && typeof (template as MediaToolLookup).$from === 'string') {
    const lookup = template as MediaToolLookup;
    const value = valueOf(values, lookup.$from);
    if (Array.isArray(lookup.nearest)) {
      const want = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
      const near = Number.isFinite(want) && lookup.nearest.length ? [...lookup.nearest].sort((a, b) => Math.abs(a - want) - Math.abs(b - want) || a - b)[0] : undefined;
      const out = near ?? lookup.default;
      return out === undefined ? SKIP : out;
    }
    const found = value === undefined || value === null ? undefined : lookup.map ? lookup.map[String(value)] : (value as string | number | boolean);
    const out = found ?? lookup.default;
    return out === undefined ? SKIP : out;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(template)) {
    const value = render(item as MediaToolValue, values);
    if (value !== SKIP) out[key] = value;
  }
  return out;
}

/** A mapping's arguments with the request's values put in; an argument whose value the request lacks is left out. */
export function mediaToolArgs(template: Record<string, MediaToolValue> | undefined, values: Record<string, unknown>): Record<string, unknown> {
  return (render(template ?? {}, values) as Record<string, unknown>) ?? {};
}

/** Whether a mapping's arguments use a value of that name. */
export function mediaToolUses(template: Record<string, MediaToolValue> | undefined, name: string): boolean {
  const text = JSON.stringify(template ?? {});
  return text.includes(`{${name}}`) || text.includes(`{${name}.`) || text.includes(`"$from":"${name}"`);
}

// ---- reading a result -----------------------------------------------------------------------------------------------

/** A tool's result as a source reads it (MCP `CallToolResult`). */
export interface MediaToolResultLike {
  content?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
}

/** The text blocks of a result. */
export function mediaToolTexts(result: MediaToolResultLike): string[] {
  return (Array.isArray(result.content) ? result.content : []).filter((c) => isRecord(c) && c.type === 'text' && typeof c.text === 'string').map((c) => (c as { text: string }).text);
}

/** A place's root in a result. */
function rootOf(result: MediaToolResultLike, root: string): unknown {
  if (root === 'structuredContent') return result.structuredContent;
  if (root === 'content') return result.content;
  if (root === 'text') return mediaToolTexts(result).join('\n');
  return mediaToolTexts(result).flatMap((text) => {
    try {
      return [JSON.parse(text) as unknown];
    } catch {
      return [];
    }
  });
}

/** Every leaf of nested lists. */
const flat = (value: unknown): unknown[] => (Array.isArray(value) ? value.flatMap(flat) : [value]);

/** What one place names in a result: every value there (`[*]` takes each item of a list). */
export function mediaToolAt(result: MediaToolResultLike, place: string): unknown[] {
  const match = /^(structuredContent|content|json|text)/.exec(place);
  if (!match) return [];
  let values: unknown[] = [rootOf(result, match[1]!)];
  const rest = place.slice(match[1]!.length);
  for (const step of rest.match(/\[\*\]|\.\*|\.[A-Za-z0-9_$-]+/g) ?? []) {
    if (step === '[*]' || step === '.*') values = values.flatMap(flat);
    else values = values.map((v) => (isRecord(v) ? v[step.slice(1)] : undefined));
    values = values.filter((v) => v !== undefined && v !== null);
  }
  return values.filter((v) => v !== undefined && v !== null);
}

/** What the first of some places that has something names. */
export function mediaToolPick(result: MediaToolResultLike, places: readonly string[] | undefined): unknown[] {
  for (const place of places ?? []) {
    const found = mediaToolAt(result, place);
    if (found.length) return found;
  }
  return [];
}

/** An item's value at a dotted path. */
export function mediaToolItem(item: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), item);
}

/** The voices a list tool's result names, by a mapping's `voices`. */
export function mediaToolVoicesOf(result: MediaToolResultLike, voices: Pick<MediaToolVoices, 'items' | 'id' | 'name'>, most = 500): MediaVoice[] {
  const out: MediaVoice[] = [];
  const seen = new Set<string>();
  for (const item of mediaToolPick(result, voices.items)) {
    const id = mediaToolItem(item, voices.id);
    if (typeof id !== 'string' || !id || id.length > 200 || seen.has(id)) continue;
    seen.add(id);
    const name = voices.name ? mediaToolItem(item, voices.name) : undefined;
    out.push({ id, ...(typeof name === 'string' && name ? { name: name.slice(0, 200) } : {}) });
    if (out.length >= most) break;
  }
  return out;
}

/** Every `https` address in a text (its end trimmed of punctuation). */
export function mediaToolUrlsIn(text: string): string[] {
  return [...text.matchAll(/https:\/\/[^\s'"<>[\]{}()\\`]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, ''));
}

/** Strings anywhere in a value (an object's values, a list's items). */
export function mediaToolStrings(value: unknown, depth = 0): string[] {
  if (depth > 12) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((v) => mediaToolStrings(v, depth + 1));
  if (isRecord(value)) return Object.values(value).flatMap((v) => mediaToolStrings(v, depth + 1));
  return [];
}

/** The job's id the first answer of a long job gives, by a mapping's {@link MediaToolWait}; null: none. */
export function mediaToolTaskOf(result: MediaToolResultLike, wait: Pick<MediaToolWait, 'task'>): string | null {
  const fit = (value: unknown): string | null => {
    const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
    return /^[A-Za-z0-9_.:-]{1,200}$/.test(text) ? text : null;
  };
  for (const value of mediaToolPick(result, wait.task.places)) {
    const id = fit(value);
    if (id) return id;
  }
  const marker = wait.task.after;
  if (marker) {
    for (const text of mediaToolTexts(result)) {
      const at = text.indexOf(marker);
      if (at < 0) continue;
      const word = /^\s*([A-Za-z0-9_-]{1,200})/.exec(text.slice(at + marker.length));
      if (word) return word[1]!;
    }
  }
  return null;
}

/** Whether an answer about a long job says it still runs, by a mapping's {@link MediaToolWait}. */
export function mediaToolPending(result: MediaToolResultLike, wait: Pick<MediaToolWait, 'pending'>): boolean {
  const { text, places, values } = wait.pending;
  if (text?.length) {
    const said = mediaToolTexts(result).join('\n').toLowerCase();
    if (text.some((words) => said.includes(words.toLowerCase()))) return true;
  }
  if (places?.length && values?.length) {
    const wanted = new Set(values.map((v) => v.toLowerCase()));
    if (mediaToolPick(result, places).some((v) => (typeof v === 'string' || typeof v === 'number') && wanted.has(String(v).toLowerCase()))) return true;
  }
  return false;
}

// ---- the person's route ---------------------------------------------------------------------------------------------

/** A tool as the add-a-source steps offer it. */
export interface MediaToolInfo {
  name: string;
  description?: string;
  /** The shipped mappings for a tool of that name. */
  presets?: string[];
}

/** A connector as the add-a-source steps offer it, with its tools. */
export interface MediaToolServerView {
  /** Its key in `connectors.json`, or `host:<name>`. */
  server: string;
  /** A connector of this computer, or a server an agent app lends now. */
  kind: 'connector' | 'host';
  /** It answers now; else {@link reason}. */
  available: boolean;
  reason?: string;
  /** For a lent server: the app that lends it. */
  lender?: string;
  tools: MediaToolInfo[];
}

/** A shipped mapping as the steps offer it. */
export interface MediaToolPresetInfo {
  name: string;
  label: string;
  tool: string;
  kinds: string[];
  checked: string;
  /** The tool it asks how a long job is going (the same server must have it). */
  waits?: string[];
}

/** `POST /api/open-artifacts.media.tools` (`{server?}`): the connectors and their tools, and the shipped mappings. */
export interface MediaToolsRequest {
  /** One connector only. */
  server?: string;
}

/** {@link MediaToolsRequest}'s answer. */
export interface MediaToolsResponse {
  servers: MediaToolServerView[];
  presets: MediaToolPresetInfo[];
}

/** A shipped mapping as the route answers it. */
export const mediaToolPresetInfo = (preset: MediaToolPreset): MediaToolPresetInfo => {
  const waits = [...new Set(Object.values(preset.map).flatMap((entry) => (entry.wait ? [entry.wait.tool] : [])))];
  return { name: preset.name, label: preset.label, tool: preset.tool, kinds: [...preset.kinds], checked: preset.checked, ...(waits.length ? { waits } : {}) };
};

/** The kinds a binding's kinds name that are this version's kinds (a mapping may speak of more). */
export const mediaToolKindsOf = (kinds: readonly string[], known: readonly MediaKind[]): MediaKind[] => known.filter((k) => kinds.includes(k));
