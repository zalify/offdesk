import { FileText, Hash, Lightbulb, Loader2, Plus, Table2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { CREATABLE_OPEN_ARTIFACT_TYPES, type OpenArtifactType } from "@/lib/openArtifactsApi";
import type { OutputItem, OutputsFilter } from "@/lib/outputsList";
import {
  Button,
  ListEmpty,
  ListHeaderAction,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/odk-ui";
import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";

export const OUTPUT_FILTERS: readonly { id: OutputsFilter; zh: string; en: string }[] = [
  { id: "all", zh: "全部", en: "All" },
  { id: "doc", zh: "文档", en: "Docs" },
  { id: "table", zh: "表格", en: "Tables" },
  { id: "canvas", zh: "画布", en: "Canvases" },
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
    case "canvas":
      return <Hash />;
    default:
      return <OpenArtifactTypeIcon type={icon} />;
  }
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
