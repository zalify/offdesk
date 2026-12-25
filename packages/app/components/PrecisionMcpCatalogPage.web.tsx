import { useMemo, useState } from "react";
import { ArrowLeft, Check, KeyRound, PenLine, Plus } from "lucide-react";
import {
  ActionChip,
  Badge,
  Button,
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
  Spinner,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import {
  MCP_CATALOG,
  MCP_CATALOG_BUILTIN,
  MCP_CATALOG_CATEGORIES,
  mcpCatalogAddedTo,
  mcpCatalogCategoryLabel,
  mcpCatalogCounts,
  mcpCatalogIcon,
  mcpCatalogNeedsKey,
  mcpCatalogSpec,
  searchMcpCatalog,
  type McpCatalogCategory,
  type McpCatalogEntry,
} from "@/lib/mcpMarketplace";
import {
  mcpUrlHost,
  type McpAgent,
  type McpAgentServers,
  type McpServerSpec,
} from "@/lib/mcpServersApi";

export type McpAgentChoice = McpAgent | "both";

const AGENT_LABEL: Record<McpAgent, string> = {
  claude: "Claude Code",
  codex: "Codex",
};

const COUNTS = mcpCatalogCounts();

/** The card being added, or the error adding it gave. */
type CardState = { key: string; adding: boolean; error?: string };

/**
 * MCP 服务 › 添加: the MCP catalog as a page of its own. Zalify's servers first, then
 * every category in a grid of cards with the service's logo; search by name, use, tag
 * or category. One tap adds a server to the picked agents; one that needs a key opens
 * the form with its address filled in, and an OAuth server added to Claude Code offers
 * its sign-in on the card.
 */
export function PrecisionMcpCatalogPage({
  isZh,
  installed,
  configured,
  choice,
  onChoice,
  onBack,
  onAdd,
  onCustom,
  onSignIn,
}: {
  isZh: boolean;
  installed: readonly McpAgent[];
  /** The machine's servers now, to mark what's added. */
  configured: readonly McpAgentServers[];
  choice: McpAgentChoice;
  onChoice: (choice: McpAgentChoice) => void;
  /** Left out where the way back is in the bar above. */
  onBack?: () => void;
  onAdd: (
    agents: McpAgent[],
    name: string,
    spec: McpServerSpec,
  ) => Promise<void>;
  /** Opens the manual form, filled in from the entry when there is one. */
  onCustom: (entry?: McpCatalogEntry) => void;
  onSignIn: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<McpCatalogCategory | null>(null);
  const [card, setCard] = useState<CardState | null>(null);
  const results = useMemo(
    () => searchMcpCatalog(query, category),
    [query, category],
  );
  const browsing = !query.trim() && category === null;
  const agents: McpAgent[] = choice === "both" ? ["claude", "codex"] : [choice];

  const add = async (entry: McpCatalogEntry, missing: McpAgent[]) => {
    if (mcpCatalogNeedsKey(entry)) {
      onCustom(entry);
      return;
    }
    setCard({ key: entry.key, adding: true });
    try {
      await onAdd(missing, entry.key, mcpCatalogSpec(entry));
      setCard(null);
    } catch (err) {
      setCard({
        key: entry.key,
        adding: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const grid = (entries: readonly McpCatalogEntry[]) => (
    <div className="grid grid-cols-2 gap-2.5 @3xl:grid-cols-3 @5xl:grid-cols-4">
      {entries.map((entry) => (
        <CatalogCard
          key={entry.key}
          isZh={isZh}
          entry={entry}
          agents={agents}
          configured={configured}
          state={card?.key === entry.key ? card : null}
          busy={Boolean(card?.adding)}
          onAdd={(missing) => void add(entry, missing)}
          onSignIn={() => onSignIn(entry.key)}
        />
      ))}
    </div>
  );

  const section = (
    id: string,
    title: string,
    entries: readonly McpCatalogEntry[],
    note?: string,
  ) =>
    entries.length === 0 ? null : (
      <section
        className="flex flex-col gap-2.5"
        data-testid={`precision-mcp-catalog-section-${id}`}
      >
        <h3 className="m-0 flex items-baseline gap-2 text-sm font-semibold text-foreground">
          {title}
          <span className="text-xs font-normal text-muted-foreground">
            {note ?? entries.length}
          </span>
        </h3>
        {grid(entries)}
      </section>
    );

  return (
    <div
      className="@container flex flex-col gap-4"
      data-testid="precision-mcp-catalog"
    >
      <div className="flex flex-col gap-3">
        {onBack ? (
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={onBack}
              data-testid="precision-mcp-catalog-back"
            >
              <ArrowLeft />
              {isZh ? "MCP 服务" : "MCP servers"}
            </Button>
          </div>
        ) : null}
        <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-end @2xl:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            {/* Otherwise the bar above says it */}
            {onBack ? (
              <h2 className="m-0 text-lg font-semibold text-foreground">
                {isZh ? "MCP 目录" : "MCP catalog"}
              </h2>
            ) : null}
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">
              {isZh
                ? `${MCP_CATALOG.servers.length} 个服务方官方托管的服务，点「添加」就能在新对话里用。`
                : `${MCP_CATALOG.servers.length} servers hosted by their makers. Add one and new sessions can use it.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {installed.length > 1 ? (
              <SegmentedControl
                aria-label={isZh ? "加给" : "Add to"}
                data-testid="precision-mcp-catalog-agents"
              >
                {(["both", "claude", "codex"] as const).map((c) => (
                  <SegmentedControlItem
                    key={c}
                    aria-pressed={choice === c}
                    onClick={() => onChoice(c)}
                    data-testid={`precision-mcp-catalog-agent-${c}`}
                  >
                    {c === "both"
                      ? isZh
                        ? "两个都加"
                        : "Both"
                      : AGENT_LABEL[c]}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() => onCustom()}
              data-testid="precision-mcp-catalog-custom"
            >
              <PenLine />
              {isZh ? "手动添加" : "Add by hand"}
            </Button>
          </div>
        </div>
      </div>

      <SearchInput
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          isZh
            ? "搜索名称、用途或标签，如 GitHub、数据库、支付"
            : "Search by name, use or tag: GitHub, database, payments"
        }
        aria-label={isZh ? "搜索 MCP 服务" : "Search MCP servers"}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        data-testid="precision-mcp-catalog-search"
      />
      <div className="-mx-1 -mt-1 flex gap-1.5 overflow-x-auto overflow-y-hidden px-1 py-0.5 @3xl:flex-wrap">
        {[null, ...MCP_CATALOG_CATEGORIES].map((c) => (
          <ActionChip
            key={c ?? "all"}
            active={category === c}
            onClick={() => setCategory(c)}
            className="h-7 shrink-0 px-2.5"
            data-testid={`precision-mcp-catalog-category-${c ?? "all"}`}
          >
            {c ? mcpCatalogCategoryLabel(c, isZh) : isZh ? "全部" : "All"}
            <span className="text-muted-foreground">
              {c ? COUNTS[c] : MCP_CATALOG.servers.length}
            </span>
          </ActionChip>
        ))}
      </div>

      {browsing ? (
        <div className="flex flex-col gap-6">
          {section(
            "zalify",
            isZh ? "Zalify 出品" : "By Zalify",
            MCP_CATALOG_BUILTIN,
          )}
          {MCP_CATALOG_CATEGORIES.map((c) => (
            <div key={c}>
              {section(
                c,
                mcpCatalogCategoryLabel(c, isZh),
                results.filter((e) => e.category === c && !e.builtin),
              )}
            </div>
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
          {isZh
            ? "目录里没有，可以手动填地址或命令添加"
            : "Not in the catalog. You can add it by hand."}
          <Button size="sm" variant="outline" onClick={() => onCustom()}>
            <PenLine />
            {isZh ? "手动添加" : "Add by hand"}
          </Button>
        </div>
      ) : (
        section(
          category ?? "results",
          query.trim()
            ? isZh
              ? "搜索结果"
              : "Results"
            : mcpCatalogCategoryLabel(category ?? "dev", isZh),
          results,
        )
      )}

      <p className="m-0 text-[11.5px] leading-relaxed text-muted-foreground">
        {isZh
          ? `Zalify 出品的服务由 Zalify 提供；其余数据来自官方 MCP Registry（${MCP_CATALOG.syncedAt} 同步）。`
          : `Zalify's servers come from Zalify; the rest of this data comes from the Official MCP Registry (synced ${MCP_CATALOG.syncedAt}).`}
      </p>
    </div>
  );
}

function CatalogIcon({ entry }: { entry: McpCatalogEntry }) {
  const src = mcpCatalogIcon(entry.key);
  return (
    <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/70 bg-white p-1.5">
      {src ? (
        <img
          src={src}
          alt=""
          className="size-full object-contain"
          loading="lazy"
          draggable={false}
        />
      ) : (
        <span className="text-sm font-semibold text-neutral-700">
          {entry.title.slice(0, 1)}
        </span>
      )}
    </span>
  );
}

function CatalogCard({
  isZh,
  entry,
  agents,
  configured,
  state,
  busy,
  onAdd,
  onSignIn,
}: {
  isZh: boolean;
  entry: McpCatalogEntry;
  agents: McpAgent[];
  configured: readonly McpAgentServers[];
  state: CardState | null;
  /** Some card is being added: one at a time. */
  busy: boolean;
  onAdd: (missing: McpAgent[]) => void;
  onSignIn: () => void;
}) {
  const addedTo = mcpCatalogAddedTo(entry, configured);
  // Codex takes HTTP only
  const usable = agents.filter(
    (a) => entry.transport === "http" || a !== "codex",
  );
  const missing = usable.filter((a) => !addedTo.includes(a));
  const canSignIn =
    entry.auth === "oauth" &&
    addedTo.includes("claude") &&
    agents.includes("claude");

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3",
        entry.builtin ? "border-brand/40" : "border-border",
      )}
      data-testid={`precision-mcp-catalog-${entry.key}`}
    >
      <div className="flex items-start justify-between gap-2">
        <CatalogIcon entry={entry} />
        {mcpCatalogNeedsKey(entry) ? (
          <Badge size="sm" variant="outline" className="shrink-0">
            {isZh ? "需要密钥" : "API key"}
          </Badge>
        ) : entry.auth === "none" ? (
          <Badge size="sm" variant="outline" className="shrink-0">
            {isZh ? "免登录" : "No sign-in"}
          </Badge>
        ) : null}
      </div>
      <div className="-mb-1 flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium text-foreground">
          {entry.title}
        </span>
        <span className="truncate font-mono text-[11px] text-muted-foreground/80">
          {mcpUrlHost(entry.url)}
        </span>
      </div>
      <p className="m-0 line-clamp-2 min-h-[2lh] text-xs leading-relaxed text-muted-foreground">
        {isZh && entry.descriptionZh ? entry.descriptionZh : entry.description}
      </p>
      {addedTo.length > 0 && missing.length > 0 ? (
        <span className="text-xs text-success-foreground">
          {isZh ? "已加给 " : "Added to "}
          {addedTo.map((a) => AGENT_LABEL[a]).join(isZh ? "、" : ", ")}
        </span>
      ) : null}
      {state?.error ? (
        <span
          className="text-xs whitespace-pre-line text-destructive"
          role="alert"
        >
          {state.error}
        </span>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center gap-2">
        {missing.length === 0 ? (
          <Badge
            size="sm"
            variant="success"
            data-testid={`precision-mcp-catalog-added-${entry.key}`}
          >
            <Check className="size-3" />
            {isZh ? "已添加" : "Added"}
          </Badge>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => onAdd(missing)}
            data-testid={`precision-mcp-catalog-add-${entry.key}`}
          >
            {state?.adding ? <Spinner className="size-3" /> : <Plus />}
            {addedTo.length > 0 && missing.length === 1
              ? isZh
                ? `加给 ${AGENT_LABEL[missing[0]!]}`
                : `Add to ${AGENT_LABEL[missing[0]!]}`
              : isZh
                ? "添加"
                : "Add"}
          </Button>
        )}
        {canSignIn ? (
          <Button
            size="xs"
            variant="outline"
            onClick={onSignIn}
            data-testid={`precision-mcp-catalog-login-${entry.key}`}
          >
            <KeyRound />
            {isZh ? "登录授权" : "Sign in"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
