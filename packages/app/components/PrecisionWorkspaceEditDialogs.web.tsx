import { useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { WorkspaceLogoPicker } from "./PrecisionWorkspaceLogo.web";

/** What the account menu's pencil opens: the organization, or one space. */
export type WorkspaceEditTarget = { kind: "org" } | { kind: "space"; id: string };

export interface PrecisionWorkspaceEditDialogsProps {
  target: WorkspaceEditTarget | null;
  onClose: () => void;
  orgName: string;
  orgLogo?: string | null;
  unifiedSpaces: readonly UnifiedSpace[];
  cloudSignedIn?: boolean;
  onRenameOrg?: (nextName: string) => void;
  onUploadOrgLogo?: (file: File) => Promise<void>;
  onRemoveOrgLogo?: () => Promise<void>;
  onUploadSpaceLogo?: (space: UnifiedSpace, file: File) => Promise<void>;
  onRemoveSpaceLogo?: (space: UnifiedSpace) => Promise<void>;
}

/** Name and logo of the organization, or a space's logo: the same on phone, foldable and desktop. */
export function PrecisionWorkspaceEditDialogs({
  target,
  onClose,
  orgName,
  orgLogo,
  unifiedSpaces,
  cloudSignedIn = false,
  onRenameOrg,
  onUploadOrgLogo,
  onRemoveOrgLogo,
  onUploadSpaceLogo,
  onRemoveSpaceLogo,
}: PrecisionWorkspaceEditDialogsProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [nameDraft, setNameDraft] = useState(orgName);
  const editingOrg = target?.kind === "org";
  const space =
    target?.kind === "space" ? (unifiedSpaces.find((sp) => sp.id === target.id) ?? null) : null;
  useDialogOpenInit(editingOrg, "org", () => setNameDraft(orgName));
  const closeOnDismiss = (open: boolean) => {
    if (!open) onClose();
  };

  return (
    <>
      <Dialog open={editingOrg} onOpenChange={closeOnDismiss} className="max-w-[420px]">
        <form
          className="flex min-h-0 flex-1 flex-col"
          data-testid="precision-edit-org-dialog"
          onSubmit={(e) => {
            e.preventDefault();
            const next = nameDraft.trim();
            if (next) onRenameOrg?.(next);
            onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>{isZh ? "编辑组织（Org）" : "Edit organization"}</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            {onUploadOrgLogo ? (
              <WorkspaceLogoPicker
                kind="org"
                name={nameDraft.trim() || orgName}
                logo={orgLogo}
                cloudSynced={cloudSignedIn}
                onUpload={onUploadOrgLogo}
                onRemove={onRemoveOrgLogo}
              />
            ) : null}
            {onRenameOrg ? (
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-foreground-secondary">
                  {isZh ? "组织名称" : "Organization name"}
                </span>
                <Input
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder={isZh ? "例如：Acme / 我的总部" : "e.g. Acme / My HQ"}
                />
              </label>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {isZh ? "关闭" : "Close"}
            </Button>
            {onRenameOrg ? (
              <Button type="submit" variant="default" size="sm" disabled={!nameDraft.trim()}>
                {isZh ? "保存" : "Save"}
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </Dialog>

      <Dialog open={space !== null} onOpenChange={closeOnDismiss} className="max-w-[420px]">
        {space ? (
          <div
            className="flex min-h-0 flex-1 flex-col"
            data-testid="precision-edit-space-dialog"
          >
            <DialogHeader>
              <DialogTitle>
                {isZh ? `空间 Logo · ${space.name}` : `Space logo · ${space.name}`}
              </DialogTitle>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-3">
              {onUploadSpaceLogo ? (
                <WorkspaceLogoPicker
                  kind="space"
                  name={space.name}
                  logo={space.logo}
                  color={space.color}
                  cloudSynced={Boolean(cloudSignedIn && space.cloudListId)}
                  onUpload={(file) => onUploadSpaceLogo(space, file)}
                  onRemove={onRemoveSpaceLogo ? () => onRemoveSpaceLogo(space) : undefined}
                />
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="default" size="sm" onClick={onClose}>
                {isZh ? "完成" : "Done"}
              </Button>
            </DialogFooter>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
