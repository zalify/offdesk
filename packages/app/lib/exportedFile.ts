import { useOdkUiStore } from "./odkUiStore";
import type { SavedDownload } from "./saveDownload";
import { showNotice } from "./workspaceToast";

/**
 * Tell the user an export is ready: iOS has no downloads folder to point at, so the file
 * opens in the app, and everywhere else a notice says where it was saved.
 */
export function showExported(saved: SavedDownload, done: string, isZh: boolean, note?: string): void {
  if (saved.toShow && saved.blobUrl && saved.open) {
    closeExportedFile();
    useOdkUiStore.setState({
      exportedFile: {
        filename: saved.toShow.filename,
        mime: saved.mime ?? "",
        blobUrl: saved.blobUrl,
        share: saved.open,
        note,
      },
    });
    return;
  }
  const where = isZh ? `${done}（${saved.location}）` : `${done} (${saved.location})`;
  showNotice(note ? `${where}${isZh ? "；" : "; "}${note}` : where);
}

export function closeExportedFile(): void {
  const file = useOdkUiStore.getState().exportedFile;
  if (!file) return;
  URL.revokeObjectURL(file.blobUrl);
  useOdkUiStore.setState({ exportedFile: null });
}
