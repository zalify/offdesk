import { GitBranch } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  formatDerivedThreadStatus,
  type DerivedThreadStatus,
  type ThreadOrigin,
} from "@/lib/threadForks";
import { Badge } from "@/components/odk-ui";
import {
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";

/** A derived conversation's icon: the branch mark for side chats and subtasks, else its agent. */
export function ThreadOriginIcon({
  record,
  origin,
  size = 14,
}: {
  record: LocalAgentTaskRecord;
  origin: ThreadOrigin | null | undefined;
  size?: number;
}) {
  if (origin && origin.kind !== "switch") {
    return <GitBranch size={size} strokeWidth={1.8} className="shrink-0 text-foreground-muted" />;
  }
  return <ConversationAgentLogo agent={resolveConversationAgent(record)} size={size} />;
}

const STATUS_BADGE: Record<DerivedThreadStatus, "outline" | "warning" | "success"> = {
  running: "outline",
  "needs-you": "warning",
  done: "success",
};

export function DerivedStatusBadge({ status, isZh }: { status: DerivedThreadStatus; isZh: boolean }) {
  return (
    <Badge variant={STATUS_BADGE[status]} size="sm" className="shrink-0" data-status={status}>
      {formatDerivedThreadStatus(status, isZh)}
    </Badge>
  );
}
