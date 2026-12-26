import React, { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Button, FileInput, useConfirmDelete } from "@/components/odk-ui";

export interface WorkspaceSquareLogoProps {
  kind: "org" | "space";
  name: string;
  logo?: string | null;
  color?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  /** A space without a logo shows its initial on its color, instead of a color dot. */
  initial?: boolean;
  /** Whose it is isn't known yet: an empty tile. */
  loading?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<WorkspaceSquareLogoProps["size"]>, string> = {
  xs: "size-5 rounded-md text-[10px]",
  sm: "size-6 rounded-md text-[11px]",
  md: "size-7 rounded-lg text-xs",
  lg: "size-14 rounded-xl text-xl",
};

const DOT_CLASSES: Record<NonNullable<WorkspaceSquareLogoProps["size"]>, string> = {
  xs: "size-2",
  sm: "size-2",
  md: "size-2.5",
  lg: "size-4",
};

/**
 * Square rounded logo mark for an Org or Space.
 * Renders the uploaded custom image (`object-cover`) with automatic fallback to
 * the org initial or space color dot if no logo is set or loading fails.
 */
export function WorkspaceSquareLogo({
  kind,
  name,
  logo,
  color,
  size = "md",
  initial = false,
  loading = false,
  className,
}: WorkspaceSquareLogoProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const validLogo = logo && logo !== failedSrc ? logo : null;

  useEffect(() => {
    if (logo && failedSrc && logo !== failedSrc) {
      setFailedSrc(null);
    }
  }, [failedSrc, logo]);

  if (validLogo) {
    return (
      <span
        data-testid={`workspace-square-logo-${kind}`}
        className={cn(
          "relative inline-flex aspect-square shrink-0 items-center justify-center overflow-hidden border border-border-outline/70 bg-surface",
          SIZE_CLASSES[size],
          className,
        )}
      >
        <img
          src={validLogo}
          alt={name}
          onError={() => setFailedSrc(validLogo)}
          className="size-full object-cover"
        />
      </span>
    );
  }

  if (loading) {
    return (
      <span
        className={cn("inline-flex aspect-square shrink-0 bg-muted", SIZE_CLASSES[size], className)}
      />
    );
  }

  if (kind === "org" || initial) {
    const letter = Array.from(name.trim())[0]?.toUpperCase() || "O";
    return (
      <span
        className={cn(
          "inline-flex aspect-square shrink-0 items-center justify-center font-bold",
          kind === "org" ? "bg-foreground text-background" : "text-white",
          SIZE_CLASSES[size],
          className,
        )}
        style={kind === "space" ? { backgroundColor: color || "#2563eb" } : undefined}
      >
        {letter}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex aspect-square shrink-0 items-center justify-center border border-border-outline bg-background",
        SIZE_CLASSES[size],
        className,
      )}
    >
      <span
        className={cn("rounded-full", DOT_CLASSES[size])}
        style={{ backgroundColor: color || "#2563eb" }}
      />
    </span>
  );
}

export interface WorkspaceLogoPickerProps {
  kind: "org" | "space";
  name: string;
  logo?: string | null;
  color?: string | null;
  cloudSynced?: boolean;
  onUpload: (file: File) => Promise<void>;
  onRemove?: () => Promise<void>;
}

/**
 * Coss UI square logo uploader row used in Edit Org and Edit Space dialogs.
 */
export function WorkspaceLogoPicker({
  kind,
  name,
  logo,
  color,
  cloudSynced = false,
  onUpload,
  onRemove,
}: WorkspaceLogoPickerProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onUpload(file);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "上传 Logo 失败"
            : "Failed to upload logo",
      );
    } finally {
      setBusy(false);
    }
  };

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleRemove = async () => {
    if (!onRemove || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onRemove();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "移除 Logo 失败"
            : "Failed to remove logo",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid={`workspace-logo-picker-${kind}`}
      className="flex flex-col gap-2"
    >
      <div className="flex items-center gap-3">
        <WorkspaceSquareLogo
          kind={kind}
          name={name}
          logo={logo}
          color={color}
          size="lg"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <FileInput
              inputRef={fileRef}
              accept="image/png,image/jpeg,image/webp,image/gif"
              data-testid={`workspace-logo-input-${kind}`}
              onChange={(e) => void handleFileChange(e)}
            />
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy}
              data-testid={`workspace-logo-upload-btn-${kind}`}
              onClick={() => fileRef.current?.click()}
              className="gap-1.5"
            >
              {busy ? (
                <Loader2 size={12.5} className="animate-spin" />
              ) : (
                <ImagePlus size={12.5} />
              )}
              <span>
                {logo
                  ? isZh
                    ? "更换图片"
                    : "Replace logo"
                  : isZh
                    ? "上传 Logo"
                    : "Upload logo"}
              </span>
            </Button>
            {logo && onRemove ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={busy}
                data-testid={`workspace-logo-remove-btn-${kind}`}
                onClick={() =>
                  confirmDelete({
                    title: isZh ? "移除 Logo？" : "Remove the logo?",
                    description: isZh
                      ? "会换回默认图标，要再用这张图需要重新上传。"
                      : "The default icon comes back. To use this image again, upload it again.",
                    action: isZh ? "移除" : "Remove",
                    onDelete: handleRemove,
                  })
                }
                className="gap-1 text-foreground-muted hover:text-destructive-foreground"
              >
                <Trash2 size={12} />
                <span>{isZh ? "移除" : "Remove"}</span>
              </Button>
            ) : null}
          </div>
          <p className="m-0 text-[11px] leading-snug text-foreground-muted">
            {cloudSynced
              ? isZh
                ? "自动居中裁切为正方形，存储于云端并同步备份到本地。"
                : "Auto-cropped to a square, saved to Cloud and backed up locally."
              : isZh
                ? "自动居中裁切为正方形，保存在本地 Hub 数据库中。"
                : "Auto-cropped to a square and saved in your local Hub."}
          </p>
        </div>
      </div>
      {error ? (
        <div role="alert" className="text-xs text-destructive-foreground">
          {error}
        </div>
      ) : null}
      {confirmDeleteDialog}
    </div>
  );
}
