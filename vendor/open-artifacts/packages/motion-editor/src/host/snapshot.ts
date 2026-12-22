import { FILM_COLLECTIONS, VERSION_COLLECTIONS, readFilmVersions, versionFilmDocuments } from '@openartifactsai/motion-core';
import type { DbCapability } from '@openartifactsai/runtime';
import type { FilmDocuments } from './live-film.ts';

/** A batch can be committed between two listings. Do not splice two revisions together. */
export async function readSnapshot(db: DbCapability, version: string | null): Promise<FilmDocuments | null> {
  const paths = version === null ? FILM_COLLECTIONS : [...FILM_COLLECTIONS, ...VERSION_COLLECTIONS];
  for (let attempt = 0; attempt < 4; attempt++) {
    const sets = await Promise.all(
      paths.map(async (name) => (db.listing ? db.listing(name) : { documents: await db.list(name), epoch: undefined, seq: undefined })),
    );
    const epochs = new Set(sets.filter((list) => list.epoch !== undefined).map((list) => JSON.stringify([list.epoch, list.seq])));
    if (epochs.size > 1) continue;
    const all: FilmDocuments = new Map(sets.flatMap((set) => set.documents.map((doc) => [doc.path, doc.data] as const)));
    if (version === null) return all;
    const versions = readFilmVersions(all);
    if (!versions.records.some((v) => v.id === version)) return null;
    return versionFilmDocuments(all, version, versions);
  }
  throw new Error('snapshot changed');
}
