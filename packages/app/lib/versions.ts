// Release versions as the update prompts compare them: "0.23.0", "v0.23.1",
// "0.24.0-rc.1", and from 2026-12-21 the date versions "2026.1221.0"
// (YYYY.MMDD.N), which sort after every 0.x one. Hub/node versions and app versions are separate numbering
// lines; callers only ever compare within one.

interface Parsed {
  core: [number, number, number];
  pre: string[];
}

function parse(version: string): Parsed | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split(".") : [],
  };
}

/** Semver order: negative when `a` is older, 0 when equal, positive when
 * newer; null when either is not a version (then nothing is claimed). */
export function compareVersions(a: string, b: string): number | null {
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i] - right.core[i];
  }
  // A release outranks its own pre-releases.
  if (!left.pre.length || !right.pre.length) return right.pre.length - left.pre.length;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i];
    const y = right.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) - Number(y);
    if (xn !== yn) return xn ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Order by major.minor only: a patch behind is not "behind" for prompts
 * that send someone off to update another machine. With the date versions
 * (YYYY.MMDD.N, from 2026-12-21; docs/releasing.md) that is the day: another
 * release of the same day is a patch, the day before is behind. Null when
 * either is not a version. */
export function compareMinor(a: string, b: string): number | null {
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return null;
  return left.core[0] - right.core[0] || left.core[1] - right.core[1];
}
