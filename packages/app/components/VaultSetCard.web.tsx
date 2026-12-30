import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ClipboardPaste, Lock, ShieldCheck } from "lucide-react";
import {
  createVaultSecret,
  errorDetail,
  listVaultSecrets,
  updateVaultSecret,
  type VaultSecretSummary,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "@/lib/queryClient";
import { useIsPhone } from "@/lib/useIsPhone";
import { findStoredVaultSecret, type VaultSetItem } from "@/lib/vaultSetCommands";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/components/odk-ui";

export interface VaultSetCardProps {
  items: readonly VaultSetItem[];
  isZh: boolean;
  /** Told once per save with what was stored: names and ids, never a value. */
  onSaved?: (saved: VaultSecretSummary[]) => void;
}

const NO_SECRETS: VaultSecretSummary[] = [];

function useClipboardPaste(): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    setCan(
      typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function",
    );
  }, []);
  return can;
}

/**
 * Stands in for the `offdesk vault set …` commands of an agent's message: one row
 * per secret, typed here and sent straight to the Vault. What is typed stays in this
 * component until it is saved and is wiped right after; the chat only ever gets the
 * names of what was stored.
 */
export function VaultSetCard({ items, isZh, onSaved }: VaultSetCardProps) {
  const isPhone = useIsPhone();
  const canPaste = useClipboardPaste();
  const stored = useQuery(
    {
      queryKey: odkQueryKeys.vaultSecrets(),
      queryFn: () => listVaultSecrets(),
      staleTime: 15_000,
    },
    odkQueryClient,
  );
  const secrets = stored.data ?? NO_SECRETS;
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savedHere, setSavedHere] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCommands, setShowCommands] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const rows = useMemo(
    () => items.map((item) => ({ item, existing: findStoredVaultSecret(secrets, item) })),
    [items, secrets],
  );
  const storedCount = rows.filter((row) => row.existing).length;
  const missing = rows.length - storedCount;
  const filled = rows.filter((row) => (values[row.item.key] ?? "").trim());
  // A phone has no room for several fields in the message: they open as a page of their own.
  const asPage = isPhone && rows.length > 1;
  const project = items.find((item) => item.project !== "*")?.project ?? null;

  const setValue = (key: string, value: string) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const paste = async (key: string) => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip.trim()) setValue(key, clip.trim());
    } catch {
      // No clipboard permission: the field still takes a paste by hand
    }
  };

  const closeForm = () => {
    setFormOpen(false);
    setValues({});
    setError(null);
  };

  const save = async () => {
    if (saving || filled.length === 0) return;
    setSaving(true);
    setError(null);
    const saved: VaultSecretSummary[] = [];
    const failed: string[] = [];
    let detail = "";
    for (const { item, existing } of filled) {
      const secretValue = (values[item.key] ?? "").trim();
      try {
        saved.push(
          existing
            ? await updateVaultSecret(existing.id, { secret_value: secretValue })
            : await createVaultSecret({
                name: item.name,
                category: item.category,
                project_group: item.project,
                env_var: item.envVar ?? undefined,
                username: item.username ?? undefined,
                notes: item.notes ?? undefined,
                secret_value: secretValue,
              }),
        );
      } catch (err) {
        failed.push(item.name);
        detail = errorDetail(err) || detail;
      }
    }
    // Drop what was typed for everything that is now in the Vault.
    setValues((prev) => {
      const next: Record<string, string> = {};
      for (const { item } of filled) {
        if (failed.includes(item.name)) next[item.key] = prev[item.key] ?? "";
      }
      return next;
    });
    if (saved.length > 0) {
      setSharedQueryData<VaultSecretSummary[]>(
        odkQueryKeys.vaultSecrets(),
        (prev) => [
          ...prev.filter((row) => !saved.some((s) => s.id === row.id)),
          ...saved,
        ],
        [],
      );
      setSavedHere(true);
      onSaved?.(saved);
    }
    if (failed.length > 0) {
      const names = failed.join(isZh ? "、" : ", ");
      setError(
        isZh
          ? `${names} 没存进去${detail ? `：${detail}` : "，请重试"}`
          : `Couldn't save ${names}${detail ? `: ${detail}` : ". Try again."}`,
      );
    } else {
      setFormOpen(false);
    }
    setSaving(false);
  };

  const countLabel =
    storedCount === 0
      ? isZh
        ? `${rows.length} 项`
        : `${rows.length} ${rows.length === 1 ? "secret" : "secrets"}`
      : isZh
        ? `已存 ${storedCount} / ${rows.length}`
        : `${storedCount} of ${rows.length} saved`;

  const saveLabel = saving
    ? isZh
      ? "加密存入中…"
      : "Saving…"
    : filled.length > 0
      ? isZh
        ? `加密存入 ${filled.length} 项`
        : `Save ${filled.length} to Vault`
      : isZh
        ? "加密存入"
        : "Save to Vault";

  const pill = (existing: VaultSecretSummary | null) =>
    existing ? (
      <Badge variant="success" size="sm" className="shrink-0 gap-1" data-testid="vault-set-status">
        <Check size={10} strokeWidth={2.4} />
        <span>{isZh ? "已存" : "Saved"}</span>
      </Badge>
    ) : (
      <Badge variant="secondary" size="sm" className="shrink-0" data-testid="vault-set-status">
        {savedHere ? (isZh ? "可稍后" : "Later") : isZh ? "未填" : "Empty"}
      </Badge>
    );
  // One width for every row's status, so the fields beside it line up
  const status = (existing: VaultSecretSummary | null) => (
    <div className="flex min-w-12 justify-end">{pill(existing)}</div>
  );

  const label = (item: VaultSetItem) => (
    <div className="flex min-w-0 flex-col">
      <span className="truncate text-body font-medium text-foreground">{item.name}</span>
      {item.envVar ? (
        <span className="truncate font-mono text-tiny text-muted-foreground">{item.envVar}</span>
      ) : null}
    </div>
  );

  const field = (
    { item, existing }: (typeof rows)[number],
    size: "sm" | "default",
  ) => (
    <div className="flex min-w-0 items-center gap-1.5">
      <Input
        size={size}
        type="password"
        value={values[item.key] ?? ""}
        disabled={saving}
        autoComplete="off"
        spellCheck={false}
        aria-label={item.name}
        data-testid="vault-set-input"
        onChange={(e) => setValue(item.key, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void save();
          }
        }}
        placeholder={
          existing
            ? isZh
              ? `${existing.masked_preview}，粘贴新值可更新`
              : `${existing.masked_preview}, paste to update`
            : isZh
              ? "粘贴密钥"
              : "Paste the secret"
        }
        className="min-w-0 flex-1 font-mono"
      />
      {canPaste ? (
        <Button
          variant="outline"
          size={size === "sm" ? "xs" : "sm"}
          disabled={saving}
          onClick={() => void paste(item.key)}
          aria-label={isZh ? `粘贴到 ${item.name}` : `Paste into ${item.name}`}
          data-testid="vault-set-paste"
          className="shrink-0"
        >
          <ClipboardPaste size={12} />
          <span>{isZh ? "粘贴" : "Paste"}</span>
        </Button>
      ) : null}
    </div>
  );

  const errorLine = error ? (
    <span className="text-sub text-destructive-foreground" role="alert">
      {error}
    </span>
  ) : null;

  return (
    <CardFrame
      data-testid="vault-set-card"
      data-layout={asPage ? "page" : "inline"}
      className="@container my-1.5 w-full max-w-160"
    >
      <div className="flex items-center gap-2 px-3.5 py-2.5">
        <Lock size={14} className="shrink-0 text-muted-foreground" />
        <span className="text-body font-semibold text-foreground">
          {isZh ? "存入 Vault" : "Save to Vault"}
        </span>
        {project ? (
          <Badge variant="mono" size="sm" className="min-w-0 truncate">
            {project}
          </Badge>
        ) : null}
        <span className="ml-auto shrink-0 text-sub text-muted-foreground" data-testid="vault-set-count">
          {countLabel}
        </span>
      </div>

      <CardPanel className="flex flex-col divide-y divide-border p-0">
        {rows.map((row) => (
          <div
            key={row.item.key}
            data-testid="vault-set-row"
            className={cn(
              "grid min-w-0 items-center gap-x-3 gap-y-2 px-3.5 py-2.5",
              asPage
                ? "grid-cols-[minmax(0,1fr)_auto]"
                : "grid-cols-[minmax(0,1fr)_auto] @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]",
            )}
          >
            {label(row.item)}
            {asPage ? (
              pill(row.existing)
            ) : (
              <>
                {/* Under the name on a narrow card, between name and status on a wide one */}
                <div className="order-last col-span-2 min-w-0 @lg:order-none @lg:col-span-1">
                  {field(row, "sm")}
                </div>
                {status(row.existing)}
              </>
            )}
          </div>
        ))}
      </CardPanel>

      {showCommands ? (
        <pre
          data-testid="vault-set-commands"
          className="overflow-x-auto px-3.5 pt-2.5 font-mono text-tiny leading-relaxed text-muted-foreground"
        >
          {items.map((item) => item.command).join("\n")}
        </pre>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-sub text-muted-foreground">
          <ShieldCheck size={12} className="shrink-0 text-success" />
          <span className="truncate">
            {isZh ? "明文不进聊天记录" : "Never enters the chat"}
          </span>
        </span>
        <Button
          variant="ghost"
          size="xs"
          aria-expanded={showCommands}
          onClick={() => setShowCommands((prev) => !prev)}
          data-testid="vault-set-toggle-commands"
        >
          {showCommands ? (isZh ? "收起命令" : "Hide commands") : isZh ? "查看命令" : "Show commands"}
        </Button>
        <div className="ml-auto flex items-center gap-2">
          {asPage ? (
            <Button
              variant={missing > 0 ? "default" : "outline"}
              size="sm"
              onClick={() => setFormOpen(true)}
              data-testid="vault-set-open-form"
            >
              <Lock size={12} />
              <span>
                {missing > 0
                  ? isZh
                    ? `填写 ${missing} 项`
                    : `Fill in ${missing}`
                  : isZh
                    ? "更新"
                    : "Update"}
              </span>
            </Button>
          ) : (
            <Button
              variant="default"
              size="sm"
              disabled={saving || filled.length === 0}
              onClick={() => void save()}
              data-testid="vault-set-save"
            >
              <Lock size={12} />
              <span>{saveLabel}</span>
            </Button>
          )}
        </div>
        {!asPage && errorLine ? <div className="basis-full">{errorLine}</div> : null}
      </div>

      {asPage ? (
        <Dialog
          open={formOpen}
          onOpenChange={(open) => (open ? setFormOpen(true) : closeForm())}
          fullscreen
          data-testid="vault-set-form"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Lock size={15} className="shrink-0" />
              <span>{isZh ? "存入 Vault" : "Save to Vault"}</span>
            </DialogTitle>
            <DialogDescription>
              {isZh
                ? "填好的会加密存入 Vault，明文不进聊天记录。没填的可以稍后再来。"
                : "What you fill in is encrypted into the Vault and never enters the chat. Leave the rest for later."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="gap-5">
            {rows.map((row) => (
              <div key={row.item.key} className="flex flex-col gap-2" data-testid="vault-set-form-row">
                <div className="flex items-center justify-between gap-2">
                  {label(row.item)}
                  {pill(row.existing)}
                </div>
                {field(row, "default")}
              </div>
            ))}
            {errorLine}
          </DialogBody>
          <DialogFooter>
            <Button
              variant="default"
              disabled={saving || filled.length === 0}
              onClick={() => void save()}
              data-testid="vault-set-save"
              className="w-full"
            >
              <Lock size={14} />
              <span>{saveLabel}</span>
            </Button>
          </DialogFooter>
        </Dialog>
      ) : null}
    </CardFrame>
  );
}

export default VaultSetCard;
