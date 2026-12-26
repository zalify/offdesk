import type { AgentRunRequest } from "@offdesk/shared";
import { approvalQuestion, type ApprovalPromptPreview } from "@/lib/chatApprovalAndMcp";
import {
  Button,
  ComposerAsk,
  ComposerAskOption,
  ComposerAskOptions,
} from "@/components/odk-ui";

/** What the terminal of a chat waits for: a step to allow, a choice, or something to type. */
export function PrecisionRunAsk({
  request,
  preview,
  busy,
  error,
  onAnswer,
  onOpenTerminal,
  isZh,
}: {
  request: AgentRunRequest;
  /** For an approval: what would be done. */
  preview: ApprovalPromptPreview | null;
  busy: boolean;
  error?: string | null;
  onAnswer: (answer: { approve?: boolean; option_id?: string }) => void;
  onOpenTerminal?: () => void;
  isZh: boolean;
}) {
  const failed = error ? (
    <p role="alert" data-testid="chat-ask-error" className="shrink-0 text-xs text-danger">
      {error}
    </p>
  ) : null;
  const openTerminal = onOpenTerminal ? (
    <Button variant="ghost" size="sm" className="ml-auto" onClick={onOpenTerminal}>
      {isZh ? "看终端" : "See terminal"}
    </Button>
  ) : null;

  if (request.kind === "approval" && preview) {
    return (
      <ComposerAsk
        testId="chat-pending-approval"
        title={approvalQuestion(preview, isZh)}
        detail={
          preview.command || preview.isFolderTrust
            ? undefined
            : isZh
              ? "这里看不到具体是什么，先看一眼终端再决定。"
              : "What it is can't be seen here. Look at the terminal first."
        }
        footer={
          <>
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              data-testid="chat-approval-approve"
              onClick={() => onAnswer({ approve: true })}
            >
              {preview.isFolderTrust ? (isZh ? "信任" : "Trust") : isZh ? "允许" : "Allow"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              data-testid="chat-approval-decline"
              onClick={() => onAnswer({ approve: false })}
            >
              {preview.isFolderTrust ? (isZh ? "不信任" : "Don't trust") : isZh ? "不允许" : "Don't allow"}
            </Button>
            {openTerminal}
          </>
        }
      >
        {preview.command ? (
          <code
            data-testid="chat-approval-command"
            className="block max-h-40 shrink-0 overflow-y-auto rounded-lg border border-border bg-card px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]"
          >
            {preview.command}
          </code>
        ) : null}
        {failed}
      </ComposerAsk>
    );
  }

  const options = request.kind === "question" ? (request.options ?? []) : [];
  return (
    <ComposerAsk
      testId={request.kind === "question" ? "chat-pending-question" : "chat-pending-input"}
      title={
        request.prompt?.trim() ||
        (isZh ? "终端里有个问题等你回答" : "It asks something in the terminal")
      }
      footer={options.length === 0 || error ? openTerminal : null}
    >
      {options.length > 0 ? (
        <ComposerAskOptions>
          {options.map((option) => (
            <ComposerAskOption
              key={option.id}
              testId={`chat-ask-option-${option.id}`}
              label={option.label}
              disabled={busy}
              onChoose={() => onAnswer({ option_id: option.id })}
            />
          ))}
        </ComposerAskOptions>
      ) : null}
      {failed}
    </ComposerAsk>
  );
}
