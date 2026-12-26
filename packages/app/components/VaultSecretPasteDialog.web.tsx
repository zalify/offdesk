import React, { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import {
  createVaultSecret,
  errorDetail,
  listVaultSecrets,
  updateVaultSecret,
  type VaultSecretSummary,
} from "@/lib/api";
import {
  humanizeEnvKey,
  maskSecretPreview,
  parseEnvSecretLines,
  type SecretCategory,
} from "@/lib/secretPasteGuard";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";

export interface VaultSecretDialogPrefill {
  mode?: "single" | "env";
  name?: string;
  category?: SecretCategory;
  envVar?: string;
  username?: string;
  secretValue?: string;
  envText?: string;
  /** Distinct token per open so `useDialogOpenInit` re-initializes cleanly. */
  key?: string;
}

export interface VaultSecretPasteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isZh: boolean;
  projectGroup?: string;
  prefill?: VaultSecretDialogPrefill | null;
  onSaved: (
    saved: VaultSecretSummary[],
    options: { notifyBot: boolean },
  ) => void;
}

const CATEGORY_OPTIONS: readonly {
  value: SecretCategory;
  labelZh: string;
  labelEn: string;
}[] = [
  { value: "api_key", labelZh: "API 密钥", labelEn: "API Key" },
  { value: "token", labelZh: "访问令牌", labelEn: "Token" },
  { value: "password", labelZh: "账号密码", labelEn: "Password" },
  { value: "ssh_key", labelZh: "SSH / 私钥", labelEn: "SSH / Private Key" },
  { value: "other", labelZh: "其他", labelEn: "Other" },
];

function categoryLabel(value: SecretCategory, isZh: boolean): string {
  const found = CATEGORY_OPTIONS.find((opt) => opt.value === value);
  if (!found) return value;
  return isZh ? found.labelZh : found.labelEn;
}

function findMatchingExistingSecret(
  existing: readonly VaultSecretSummary[],
  name: string,
  envVar: string,
): VaultSecretSummary | null {
  const normEnv = envVar.trim().toUpperCase();
  const normName = name.trim().toLowerCase();
  if (normEnv) {
    const byEnv = existing.find(
      (item) => (item.env_var ?? "").trim().toUpperCase() === normEnv,
    );
    if (byEnv) return byEnv;
  }
  if (normName) {
    const byName = existing.find(
      (item) => item.name.trim().toLowerCase() === normName,
    );
    if (byName) return byName;
  }
  return null;
}

