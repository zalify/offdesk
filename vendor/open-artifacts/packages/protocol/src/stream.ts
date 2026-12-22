/**
 * Reading a streamed text body: server-sent events (`text/event-stream`) and newline-delimited lines (NDJSON).
 *
 * Each format has a decoder that takes bytes as they arrive and gives back what they complete (`push`), plus what the
 * end of the stream completes (`end`); `readSse` and `readLines` run one over a `ReadableStream` and own its reader.
 * Bytes are decoded as one UTF-8 stream, so a character split across two chunks is one character, and the decoder is
 * flushed at the end.
 *
 * Platform neutral: `TextDecoder`, `ReadableStream` and typed arrays only.
 */

/** One server-sent event. */
export interface SseEvent {
  /** The `event:` field; absent for a plain message. */
  event?: string;
  /** The block's `id:` field, when it had one. */
  id?: string;
  /** Its `data:` lines joined with "\n". */
  data: string;
}

export interface SseDecoderOptions {
  /**
   * What to do with an event the stream ended inside of (no closing blank line):
   * 'discard' (default; what EventSource does) drops it;
   * 'complete' yields it when every one of its lines was terminated (blank space after the last one aside), and drops
   * it when the stream ended in the middle of a line;
   * 'all' takes an unterminated last line as a line and yields the event.
   */
  atEnd?: 'discard' | 'complete' | 'all';
}

export interface SseDecoder {
  /** The events this chunk completes. */
  push(chunk: Uint8Array): SseEvent[];
  /** The stream ended: the event left over, as `atEnd` says. */
  end(): SseEvent[];
}

export interface LineDecoder {
  /** Complete lines, without their terminator. */
  push(chunk: Uint8Array): string[];
  /** What was left unterminated, when it is not empty. */
  end(): string[];
}

const LF = 0x0a;
const CR = 0x0d;
const COLON = 0x3a;
const SPACE = 0x20;

/**
 * A decoder of `text/event-stream` bytes, as the WHATWG event-stream rules read them: a leading BOM is dropped; a line
 * ends with CRLF, LF or CR (a CR ending one chunk and an LF starting the next are one line end); a line starting with
 * `:` is a comment; a blank line dispatches the block's event when it had a `data` line. `id` is reported only on the
 * event whose block carried it.
 */
export function sseDecoder(options: SseDecoderOptions = {}): SseDecoder {
  const atEnd = options.atEnd ?? 'discard';
  // A TextDecoder drops a BOM at the start of its stream by default.
  const decoder = new TextDecoder();
  /** The current line, unterminated so far. */
  let partial = '';
  /** The last text ended in CR: an LF starting the next is the same line end. */
  let skipLF = false;
  let data: string[] = [];
  let event: string | undefined;
  let id: string | undefined;

  const reset = (): void => {
    data = [];
    event = undefined;
    id = undefined;
  };
  const dispatch = (out: SseEvent[]): void => {
    if (data.length) {
      const message: SseEvent = { data: data.join('\n') };
      if (event !== undefined) message.event = event;
      if (id !== undefined) message.id = id;
      out.push(message);
    }
    reset();
  };
  const line = (text: string, out: SseEvent[]): void => {
    if (text === '') return dispatch(out);
    if (text.charCodeAt(0) === COLON) return;
    const colon = text.indexOf(':');
    const field = colon < 0 ? text : text.slice(0, colon);
    let value = colon < 0 ? '' : text.slice(colon + 1);
    if (value.charCodeAt(0) === SPACE) value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
    else if (field === 'id') {
      if (!value.includes('\0')) id = value;
    }
  };
  const feed = (text: string, out: SseEvent[]): void => {
    if (!text) return;
    let start = 0;
    if (skipLF) {
      skipLF = false;
      if (text.charCodeAt(0) === LF) start = 1;
    }
    for (let i = start; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c !== LF && c !== CR) continue;
      line(partial + text.slice(start, i), out);
      partial = '';
      if (c === CR) {
        if (i + 1 === text.length) skipLF = true;
        else if (text.charCodeAt(i + 1) === LF) i++;
      }
      start = i + 1;
    }
    partial += text.slice(start);
  };

  return {
    push(chunk) {
      const out: SseEvent[] = [];
      feed(decoder.decode(chunk, { stream: true }), out);
      return out;
    },
    end() {
      const out: SseEvent[] = [];
      feed(decoder.decode(), out);
      if (atEnd === 'all') {
        if (partial) line(partial, out);
        dispatch(out);
      } else if (atEnd === 'complete' && !partial.trim()) dispatch(out);
      else reset();
      partial = '';
      skipLF = false;
      return out;
    },
  };
}

/** A decoder of lines: split on LF, one trailing CR taken off each. Blank lines are kept; nothing is trimmed. */
export function lineDecoder(): LineDecoder {
  const decoder = new TextDecoder();
  let partial = '';
  const strip = (text: string): string => (text.charCodeAt(text.length - 1) === CR ? text.slice(0, -1) : text);
  const feed = (text: string, out: string[]): void => {
    let start = 0;
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', start)) {
      out.push(strip(partial + text.slice(start, at)));
      partial = '';
      start = at + 1;
    }
    partial += text.slice(start);
  };
  return {
    push(chunk) {
      const out: string[] = [];
      feed(decoder.decode(chunk, { stream: true }), out);
      return out;
    },
    end() {
      const out: string[] = [];
      feed(decoder.decode(), out);
      const last = strip(partial);
      partial = '';
      if (last) out.push(last);
      return out;
    },
  };
}

/**
 * Runs `decoder` over `body`. Owns the reader: cancels the body when the consumer stops early or throws, and releases
 * the lock at the end. A read error is thrown as it is.
 */
async function* decode<T>(body: ReadableStream<Uint8Array>, decoder: { push(chunk: Uint8Array): T[]; end(): T[] }, onChunk?: () => void): AsyncGenerator<T> {
  const reader = body.getReader();
  let ended = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      onChunk?.();
      yield* decoder.push(value);
    }
    ended = true;
    yield* decoder.end();
  } finally {
    if (!ended) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/**
 * The events of a body as they arrive. `onChunk` runs on every chunk read. Owns the reader: cancels the body when the
 * consumer stops early or throws, releases the lock at the end. A read error is thrown as it is.
 */
export function readSse(body: ReadableStream<Uint8Array>, options: SseDecoderOptions & { onChunk?: () => void } = {}): AsyncGenerator<SseEvent> {
  return decode(body, sseDecoder(options), options.onChunk);
}

/** The lines of a body as they arrive ({@link lineDecoder}), the same way {@link readSse} reads events. */
export function readLines(body: ReadableStream<Uint8Array>, options: { onChunk?: () => void } = {}): AsyncGenerator<string> {
  return decode(body, lineDecoder(), options.onChunk);
}
