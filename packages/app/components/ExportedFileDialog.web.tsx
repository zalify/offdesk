import React from "react";
import { FileText, Share } from "lucide-react";
import { closeExportedFile } from "@/lib/exportedFile";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { Button, Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/odk-ui";
import { PdfCanvasViewer } from "./PdfCanvasViewer.web";

/** A file exported on iOS: a PDF opens right here; sharing or saving it is one tap away. */
export function ExportedFileDialog({ isZh }: { isZh: boolean }): React.ReactElement {
  const file = useOdkUiStore((s) => s.exportedFile);
  const isPdf = file?.mime === "application/pdf";

  return (
    <Dialog
      open={Boolean(file)}
      onOpenChange={(open) => {
        if (!open) closeExportedFile();
      }}
      fullscreen={isPdf}
      data-testid="exported-file-dialog"
    >
      {file ? (
        <>
          <DialogHeader>
            <DialogTitle className="truncate">{file.filename}</DialogTitle>
          </DialogHeader>
          {isPdf ? (
            <PdfCanvasViewer
              blobUrl={file.blobUrl}
              zoom={1}
              isZh={isZh}
              className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto bg-surface-muted p-3"
            />
          ) : (
            <div className="flex flex-col items-center gap-3 px-6 py-8 text-center text-xs text-foreground-muted">
              <FileText size={32} strokeWidth={1.5} />
              <span>
                {isZh ? "文件已导出。点「分享」发给别人，或存到「文件」。" : "Exported. Share it, or save it to Files."}
              </span>
            </div>
          )}
          <DialogFooter className="flex-row items-center justify-end gap-2">
            {file.note ? <span className="mr-auto text-xs text-foreground-muted">{file.note}</span> : null}
            <Button variant="default" size="sm" data-testid="exported-file-share" onClick={() => void file.share()}>
              <Share size={14} />
              <span>{isZh ? "分享" : "Share"}</span>
            </Button>
          </DialogFooter>
        </>
      ) : null}
    </Dialog>
  );
}
