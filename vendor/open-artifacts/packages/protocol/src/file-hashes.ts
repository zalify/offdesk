/**
 * When a file's hash, kept by the file's size and modification time, may be used again without reading the file.
 *
 * A file system stamps a write with its clock rounded to its own tick: two seconds on FAT, one on HFS+ and ext3, a
 * few milliseconds on NTFS and ext4 as the system clock moves on. Two writes of the same size within one tick leave
 * the same size and time behind them, so a hash taken between the two would pass for the second write's bytes. As git
 * does with its index, a kept hash is used again only when its bytes were read well after the time the file was
 * written: every write after the read then has a later time. A file written moments ago is read again each time,
 * until its time is old enough.
 *
 * A time set by hand (or copied with a file) to one a kept hash already has, with the same size, is not seen.
 */

/**
 * How long after a file's modification time its bytes must have been read for their hash to be kept: longer than any
 * file system's tick (FAT's two seconds) and the system clock's own.
 */
export const FILE_TIME_SETTLED_MS = 3000;

/** A file's hash as kept: the size and modification time the file had, and when its bytes were read. */
export interface KeptFileHash {
  size: number;
  mtimeMs: number;
  /**
   * `Date.now()` taken before the bytes were read (before they were written, for bytes this process wrote itself and
   * hashed as it wrote them).
   */
  readAt: number;
}

/** Whether `kept` is still the hash of a file whose size and modification time are now `size` and `mtimeMs`. */
export function keptHashHolds(kept: KeptFileHash | undefined, size: number, mtimeMs: number): boolean {
  return !!kept && kept.size === size && kept.mtimeMs === mtimeMs && kept.readAt - kept.mtimeMs >= FILE_TIME_SETTLED_MS;
}
