import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, KeyRound, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import {
  deleteOnePasswordConfig,
  getOnePasswordConfig,
  isOnePasswordNotSupportedError,
  saveOnePasswordConfig,
  testOnePasswordConfig,
  type OnePasswordConfigStatus,
} from "@/lib/onepasswordApi";
import type { FilesMachineOption } from "@/lib/precisionFilesHelpers";
import {
  Badge,
  Button,
  Input,
  NoticeBanner,
  SectionCard,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  StatusDot,
} from "@/components/odk-ui";

export interface OnePasswordSettingsCardProps {
  isZh?: boolean;
  machines?: readonly FilesMachineOption[];
  className?: string;
}

const EMPTY_STATUS: OnePasswordConfigStatus = {
  connected: false,
  masked_preview: null,
  allowed_vaults: [],
  allowed_machine_ids: [],
  cached_vaults: [],
  updated_at: null,
};

export function parseCommaSeparatedList(input: string): string[] {
  const out: string[] = [];
  for (const part of input.split(/[,\n，]+/)) {
    const trimmed = part.trim();
    if (trimmed && !out.includes(trimmed)) {
      out.push(trimmed);
    }
  }
  return out;
}

export function formatCommaSeparatedList(items: readonly string[]): string {
  return items.join(", ");
}

export function isMaskedTokenPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.includes("••••") || trimmed.toLowerCase() === "[redacted]";
}

