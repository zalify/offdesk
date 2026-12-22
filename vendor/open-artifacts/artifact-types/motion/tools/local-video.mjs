#!/usr/bin/env node
/** Build the two source fields for a video kept on this computer, without copying it into the film. */
import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';

const chunk = 1024 * 1024;
const usage = 'Usage: node local-video.mjs <video-file>';
async function identify(path) {
  if (!(await stat(path)).isFile()) throw new Error('Select one regular video file.');
  const file = await open(path, 'r');
  try {
    const start = await file.stat();
    const bytes = start.size;
    if (!start.isFile() || bytes < 1 || bytes > 4 * 1024 * chunk) throw new Error('Choose a non-empty video up to 4 GB.');
    const hash = createHash('sha256');
    const part = Buffer.alloc(Math.min(bytes, chunk));
    const ends =
      bytes <= 2 * chunk
        ? [[0, bytes]]
        : [
            [0, chunk],
            [bytes - chunk, bytes],
          ];
    for (const [from, to] of ends) {
      let cursor = from;
      while (cursor < to) {
        const { bytesRead } = await file.read(part, 0, Math.min(part.length, to - cursor), cursor);
        if (!bytesRead) throw new Error('The recording changed while being read. Try again after it finishes saving.');
        hash.update(part.subarray(0, bytesRead));
        cursor += bytesRead;
      }
    }
    const final = await file.stat();
    if (final.size !== bytes || final.mtimeMs !== start.mtimeMs) throw new Error('The recording changed. Try again.');
    return { ref: 'local:v1-' + bytes + '-' + hash.digest('hex').slice(0, 32), local: { bytes } };
  } finally {
    await file.close();
  }
}

if (process.argv[2] === '--help') {
  console.log(usage);
  console.log('Print the ref and local fields for an asset. Check playback and get its dimensions separately.');
} else if (process.argv.length !== 3) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    console.log(JSON.stringify(await identify(process.argv[2])));
  } catch (error) {
    console.error(error.code ? 'Could not read this file (' + error.code + ').' : error.message);
    process.exitCode = 1;
  }
}
