// What Offdesk's agents call the person (OFF-185): the first-run question and the
// field under Settings → 账户. The name lives in the Hub (lib/preferredName.ts).

import { useState } from "react";
import { MessageCircle, UserRound } from "lucide-react";

import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NoticeBanner,
  SectionCard,
} from "@/components/odk-ui";
import {
  cleanPreferredName,
  finishPreferredNameQuestion,
  MAX_PREFERRED_NAME,
  preferredNamePreview,
  savePreferredName,
  shouldAskPreferredName,
  useHubOnboarding,
  usePreferredName,
} from "@/lib/preferredName";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Preview({ name, isZh }: { name: string; isZh: boolean }) {
  return (
    <p
      className="m-0 flex items-start gap-2 text-xs text-muted-foreground"
      data-testid="preferred-name-preview"
    >
      <MessageCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>{preferredNamePreview(name, isZh)}</span>
    </p>
  );
}

/**
 * First run: "How should Offdesk's agents address you?", once, after signing in to the
 * Hub. Skippable; someone who already used Offdesk isn't asked (Settings has the field).
 */
export function PreferredNameFirstRunDialog({
  isZh,
  enabled,
  suggestion,
}: {
  isZh: boolean;
  /** The Hub is reachable. */
  enabled: boolean;
  /** The Cloud account's or the Hub user's name. */
  suggestion: string;
}) {
  const onboarding = useHubOnboarding(enabled);
  const preferred = usePreferredName(enabled);
  const [dismissed, setDismissed] = useState(false);
  const open =
    enabled && !dismissed && shouldAskPreferredName(onboarding.data, preferred.data);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, "preferred-name", () => {
    setName(suggestion);
    setError(null);
  });

  const finish = async (save: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (save && cleanPreferredName(name)) await savePreferredName(name);
      await finishPreferredNameQuestion();
      setDismissed(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) void finish(false);
      }}
      maxWidth="sm"
      data-testid="preferred-name-first-run"
    >
      <DialogHeader>
        <DialogTitle>
          {isZh ? "Offdesk 的智能体该怎么称呼你？" : "What should Offdesk's agents call you?"}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "每个 Bot 和终端里的智能体都会这样称呼你。以后可以在设置里改。"
            : "Every Bot and agent in your terminals will use it. You can change it later in Settings."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        {error ? <NoticeBanner tone="danger" title={error} /> : null}
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void finish(true);
          }}
        >
          <Input
            value={name}
            maxLength={MAX_PREFERRED_NAME}
            autoFocus
            placeholder={isZh ? "例如：Ryan" : "e.g. Ryan"}
            onChange={(e) => setName(e.target.value)}
            aria-label={isZh ? "称呼" : "Preferred name"}
            data-testid="preferred-name-first-run-input"
          />
          <Preview name={name} isZh={isZh} />
        </form>
      </DialogBody>
      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={() => void finish(false)}
          data-testid="preferred-name-first-run-skip"
        >
          {isZh ? "跳过" : "Skip"}
        </Button>
        <Button
          type="button"
          disabled={busy || !cleanPreferredName(name)}
          onClick={() => void finish(true)}
          data-testid="preferred-name-first-run-save"
        >
          {isZh ? "就这样称呼我" : "Use this name"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Settings → 账户: change or clear the name. */
export function PreferredNameSettingsCard({
  isZh,
  suggestion,
}: {
  isZh: boolean;
  suggestion: string;
}) {
  const preferred = usePreferredName(true);
  const saved = preferred.data ?? "";
  // null: the field shows what's saved; a string: what's being typed
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = draft ?? saved;
  const changed = cleanPreferredName(value) !== saved;

  const save = async (next: string) => {
    setBusy(true);
    setError(null);
    try {
      await savePreferredName(next);
      setDraft(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={isZh ? "称呼" : "Preferred name"}
      icon={<UserRound className="size-4 text-muted-foreground" />}
      description={
        isZh
          ? "Offdesk 的 Bot 和终端里的智能体怎么称呼你。不填就称呼你「你」。"
          : "What Offdesk's Bots and terminal agents call you. Left empty, they just say \"you\"."
      }
      data-testid="preferred-name-settings"
      actions={
        <>
          {saved ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void save("")}
              data-testid="preferred-name-settings-clear"
            >
              {isZh ? "清空" : "Clear"}
            </Button>
          ) : null}
          <Button
            type="submit"
            form="preferred-name-settings-form"
            variant="primary"
            size="sm"
            disabled={busy || !changed}
          >
            {isZh ? "保存" : "Save"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <NoticeBanner tone="danger" title={error} /> : null}
        <form
          id="preferred-name-settings-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (changed) void save(value);
          }}
        >
          <Input
            value={value}
            maxLength={MAX_PREFERRED_NAME}
            disabled={preferred.isLoading}
            placeholder={suggestion || (isZh ? "例如：Ryan" : "e.g. Ryan")}
            onChange={(e) => setDraft(e.target.value)}
            aria-label={isZh ? "称呼" : "Preferred name"}
            data-testid="preferred-name-settings-input"
          />
        </form>
        <Preview name={value} isZh={isZh} />
      </div>
    </SectionCard>
  );
}