export function VaultSecretPasteDialog({
  open,
  onOpenChange,
  isZh,
  projectGroup = "",
  prefill = null,
  onSaved,
}: VaultSecretPasteDialogProps) {
  const [mode, setMode] = useState<"single" | "env">("single");
  const [name, setName] = useState("");
  const [category, setCategory] = useState<SecretCategory>("api_key");
  const [envVar, setEnvVar] = useState("");
  const [username, setUsername] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [envText, setEnvText] = useState("");
  const [updateExisting, setUpdateExisting] = useState(true);
  const [notifyBot, setNotifyBot] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingSecrets, setExistingSecrets] = useState<VaultSecretSummary[]>([]);

  const initKey = open ? (prefill?.key ?? "manual") : null;
  useDialogOpenInit(open, initKey, () => {
    setMode(prefill?.mode ?? "single");
    setName(prefill?.name ?? "");
    setCategory(prefill?.category ?? "api_key");
    setEnvVar(prefill?.envVar ?? "");
    setUsername(prefill?.username ?? "");
    setSecretValue(prefill?.secretValue ?? "");
    setShowSecret(false);
    setEnvText(prefill?.envText ?? "");
    setUpdateExisting(true);
    setNotifyBot(true);
    setSaving(false);
    setError(null);
  });

  // Load existing Vault summaries when the dialog opens for duplicate detection.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listVaultSecrets()
      .then((rows) => {
        if (!cancelled) setExistingSecrets(rows);
      })
      .catch(() => {
        if (!cancelled) setExistingSecrets([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const wipeSensitiveState = () => {
    setSecretValue("");
    setEnvText("");
    setShowSecret(false);
    setError(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      wipeSensitiveState();
    }
    onOpenChange(nextOpen);
  };

  const matchedExistingSingle = useMemo(
    () => findMatchingExistingSecret(existingSecrets, name, envVar),
    [envVar, existingSecrets, name],
  );

  const parsedEnvEntries = useMemo(
    () => parseEnvSecretLines(envText),
    [envText],
  );

  const envEntriesWithMatch = useMemo(
    () =>
      parsedEnvEntries.map((entry) => ({
        ...entry,
        displayName: humanizeEnvKey(entry.key),
        existing: findMatchingExistingSecret(
          existingSecrets,
          humanizeEnvKey(entry.key),
          entry.key,
        ),
      })),
    [existingSecrets, parsedEnvEntries],
  );

  const envMatchCount = useMemo(
    () => envEntriesWithMatch.filter((e) => Boolean(e.existing)).length,
    [envEntriesWithMatch],
  );

  const canSaveSingle =
    !saving && name.trim().length > 0 && secretValue.trim().length > 0;
  const canSaveEnv = !saving && envEntriesWithMatch.length > 0;
  const canSave = mode === "single" ? canSaveSingle : canSaveEnv;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);

    try {
      const saved: VaultSecretSummary[] = [];

      if (mode === "single") {
        const trimmedName = name.trim();
        const trimmedEnv = envVar.trim() || undefined;
        const trimmedUser = username.trim() || undefined;
        const rawSecret = secretValue.trim();

        if (matchedExistingSingle && updateExisting) {
          const updated = await updateVaultSecret(matchedExistingSingle.id, {
            name: trimmedName,
            category,
            project_group: projectGroup || matchedExistingSingle.project_group || undefined,
            env_var: trimmedEnv ?? null,
            username: trimmedUser ?? null,
            secret_value: rawSecret,
          });
          saved.push(updated);
        } else {
          const created = await createVaultSecret({
            name: trimmedName,
            category,
            project_group: projectGroup || undefined,
            env_var: trimmedEnv,
            username: trimmedUser,
            secret_value: rawSecret,
          });
          saved.push(created);
        }
      } else {
        for (const item of envEntriesWithMatch) {
          if (item.existing && updateExisting) {
            const updated = await updateVaultSecret(item.existing.id, {
              name: item.existing.name || item.displayName,
              category: item.category,
              env_var: item.key,
              secret_value: item.value,
            });
            saved.push(updated);
          } else {
            const created = await createVaultSecret({
              name: item.displayName,
              category: item.category,
              project_group: projectGroup || undefined,
              env_var: item.key,
              secret_value: item.value,
            });
            saved.push(created);
          }
        }
      }

      // Immediately wipe plaintext secret state before closing and notifying.
      wipeSensitiveState();
      onSaved(saved, { notifyBot });
      onOpenChange(false);
    } catch (err) {
      setError(
        errorDetail(err) ||
          (isZh ? "加密存入 Vault 失败，请重试" : "Failed to save encrypted secret"),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      maxWidth="md"
      data-testid="vault-secret-paste-dialog"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Lock size={15} className="shrink-0 text-brand" />
          <span>
            {isZh ? "加密存入 Vault" : "Save Encrypted Secret to Vault"}
          </span>
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "密钥会直接加密写入本地 Vault，明文绝不进入聊天记录或模型上下文。"
            : "Secrets are encrypted directly into your Vault — plaintext never enters chat history or LLM context."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="gap-3.5">
        <SegmentedControl className="w-full">
          <SegmentedControlItem
            aria-pressed={mode === "single"}
            onClick={() => setMode("single")}
            className="flex-1"
            data-testid="vault-dialog-mode-single"
          >
            {isZh ? "单个密钥" : "Single secret"}
          </SegmentedControlItem>
          <SegmentedControlItem
            aria-pressed={mode === "env"}
            onClick={() => setMode("env")}
            className="flex-1"
            data-testid="vault-dialog-mode-env"
          >
            {isZh ? "批量粘贴 .env" : "Paste .env batch"}
          </SegmentedControlItem>
        </SegmentedControl>

        {mode === "single" ? (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground-secondary">
                  {isZh ? "名称 *" : "Name *"}
                </span>
                <Input
                  size="sm"
                  value={name}
                  disabled={saving}
                  autoComplete="off"
                  data-testid="vault-dialog-name"
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isZh ? "例如 Render API Key" : "e.g. Render API Key"}
                />
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground-secondary">
                  {isZh ? "类型" : "Category"}
                </span>
                <Select
                  value={category}
                  onValueChange={(next) => {
                    if (typeof next === "string") {
                      setCategory(next as SecretCategory);
                    }
                  }}
                  disabled={saving}
                >
                  <SelectTrigger size="sm" data-testid="vault-dialog-category">
                    <SelectValue>{categoryLabel(category, isZh)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {CATEGORY_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {isZh ? opt.labelZh : opt.labelEn}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground-secondary">
                  {isZh ? "环境变量名（可选）" : "Env var (optional)"}
                </span>
                <Input
                  size="sm"
                  value={envVar}
                  disabled={saving}
                  autoComplete="off"
                  spellCheck={false}
                  data-testid="vault-dialog-env-var"
                  onChange={(e) => setEnvVar(e.target.value)}
                  placeholder="RENDER_API_KEY"
                  className="font-mono"
                />
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground-secondary">
                  {isZh ? "用户名 / 账号（可选）" : "Username (optional)"}
                </span>
                <Input
                  size="sm"
                  value={username}
                  disabled={saving}
                  autoComplete="off"
                  spellCheck={false}
                  data-testid="vault-dialog-username"
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={isZh ? "账号或邮箱" : "Account or email"}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-foreground-secondary">
                {isZh ? "密钥值 *" : "Secret value *"}
              </span>
              <div className="relative">
                <Input
                  size="sm"
                  type={showSecret ? "text" : "password"}
                  value={secretValue}
                  disabled={saving}
                  autoComplete="off"
                  spellCheck={false}
                  data-testid="vault-dialog-secret-value"
                  onChange={(e) => setSecretValue(e.target.value)}
                  placeholder={isZh ? "粘贴 API Key、Token 或密码…" : "Paste API key, token, or password…"}
                  className="w-full pr-8 font-mono"
                />
                <UnstyledAction
                  onClick={() => setShowSecret((prev) => !prev)}
                  disabled={saving}
                  aria-label={
                    showSecret
                      ? isZh
                        ? "隐藏明文"
                        : "Hide secret"
                      : isZh
                        ? "显示明文"
                        : "Show secret"
                  }
                  className="absolute top-1/2 right-2 inline-flex -translate-y-1/2 items-center justify-center rounded p-0.5 text-foreground-muted transition-colors hover:text-foreground"
                >
                  {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
                </UnstyledAction>
              </div>
            </div>

            {matchedExistingSingle ? (
              <NoticeBanner
                tone="brand"
                icon={<Lock size={14} className="text-brand" />}
                title={
                  isZh
                    ? `Vault 中已有「${matchedExistingSingle.name}」(${matchedExistingSingle.masked_preview})`
                    : `Existing secret "${matchedExistingSingle.name}" (${matchedExistingSingle.masked_preview}) found`
                }
                description={
                  isZh
                    ? "开启后将覆盖更新已有密钥，避免重复条目。"
                    : "Update the existing entry instead of creating a duplicate."
                }
                actions={
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                    <Switch
                      checked={updateExisting}
                      disabled={saving}
                      onCheckedChange={setUpdateExisting}
                      data-testid="vault-dialog-update-existing"
                    />
                    <span>{isZh ? "更新已有" : "Update existing"}</span>
                  </label>
                }
              />
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-foreground-secondary">
                {isZh ? "粘贴 .env 片段（每行 KEY=VALUE）" : "Paste .env lines (KEY=VALUE per line)"}
              </span>
              <Textarea
                size="sm"
                rows={5}
                value={envText}
                disabled={saving}
                autoComplete="off"
                spellCheck={false}
                data-testid="vault-dialog-env-textarea"
                onChange={(e) => setEnvText(e.target.value)}
                placeholder={"OPENAI_API_KEY=sk-...\nGITHUB_TOKEN=ghp_..."}
                className="font-mono text-xs"
              />
            </div>

            {envEntriesWithMatch.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-lg border border-border-outline bg-background p-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">
                    {isZh
                      ? `已解析 ${envEntriesWithMatch.length} 项密钥`
                      : `Parsed ${envEntriesWithMatch.length} secret(s)`}
                  </span>
                  {envMatchCount > 0 ? (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-foreground-secondary">
                      <Switch
                        checked={updateExisting}
                        disabled={saving}
                        onCheckedChange={setUpdateExisting}
                      />
                      <span>
                        {isZh
                          ? `更新 ${envMatchCount} 项已有`
                          : `Update ${envMatchCount} existing`}
                      </span>
                    </label>
                  ) : null}
                </div>
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                  {envEntriesWithMatch.map((entry) => (
                    <div
                      key={entry.key}
                      className="flex items-center justify-between gap-2 rounded-md border border-border-outline/70 bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Badge variant="mono" size="sm" className="shrink-0">
                          ${entry.key}
                        </Badge>
                        <Badge variant="secondary" size="sm" className="shrink-0">
                          {entry.category}
                        </Badge>
                        {entry.existing && updateExisting ? (
                          <Badge variant="brand" size="sm" className="shrink-0">
                            {isZh ? "更新" : "Update"}
                          </Badge>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                        {maskSecretPreview(entry.value)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-foreground-muted">
                {isZh
                  ? "支持 # 注释与单/双引号值；空值行会自动忽略。"
                  : "Supports # comments and quoted values; empty values are skipped."}
              </p>
            )}
          </div>
        )}

        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
          <Checkbox
            checked={notifyBot}
            disabled={saving}
            onCheckedChange={(checked) => setNotifyBot(Boolean(checked))}
            data-testid="vault-dialog-notify-bot"
          />
          <span>
            {isZh
              ? "保存后自动通知 Bot 读取（仅发送安全 Vault 引用，不含明文）"
              : "Notify Bot to read from Vault after saving (reference only, never plaintext)"}
          </span>
        </label>

        {error ? (
          <span className="text-xs text-danger" role="alert">
            {error}
          </span>
        ) : null}
      </DialogBody>

      <DialogFooter className="items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] text-foreground-muted">
          <ShieldCheck size={13} className="shrink-0 text-success" />
          <span>{isZh ? "ChaCha20-Poly1305 加密存储" : "Encrypted at rest"}</span>
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => handleOpenChange(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={!canSave}
            onClick={() => void handleSave()}
            data-testid="vault-dialog-save-btn"
          >
            <Lock size={12} />
            <span>
              {saving
                ? isZh
                  ? "加密存入中…"
                  : "Encrypting…"
                : mode === "env" && envEntriesWithMatch.length > 1
                  ? isZh
                    ? `加密存入 ${envEntriesWithMatch.length} 项`
                    : `Save ${envEntriesWithMatch.length} secrets`
                  : isZh
                    ? "加密存入 Vault"
                    : "Save to Vault"}
            </span>
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}

export default VaultSecretPasteDialog;
