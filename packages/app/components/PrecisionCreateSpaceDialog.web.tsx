import React, { useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  UnstyledAction,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";

const SPACE_COLOR_SWATCHES = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0891b2",
] as const;

/** 新建项目 (a Space): a name and a color. */
export function PrecisionCreateSpaceDialog({
  open,
  onOpenChange,
  onCreate,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: { name: string; color?: string }) => Promise<{ id: string } | void> | void;
  onCreated?: (spaceId: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(SPACE_COLOR_SWATCHES[0]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDialogOpenInit(open, "new-space", () => {
    setName("");
    setColor(SPACE_COLOR_SWATCHES[0]);
    setError(null);
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    setError(null);
    try {
      const created = await onCreate({ name: trimmed, color });
      onOpenChange(false);
      if (created?.id) onCreated?.(created.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : isZh ? "没能创建项目" : "Couldn't create the project",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} maxWidth="sm">
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
        <DialogHeader>
          <DialogTitle>{isZh ? "新建项目" : "New project"}</DialogTitle>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && isImeComposingEvent(e)) e.preventDefault();
            }}
            placeholder={isZh ? "例如：产品 / 增长" : "e.g. Product / Growth"}
            aria-label={isZh ? "项目名称" : "Project name"}
            autoFocus
            data-testid="precision-new-space-input"
          />
          <div className="flex items-center gap-2">
            {SPACE_COLOR_SWATCHES.map((swatch) => (
              <UnstyledAction
                key={swatch}
                onClick={() => setColor(swatch)}
                aria-label={swatch}
                aria-pressed={color === swatch}
                className={cn(
                  "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                  color === swatch ? "scale-110 border-foreground" : "border-transparent",
                )}
              >
                <span className="size-4 rounded-full" style={{ backgroundColor: swatch }} />
              </UnstyledAction>
            ))}
          </div>
          {error ? <p className="text-xs text-danger">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={creating}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button type="submit" variant="default" size="sm" disabled={!name.trim() || creating}>
            {creating ? (isZh ? "创建中…" : "Creating…") : isZh ? "创建" : "Create"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
