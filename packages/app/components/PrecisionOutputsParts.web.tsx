import type { ReactNode } from "react";
import { FileText, Hash, Lightbulb, Loader2, MessageSquare, Plus, Presentation, Table2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { CREATABLE_OPEN_ARTIFACT_TYPES, type OpenArtifactType } from "@/lib/openArtifactsApi";
import { outputKindColour, type OutputItem, type OutputsFilter } from "@/lib/outputsList";
import {
  Button,
  DetailBarAction,
  ListAvatar,
  ListEmpty,
  ListHeaderAction,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/odk-ui";
import { AgentPortrait } from "./AgentPortrait.web";
import { ConversationAgentLogo, type ConversationAgentBrand } from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";

export const OUTPUT_FILTERS: readonly { id: OutputsFilter; zh: string; en: string }[] = [
  { id: "all", zh: "全部", en: "All" },
  { id: "doc", zh: "文档", en: "Docs" },
  { id: "table", zh: "表格", en: "Tables" },
  { id: "canvas", zh: "画布", en: "Canvases" },
  { id: "slides", zh: "幻灯片", en: "Slides" },
  { id: "memo", zh: "闪念", en: "Memos" },
];

export function OutputIcon({ icon }: { icon: OutputItem["icon"] }) {
  switch (icon) {
    case "doc":
      return <FileText />;
    case "memo":
      return <Lightbulb />;
    case "table":
      return <Table2 />;
    case "slides":
      return <Presentation />;
    case "canvas":
      return <Hash />;
    default:
      return <OpenArtifactTypeIcon type={icon} />;
  }
}

export interface OutputMaker {
  name: string;
  /** The Agent that made it; none for a chat without one. */
  agent?: PrecisionAgentMember | null;
  tool?: ConversationAgentBrand;
  /** The conversation it came from, while it is still there. */
  threadId?: string | null;
}

/** Who made it; what the person made has the icon of its kind. */
export function OutputPicture({
  icon,
  maker,
  size = "sm",
}: {
  icon: OutputItem["icon"];
  maker: OutputMaker | null;
  /** `xs` on a card. */
  size?: "line" | "xs" | "sm";
}) {
  return (
    <ListAvatar size={size} plain={!maker?.agent} tint={!maker?.agent && !maker?.tool ? outputKindColour(icon) : undefined}>
      {maker?.agent ? (
        <AgentPortrait agent={maker.agent} mood="static" />
      ) : maker?.tool ? (
        <ConversationAgentLogo agent={maker.tool} size={16} />
      ) : (
        <OutputIcon icon={icon} />
      )}
    </ListAvatar>
  );
}

/** Who made what is open, for its bar. */
export interface OutputMade {
  picture: ReactNode;
  /** 写作 · 刚刚 */
  meta: string;
  /** To the conversation it came from. */
  onOpenChat?: () => void;
}

/** Back to the conversation an output came from; nothing where that is gone. */
export function OutputChatAction({ made }: { made: OutputMade | null | undefined }) {
  const isZh = useI18n().locale === "zh-CN";
  if (!made?.onOpenChat) return null;
  return (
    <DetailBarAction
      label={isZh ? "去它出自的对话" : "Open the chat it came from"}
      text={isZh ? "去对话" : "Open chat"}
      data-testid="output-open-chat"
      onClick={made.onOpenChat}
    >
      <MessageSquare />
    </DetailBarAction>
  );
}

/** + over the outputs: each kind is made at once, with no questions first. */
export function NewOutputMenu({
  tablesAvailable,
  creating,
  onNewDoc,
  onNewMemo,
  onNewTable,
  onNewArtifact,
}: {
  tablesAvailable: boolean;
  creating: boolean;
  onNewDoc: () => void;
  onNewMemo: () => void;
  onNewTable: () => void;
  onNewArtifact: (type: OpenArtifactType) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <Menu>
      <MenuTrigger
        render={
          <ListHeaderAction
            label={isZh ? "新建" : "New"}
            disabled={creating}
            data-testid="outputs-new"
          />
        }
      >
        {creating ? <Loader2 className="animate-spin" /> : <Plus />}
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-[176px]">
        <MenuItem onClick={onNewDoc} data-testid="outputs-new-doc">
          <FileText />
          <span>{isZh ? "文档" : "Doc"}</span>
        </MenuItem>
        <MenuItem onClick={onNewMemo} data-testid="outputs-new-memo">
          <Lightbulb />
          <span>{isZh ? "闪念" : "Memo"}</span>
        </MenuItem>
        {tablesAvailable ? (
          <MenuItem onClick={onNewTable} data-testid="outputs-new-table">
            <Table2 />
            <span>{isZh ? "多维表格" : "Database"}</span>
          </MenuItem>
        ) : null}
        <MenuSeparator />
        {CREATABLE_OPEN_ARTIFACT_TYPES.map((type) => (
          <MenuItem
            key={type.id}
            onClick={() => onNewArtifact(type.id)}
            data-testid={`outputs-new-${type.id}`}
          >
            <OpenArtifactTypeIcon type={type.id} size={16} />
            <span>{isZh ? type.labelZh : type.labelEn}</span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** Under the filters when there is nothing to list. */
export function OutputsEmpty({
  loading,
  searching,
  filter,
  creating,
  onNewDoc,
}: {
  loading: boolean;
  searching: boolean;
  filter: OutputsFilter;
  creating: boolean;
  onNewDoc: () => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const kind = OUTPUT_FILTERS.find((f) => f.id === filter);
  return (
    <ListEmpty
      testId="outputs-empty"
      loading={loading}
      action={
        !searching && (filter === "all" || filter === "doc") ? (
          <Button type="button" variant="outline" size="sm" disabled={creating} onClick={onNewDoc}>
            <Plus />
            <span>{isZh ? "新建文档" : "New doc"}</span>
          </Button>
        ) : null
      }
    >
      {searching
        ? isZh
          ? "没有找到匹配的产出"
          : "Nothing matches"
        : filter === "all"
          ? isZh
            ? "还没有产出。智能体写的文档、画的画布和表格会出现在这里。"
            : "Nothing here yet. Docs, canvases and tables your agents make show up here."
          : isZh
            ? `还没有${kind?.zh}`
            : `No ${kind?.en.toLowerCase()} yet`}
    </ListEmpty>
  );
}