export function OnePasswordSettingsCard({
  isZh = false,
  machines = [],
  className,
}: OnePasswordSettingsCardProps) {
  const [loading, setLoading] = useState(true);
  const [unsupported, setUnsupported] = useState(false);
  const [status, setStatus] = useState<OnePasswordConfigStatus>(EMPTY_STATUS);
  const [tokenInput, setTokenInput] = useState("");
  const [vaultsInput, setVaultsInput] = useState("");
  const [selectedMachines, setSelectedMachines] = useState<string[]>([]);
  const [verifyMachineId, setVerifyMachineId] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const onlineMachines = useMemo(
    () => machines.filter((m) => m.online !== false),
    [machines],
  );

  useEffect(() => {
    if (!verifyMachineId && onlineMachines.length > 0) {
      setVerifyMachineId(onlineMachines[0].id);
    }
  }, [onlineMachines, verifyMachineId]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setUnsupported(false);
    setErrorText(null);
    void getOnePasswordConfig(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setStatus(res);
        setVaultsInput(formatCommaSeparatedList(res.allowed_vaults));
        setSelectedMachines(res.allowed_machine_ids);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (isOnePasswordNotSupportedError(err)) {
          setUnsupported(true);
        } else {
          setErrorText(
            err instanceof Error
              ? err.message
              : isZh
                ? "读取 1Password 配置失败"
                : "Failed to load 1Password settings",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [isZh]);

  const toggleAllowedMachine = useCallback((machineId: string) => {
    setSelectedMachines((prev) =>
      prev.includes(machineId)
        ? prev.filter((id) => id !== machineId)
        : [...prev, machineId],
    );
  }, []);

  const handleSave = useCallback(async () => {
    setErrorText(null);
    setNotice(null);
    const trimmedToken = tokenInput.trim();
    if (!status.connected && !trimmedToken) {
      setErrorText(
        isZh
          ? "请先粘贴 1Password Service Account Token（以 ops_ 开头）。"
          : "Paste a 1Password Service Account token (starting with ops_) first.",
      );
      return;
    }
    if (trimmedToken && isMaskedTokenPlaceholder(trimmedToken)) {
      setErrorText(
        isZh
          ? "请粘贴完整的 Service Account Token，不要粘贴掩码占位符。"
          : "Paste the full Service Account token, not a masked placeholder.",
      );
      return;
    }
    setSaving(true);
    try {
      const next = await saveOnePasswordConfig({
        ...(trimmedToken ? { service_account_token: trimmedToken } : {}),
        allowed_vaults: parseCommaSeparatedList(vaultsInput),
        allowed_machine_ids: selectedMachines,
        ...(trimmedToken && verifyMachineId
          ? { verify_machine_id: verifyMachineId }
          : {}),
      });
      setStatus(next);
      setTokenInput("");
      setVaultsInput(formatCommaSeparatedList(next.allowed_vaults));
      setSelectedMachines(next.allowed_machine_ids);
      setNotice(
        isZh
          ? "已加密保存 1Password 连接配置（Bot 终端无法读取此 Token）。"
          : "1Password Service Account saved encrypted on Hub (hidden from Bot terminals).",
      );
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : isZh
            ? "保存 1Password 配置失败"
            : "Failed to save 1Password settings",
      );
    } finally {
      setSaving(false);
    }
  }, [isZh, selectedMachines, status.connected, tokenInput, vaultsInput, verifyMachineId]);

  const handleTest = useCallback(async () => {
    if (!verifyMachineId) return;
    setErrorText(null);
    setNotice(null);
    setTesting(true);
    try {
      const res = await testOnePasswordConfig(verifyMachineId);
      setStatus((prev) => ({ ...prev, cached_vaults: res.vaults }));
      setNotice(
        isZh
          ? `连接正常，可访问 ${res.vaults.length} 个保险库。`
          : `Connected — ${res.vaults.length} vault(s) accessible.`,
      );
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : isZh
            ? "验证 1Password 连接失败"
            : "Failed to verify 1Password connection",
      );
    } finally {
      setTesting(false);
    }
  }, [isZh, verifyMachineId]);

  const handleDisconnect = useCallback(async () => {
    setErrorText(null);
    setNotice(null);
    setDisconnecting(true);
    try {
      await deleteOnePasswordConfig();
      setStatus(EMPTY_STATUS);
      setTokenInput("");
      setVaultsInput("");
      setSelectedMachines([]);
      setNotice(
        isZh ? "已断开并清除 1Password Token。" : "Disconnected and wiped 1Password token.",
      );
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : isZh
            ? "断开 1Password 失败"
            : "Failed to disconnect 1Password",
      );
    } finally {
      setDisconnecting(false);
    }
  }, [isZh]);

  if (unsupported) return null;

  return (
    <SectionCard
      className={className}
      title={isZh ? "1Password 浏览器自动登录" : "1Password Browser Login"}
      description={
        isZh
          ? "通过只读 Service Account 让 Agent Browser 自动填入账号、密码与 2FA 验证码（TOTP）；Token 仅加密保存在 Hub 并由节点安全执行，Bot 终端与大模型永远看不到明文。"
          : "Let Agent Browser fill usernames, passwords, and live 2FA TOTP codes via a read-only Service Account. The token stays encrypted on the Hub and is never exposed to Bot terminals or models."
      }
      action={
        loading ? (
          <Spinner className="size-4" />
        ) : (
          <div className="flex items-center gap-2">
            <StatusDot tone={status.connected ? "ok" : "idle"} />
            <Badge variant={status.connected ? "secondary" : "outline"}>
              {status.connected
                ? status.masked_preview ?? (isZh ? "已连接" : "Connected")
                : isZh
                  ? "未连接"
                  : "Not connected"}
            </Badge>
          </div>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <NoticeBanner
          tone="neutral"
          icon={<ShieldCheck className="size-4" />}
          title={
            isZh
              ? "最小权限推荐：使用隔离保险库 + 只读 Service Account"
              : "Least-privilege setup: dedicated vault + read-only Service Account"
          }
          description={
            isZh
              ? "在 1Password 新建专用保险库（如 Shared with Offdesk），仅放入允许 Agent 登录的站点，再为其创建只读（read_items）Service Account Token 粘贴到下方。"
              : "Create a dedicated vault in 1Password (e.g. Shared with Offdesk) with only agent-accessible logins, then paste a read-only (read_items) Service Account token below."
          }
        />

        {errorText ? <NoticeBanner tone="danger" title={errorText} /> : null}
        {notice ? <NoticeBanner tone="success" title={notice} /> : null}

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">
            {status.connected
              ? isZh
                ? "轮换 Service Account Token（留空则保持当前 Token）"
                : "Rotate Service Account Token (leave blank to keep current)"
              : isZh
                ? "Service Account Token（只写不回显）"
                : "Service Account Token (write-only)"}
          </label>
          <Input
            type="password"
            autoComplete="off"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="ops_eyJ..."
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">
            {isZh
              ? "允许访问的保险库名称/ID（可选，逗号分隔；留空允许该 Service Account 全部可见保险库）"
              : "Allowed vault names or IDs (optional, comma-separated; empty allows all vaults visible to this token)"}
          </label>
          <Input
            value={vaultsInput}
            onChange={(e) => setVaultsInput(e.target.value)}
            placeholder="Shared with Offdesk"
          />
          {status.cached_vaults.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs text-muted-foreground">
                {isZh ? "已检测到保险库：" : "Accessible vaults:"}
              </span>
              {status.cached_vaults.map((vault) => (
                <Badge key={vault.id} variant="outline">
                  {vault.name || vault.id}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>

        {machines.length > 0 ? (
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium text-foreground">
              {isZh
                ? "允许使用 1Password 的机器（不勾选则所有机器可用）"
                : "Eligible machines (leave unchecked to allow all your machines)"}
            </label>
            <div className="flex flex-wrap gap-2">
              {machines.map((machine) => {
                const active = selectedMachines.includes(machine.id);
                return (
                  <Button
                    key={machine.id}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    onClick={() => toggleAllowedMachine(machine.id)}
                  >
                    {active ? <Check className="mr-1 size-3.5" /> : null}
                    {machine.label}
                  </Button>
                );
              })}
            </div>
          </div>
        ) : null}

        {onlineMachines.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-foreground">
              {isZh ? "用于验证连接的目标机器" : "Machine for connection verification"}
            </label>
            <Select
              value={verifyMachineId}
              onValueChange={(value) => {
                if (typeof value === "string") setVerifyMachineId(value);
              }}
            >
              <SelectTrigger>
                <SelectValue>
                  {onlineMachines.find((m) => m.id === verifyMachineId)?.label ??
                    (isZh ? "选择在线机器" : "Select an online machine")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {onlineMachines.map((machine) => (
                  <SelectItem key={machine.id} value={machine.id}>
                    {machine.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSave()}
          >
            <KeyRound className="mr-1.5 size-4" />
            {saving
              ? isZh
                ? "保存中..."
                : "Saving..."
              : status.connected
                ? isZh
                  ? "保存配置"
                  : "Save changes"
                : isZh
                  ? "验证并连接"
                  : "Verify & Connect"}
          </Button>

          {status.connected && onlineMachines.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              disabled={testing || !verifyMachineId}
              onClick={() => void handleTest()}
            >
              <RefreshCw className="mr-1.5 size-4" />
              {testing
                ? isZh
                  ? "测试中..."
                  : "Testing..."
                : isZh
                  ? "测试连接"
                  : "Test connection"}
            </Button>
          ) : null}

          {status.connected ? (
            <Button
              type="button"
              variant="outline"
              disabled={disconnecting}
              onClick={() => void handleDisconnect()}
            >
              <Trash2 className="mr-1.5 size-4" />
              {disconnecting
                ? isZh
                  ? "断开中..."
                  : "Disconnecting..."
                : isZh
                  ? "断开连接"
                  : "Disconnect"}
            </Button>
          ) : null}
        </div>
      </div>
    </SectionCard>
  );
}
