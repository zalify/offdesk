import type { DownloadsCapability } from '@openartifactsai/runtime';
import { assertMayExport, saveFile } from '@openartifactsai/editor-kit';
import type { ExportFormat, FrameChrome } from '../shell/frame-chrome.ts';
import { isNonNullObject } from '../utils/objects.ts';

export interface MadeFile {
  filename: string;
  data: ArrayBuffer | Uint8Array<ArrayBuffer>;
  onSaved?: () => void;
}

export type MakeFile = (title: string | null) => Promise<MadeFile | null | 'threw'>;

export interface FileExportDeps {
  shell: Pick<FrameChrome, 'offerExport' | 'declineExport' | 'exportFailed' | 'exportIsDone'>;
  downloads: () => DownloadsCapability | null;
  report: (error: unknown) => void;
}

export interface FileExport {
  isFileOnItsWay(): boolean;
  offer(makeFile: MakeFile | null): void;
}

const MEDIA_TYPES: Record<ExportFormat, string> = {
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function createFileExport(format: ExportFormat, { shell, downloads, report }: FileExportDeps): FileExport {
  let filesOnTheirWay = 0;
  const exportFile = async (makeFile: MakeFile, request: string, title: string | null): Promise<void> => {
    filesOnTheirWay += 1;
    let onSaved: (() => void) | undefined;
    try {
      await assertMayExport(downloads());
      const made = await makeFile(title);
      if (made === 'threw' || made === null) {
        shell.declineExport(request);
        return;
      }
      await saveFile(downloads(), made.filename, new Blob([made.data],
 { type: MEDIA_TYPES[format] }));
      shell.exportIsDone(request);
      onSaved = made.onSaved;
    } catch (error) {
      if ((isErrorWithCode(error) && error.code === 'declined') || (error instanceof Error && error.name === 'AbortError')) {
        shell.declineExport(request);
      } else {
        if (!isErrorWithCode(error)) report(error);
        shell.exportFailed(request, error instanceof Error ? error.message : 'The file could not be saved.');
      }
    } finally {
      filesOnTheirWay -= 1;
    }
    try {
      onSaved?.();
    } catch (error) {
      report(error);
    }
  };
  return {
    isFileOnItsWay: () => filesOnTheirWay > 0,
    offer: (makeFile) => shell.offerExport(format, makeFile === null ? null : (request, title) => void exportFile(makeFile, request, title)),
  };
}

export interface CsvFile {
  filename: string;
  csv: string;
  /** Called once the file is saved. */
  onSaved?: () => void;
}

export interface CsvExport {
  isFileOnItsWay(): boolean;
  offer(makeCsv: ((title: string | null) => Promise<CsvFile | null>) | null): void;
}

export function createCsvExport(deps: FileExportDeps): CsvExport {
  const { offer, isFileOnItsWay } = createFileExport('csv', deps);
  return {
    isFileOnItsWay,
    offer: (makeCsv) =>
      offer(
        makeCsv === null
          ? null
          : async (title) => {
              const csvFile = await makeCsv(title);
              if (csvFile === null) return null;
              return {
                filename: csvFile.filename,
                data: new TextEncoder().encode(UTF8_BOM + csvFile.csv),
                ...(csvFile.onSaved !== undefined && {
                  onSaved: csvFile.onSaved,
                }),
              };
            },
      ),
  };
}

export const isErrorWithCode = (error: unknown): error is { code: string } => isNonNullObject(error) && typeof error.code === 'string';

/** The downloads capability an agent object offers through `use('downloads')`, if it offers one. */
export async function findAgentDownloads(agent: unknown): Promise<DownloadsCapability | null> {
  if (!isNonNullObject(agent)) return null;
  let { use } = agent;
  if (typeof use !== 'function') return null;
  let downloads: unknown = await use.call(agent, 'downloads');
  return isDownloadsCapability(downloads) ? downloads : null;
}
const isDownloadsCapability = (capability: unknown): capability is DownloadsCapability =>
  isNonNullObject(capability) && typeof capability.save === 'function';
/** Whether files can be saved: always when no agent object is there to ask, else when it offers downloads. */
export const canDownloadFromHost = async (agent: unknown): Promise<boolean> =>
  !isNonNullObject(agent) || (await findAgentDownloads(agent)) !== null;

export const UTF8_BOM = '﻿';
