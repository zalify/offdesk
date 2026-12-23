import { useEffect, useState } from "react";
import { BookOpen, HardDrive, Loader2, Trash2, UserPlus } from "lucide-react";

import {
  Badge,
  Button,
  Input,
  NoticeBanner,
  SectionCard,
  Textarea,
} from "@/components/odk-ui";
import { getTeamRules, putTeamRules } from "@/lib/botDossierApi";

/** A Space that is only on this computer's Hub (not linked to an Offdesk Cloud team). */
export interface LocalSpaceInfo {
  id: string;
  name: string;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Settings → Space for a Space only on this computer: rename, Space team rules, and delete. */
export function PrecisionLocalSpaceSettings({
  isZh,
  space,
  onRename,
  onDelete,
}: {
  isZh: boolean;
  space: LocalSpaceInfo;
  onRename: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  // Keyed by space id where it's used, so the field starts from each Space's name
  const [name, setName] = useState(space.name);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();

  // Space-scoped team_rules state
  const [rulesText, setRulesText] = useState("");
  const [savedRulesText, setSavedRulesText] = useState("");
  const [rulesLoading, setRulesLoading] = useState(true);
  const [rulesSaving, setRulesSaving] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [rulesSavedNotice, setRulesSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setRulesLoading(true);
    setRulesError(null);
    setRulesSavedNotice(null);
    void getTeamRules(space.id, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const text = res.text ?? "";
        setRulesText(text);
        setSavedRulesText(text);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setRulesError(errorText(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRulesLoading(false);
      });
    return () => controller.abort();
  }, [space.id]);

  const handleSaveRules = async () => {
    setRulesSaving(true);
    setRulesError(null);
    setRulesSavedNotice(null);
    try {
      const res = await putTeamRules(rulesText, space.id);
      const saved = res.text ?? rulesText;
      setRulesText(saved);
      setSavedRulesText(saved);
      const bumped = res.bumped_bots ?? 0;
      setRulesSavedNotice(
        isZh
          ? bumped > 0
            ? `已保存「${space.name}」团队规矩，已自动同步至本 Space 内 ${bumped} 个 Bot。`
            : `已保存「${space.name}」团队规矩。`
          : bumped > 0
            ? `Saved rules for "${space.name}" and bumped ${bumped} Bot(s) in this Space.`
            : `Saved rules for "${space.name}".`,
      );
    } catch (err) {
      setRulesError(errorText(err));
    } finally {
      setRulesSaving(false);
    }
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5" data-testid="precision-local-space-settings">
      {error ? <NoticeBanner tone="danger" title={error} /> : null}
      <SectionCard
        title={isZh ? "名称" : "Name"}
        icon={<HardDrive className="size-4 text-muted-foreground" />}
        description={
          isZh
            ? "这个 Space 只在这台电脑上，邀请成员后会同步到 Offdesk Cloud。"
            : "This Space is only on this computer. Inviting someone syncs it to Offdesk Cloud."
        }
        actions={
          <Button
            type="submit"
            form="precision-local-space-name-form"
            variant="primary"
            size="sm"
            disabled={busy || !trimmed || trimmed === space.name}
          >
            {isZh ? "保存" : "Save"}
          </Button>
        }
      >
        <form
          id="precision-local-space-name-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed && trimmed !== space.name) void run(() => onRename(trimmed));
          }}
        >
          <Input
            value={name}
            maxLength={64}
            onChange={(e) => setName(e.target.value)}
            aria-label={isZh ? "Space 名称" : "Space name"}
            data-testid="precision-local-space-name"
          />
        </form>
      </SectionCard>

      <SectionCard
        title={isZh ? "Space 团队规矩" : "Space Team Rules"}
        icon={<BookOpen className="size-4 text-muted-foreground" />}
        action={
          <Badge variant="brand" size="sm">
            {isZh ? `仅作用于 ${space.name}` : `Scoped to ${space.name}`}
          </Badge>
        }
        description={
          isZh
            ? "仅注入到本 Space 下的所有 Bot（与其他 Space 完全隔离）。保存后自动递增本 Space 内 Bot 的 dossier_version 并热生效。"
            : "Injected only into Bots belonging to this Space (isolated from other Spaces). Saving automatically bumps dossier_version for Bots in this Space."
        }
        data-testid="precision-local-space-team-rules"
        footer={
          rulesLoading
            ? null
            : rulesText !== savedRulesText
              ? isZh
                ? "有未保存的更改"
                : "Unsaved changes"
              : isZh
                ? "已与 Hub 同步"
                : "Synced with Hub"
        }
        actions={
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={rulesLoading || rulesSaving || rulesText === savedRulesText}
            onClick={() => void handleSaveRules()}
            data-testid="precision-local-space-rules-save"
          >
            {rulesSaving ? <Loader2 className="size-3.5 animate-spin" /> : null}
            <span>{isZh ? "保存规矩" : "Save rules"}</span>
          </Button>
        }
      >
        <div className="flex flex-col gap-2.5">
          {rulesError ? <NoticeBanner tone="danger" title={rulesError} /> : null}
          {rulesSavedNotice ? (
            <NoticeBanner tone="success" title={rulesSavedNotice} />
          ) : null}
          {rulesLoading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{isZh ? "正在读取团队规矩…" : "Loading Space rules…"}</span>
            </div>
          ) : (
            <>
              <Textarea
                rows={6}
                value={rulesText}
                onChange={(e) => {
                  setRulesText(e.target.value);
                  setRulesSavedNotice(null);
                }}
                placeholder={
                  isZh
                    ? "例如：报价统一按 EXW 美元计价；发给客户的术语不得包含内部底价或成本结构…"
                    : "e.g. Quote all SKUs in EXW USD; never expose internal cost sheets to customers…"
                }
                aria-label={isZh ? "Space 团队规矩" : "Space team rules"}
                data-testid="precision-local-space-rules-textarea"
              />
            </>
          )}
        </div>
      </SectionCard>

