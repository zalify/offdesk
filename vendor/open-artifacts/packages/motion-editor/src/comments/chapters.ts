/** The chapters the comments panel lists comments under, and the one a moment is in. */

export interface FilmChapter {
  at: number;
  label: string;
}

/** The chapters comments are listed under: the scenes as played, else the film's own chapters (each later than the last). */
export function commentChapters(parts: readonly { playStart: number; label: string }[], chapters: readonly { t: number; label: string }[]): FilmChapter[] {
  if (parts.length > 0) return parts.map((part) => ({ at: part.playStart, label: part.label }));
  return chapters.filter((chapter, index) => index === 0 || chapter.t > chapters[index - 1]!.t).map((chapter) => ({ at: chapter.t, label: chapter.label }));
}

/** The chapter a moment falls in: the last one starting at or before it, else -1. */
export function chapterAt(chapters: readonly FilmChapter[], time: number): number {
  let found = -1;
  chapters.forEach((chapter, index) => {
    if (chapter.at <= time + 1e-6) found = index;
  });
  return found;
}
