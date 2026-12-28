import React from "react";
import { Crown } from "lucide-react";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { useI18n } from "@/lib/i18n";
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/odk-ui";

const DEFAULT_SPACE_SENTINEL = "__default__";

export interface AdoptAgentDialogState {
  record: LocalAgentTaskRecord;
  name: string;
  handle?: string;
  role: string;
  spaceId?: string | null;
  isManager?: boolean;
  saving: boolean;
  error: string | null;
}

export interface PrecisionAdoptAgentDialogProps {
  state: AdoptAgentDialogState | null;
  spaces?: readonly SpaceInfo[];
  onChangeState: (
    updater: (prev: AdoptAgentDialogState | null) => AdoptAgentDialogState | null,
  ) => void;
  onSubmit: () => Promise<void>;
}

export function PrecisionAdoptAgentDialog({
  state,
  spaces = [],
  onChangeState,
  onSubmit,
}: PrecisionAdoptAgentDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const selectedSpaceValue = state?.spaceId ?? DEFAULT_SPACE_SENTINEL;
  const selectedSpaceLabel =
    selectedSpaceValue === DEFAULT_SPACE_SENTINEL
      ? isZh
        ? "默认项目"
        : "Default project"
      : (spaces.find((s) => s.id === selectedSpaceValue)?.name ??
        (isZh ? "默认项目" : "Default project"));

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
                ? "给这位智能体起个名字和 @handle，之后会固定显示在「智能体」列表中，支持在任意对话里 @它 派活，并拥有独立的 SOUL 与长期记忆。"
                : "Give this Agent a name and @handle. It will be pinned in your Agents list, reachable via @mention from any chat, with its own Soul and Memory."}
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
              placeholder={isZh ? "名字（例如：公众号写手）" : "Name (e.g. WeChat Writer)"}
            />
            <Input
              value={state.handle ?? ""}
              onChange={(e) =>
                onChangeState((prev) =>
                  prev ? { ...prev, handle: e.target.value } : null,
                )
              }
              placeholder={
                isZh
                  ? "@handle（可选，如 wechat，留空自动生成）"
                  : "@handle (optional, e.g. wechat)"
              }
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
            {spaces.length > 0 ? (
              <Select
                value={selectedSpaceValue}
                onValueChange={(value) => {
                  if (typeof value !== "string") return;
                  onChangeState((prev) =>
                    prev
                      ? {
                          ...prev,
                          spaceId:
                            value === DEFAULT_SPACE_SENTINEL ? null : value,
                        }
                      : null,
                  );
                }}
              >
                <SelectTrigger size="sm" aria-label={isZh ? "所属项目" : "Project"}>
                  <SelectValue>{selectedSpaceLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={DEFAULT_SPACE_SENTINEL}>
                    {isZh ? "默认项目" : "Default project"}
                  </SelectItem>
                  {spaces.map((space) => (
                    <SelectItem key={space.id} value={space.id}>
                      {space.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2.5 text-xs">
              <Checkbox
                checked={Boolean(state.isManager)}
                onCheckedChange={(checked) =>
                  onChangeState((prev) =>
                    prev ? { ...prev, isManager: checked === true } : null,
                  )
                }
                className="mt-0.5"
                data-testid="adopt-agent-manager-checkbox"
              />
              <span className="flex flex-col gap-0.5">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Crown size={12} className="text-amber-500" />
                  <span>
                    {isZh ? "设为项目管理者（Manager）" : "Set as Project Manager"}
                  </span>
                </span>
                <span className="text-[11px] text-foreground-muted">
                  {isZh
                    ? "每个项目最多一位 Manager（将替换原有 Manager），可创建并调度同项目下属智能体。"
                    : "One Manager per project (replaces any existing Manager). Can spawn and coordinate worker Bots."}
                </span>
              </span>
            </label>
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
