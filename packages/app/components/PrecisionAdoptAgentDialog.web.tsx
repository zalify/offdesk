import React from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { useI18n } from "@/lib/i18n";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/components/odk-ui";

export interface AdoptAgentDialogState {
  record: LocalAgentTaskRecord;
  name: string;
  role: string;
  saving: boolean;
  error: string | null;
}

export interface PrecisionAdoptAgentDialogProps {
  state: AdoptAgentDialogState | null;
  onChangeState: (
    updater: (prev: AdoptAgentDialogState | null) => AdoptAgentDialogState | null,
  ) => void;
  onSubmit: () => Promise<void>;
}

export function PrecisionAdoptAgentDialog({
  state,
  onChangeState,
  onSubmit,
}: PrecisionAdoptAgentDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  return (
    <Dialog
      open={Boolean(state)}
      onOpenChange={(open) => {
        if (!open && !state?.saving) onChangeState(() => null);
      }}
      data-testid="precision-adopt-dialog"
      className="max-w-[400px]"
    >
      {state ? (
        <>
          <DialogHeader>
            <DialogTitle>
              {isZh ? "升格为智能体" : "Promote to Agent"}
            </DialogTitle>
            <DialogDescription>
              {isZh
                ? "给这位智能体起个名字和职责，之后会固定显示在「智能体」列表中，并拥有独立的人设、规则和长期记忆。"
                : "Give this Agent a name and role. It will be pinned in your Agents list with its own Soul, Rules, and Memory."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Input
              autoFocus
              value={state.name}
              onChange={(e) =>
                onChangeState((prev) =>
                  prev ? { ...prev, name: e.target.value } : null,
                )
              }
              placeholder={isZh ? "名字（例如：专门写合同的）" : "Name"}
            />
            <Input
              value={state.role}
              onChange={(e) =>
                onChangeState((prev) =>
                  prev ? { ...prev, role: e.target.value } : null,
                )
              }
              onKeyDown={(e) => {
                if (isImeComposingEvent(e)) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void onSubmit();
                }
              }}
              placeholder={isZh ? "职责简介（可选）" : "Role summary (optional)"}
            />
            {state.error ? (
              <div className="text-[12.5px] text-danger">{state.error}</div>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={state.saving}
              onClick={() => onChangeState(() => null)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={state.saving || !state.name.trim()}
              onClick={() => void onSubmit()}
            >
              {state.saving
                ? isZh
                  ? "保存中…"
                  : "Saving…"
                : isZh
                  ? "确认升格"
                  : "Promote"}
            </Button>
          </DialogFooter>
        </>
      ) : null}
    </Dialog>
  );
}

export default PrecisionAdoptAgentDialog;