      <SectionCard
        title={isZh ? "删除 Space" : "Delete Space"}
        icon={<Trash2 className="size-4 text-muted-foreground" />}
      >
        {confirmingDelete ? (
          <NoticeBanner
            tone="danger"
            title={isZh ? `确认删除「${space.name}」？` : `Delete ${space.name}?`}
            actions={
              <>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void run(onDelete)}
                  data-testid="precision-local-space-delete-confirm"
                >
                  {isZh ? "删除" : "Delete"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirmingDelete(false)}
                >
                  {isZh ? "取消" : "Cancel"}
                </Button>
              </>
            }
          />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <span className="min-w-0 flex-[1_1_12rem] text-xs leading-relaxed text-muted-foreground">
              {isZh
                ? "对话、Bot、产出和待办不会删除，会移出这个 Space。"
                : "Conversations, Bots, outputs and to-dos are kept and moved out of this Space."}
            </span>
            <Button
              variant="destructive-outline"
              size="sm"
              onClick={() => setConfirmingDelete(true)}
              data-testid="precision-local-space-delete"
            >
              {isZh ? "删除 Space" : "Delete Space"}
            </Button>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

/**
 * Settings → Space 成员 for a Space only on this computer: the first invitation links it
 * to a new Offdesk Cloud team (then its members are managed like any Cloud Space).
 */
export function PrecisionLocalSpaceMembers({
  isZh,
  space,
  signedIn,
  onSignIn,
  onInvite,
}: {
  isZh: boolean;
  space: LocalSpaceInfo;
  signedIn: boolean;
  onSignIn: () => void;
  onInvite: (email: string, role: "member" | "admin") => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  return (
    <div className="flex flex-col gap-5" data-testid="precision-local-space-members">
      {error ? <NoticeBanner tone="danger" title={error} /> : null}
      <SectionCard
        title={isZh ? "邀请成员" : "Invite people"}
        icon={<UserPlus className="size-4 text-muted-foreground" />}
        description={
          isZh
            ? `「${space.name}」现在只在这台电脑上。邀请第一位成员时会在 Offdesk Cloud 建同名 Space，之后成员和权限都在这里管理。`
            : `${space.name} is only on this computer. Inviting the first person creates it on Offdesk Cloud; manage members here afterwards.`
        }
      >
        {signedIn ? (
          <form
            className="flex flex-col gap-2 @md:flex-row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!valid) return;
              setBusy(true);
              setError(null);
              try {
                await onInvite(email.trim(), "member");
                setEmail("");
              } catch (err) {
                setError(errorText(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Input
              type="email"
              value={email}
              placeholder="name@example.com"
              onChange={(e) => setEmail(e.target.value)}
              aria-label={isZh ? "邮箱" : "Email"}
              data-testid="precision-local-space-invite-email"
            />
            <Button type="submit" disabled={busy || !valid}>
              {isZh ? "邀请" : "Invite"}
            </Button>
          </form>
        ) : (
          <Button variant="outline" className="self-start" onClick={onSignIn}>
            {isZh ? "登录 Offdesk Cloud 后邀请" : "Sign in to Offdesk Cloud to invite"}
          </Button>
        )}
      </SectionCard>
    </div>
  );
}
