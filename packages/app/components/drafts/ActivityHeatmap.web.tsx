import { useI18n } from "@/lib/i18n";
import { useMemo } from "react";

import { UnstyledAction } from "@/components/odk-ui";
import { MONO } from "../draftdb/ui.web";
import { buildHeatmapGrid, type HeatmapCell } from "@/lib/draftTags";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface ActivityHeatmapProps {
  /** Drafts used to build local-timezone daily counts (typically all non-archived or all drafts). */
  drafts: { created_at: number }[];
  memoCount: number;
  tagCount: number;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  weeks?: number;
}

function cellBg(cell: HeatmapCell): string {
  if (cell.isFuture) return "transparent";
  switch (cell.level) {
    case 0:
      return "rgb(var(--color-fg-2) / 0.11)";
    case 1:
      return "rgb(var(--color-brand-rgb) / 0.24)";
    case 2:
      return "rgb(var(--color-brand-rgb) / 0.48)";
    case 3:
      return "rgb(var(--color-brand-rgb) / 0.74)";
    case 4:
      return colors.accent;
  }
}

export function ActivityHeatmap({
  drafts,
  memoCount,
  tagCount,
  selectedDate,
  onSelectDate,
  weeks = 12,
}: ActivityHeatmapProps) {
  const isZh = useI18n().locale === "zh-CN";
  const grid = useMemo(() => buildHeatmapGrid(drafts, weeks), [drafts, weeks]);

  const statItem = (value: number, label: string, testId: string) => (
    <div
      data-testid={testId}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        minWidth: 0,
      }}
    >
      <span
        style={{
          fontFamily: MONO,
          fontSize: rem(16),
          fontWeight: 700,
          lineHeight: 1.15,
          color: colors.fg0,
        }}
      >
        {value}
      </span>
      <span
        style={{
          fontFamily: MONO,
          fontSize: rem(10),
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          color: colors.fg2,
        }}
      >
        {label}
      </span>
    </div>
  );

  return (
    <div
      data-testid="drafts-sidebar-stats"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: "8px 8px 10px",
        borderBottom: `1px solid ${colors.lineSoft}`,
        marginBottom: 4,
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
        {statItem(memoCount, isZh ? "闪念" : "memos", "drafts-stat-memos")}
        {statItem(tagCount, isZh ? "标签" : "tags", "drafts-stat-tags")}
        {statItem(grid.activeDays, isZh ? "天" : "days", "drafts-stat-days")}
      </div>

      <div
        data-testid="drafts-heatmap"
        role="grid"
        aria-label={isZh ? "每天记了多少闪念" : "Memos per day"}
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`,
          gap: 3,
        }}
      >
        {grid.columns.map((col, colIdx) => (
          <div key={colIdx} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            {col.map((cell) => {
              const selected = selectedDate === cell.date;
              const title = isZh
                ? `${cell.date} · ${cell.count} 条`
                : `${cell.date} · ${cell.count} ${cell.count === 1 ? "memo" : "memos"}`;
              return (
                <UnstyledAction
                  key={cell.date}
                  disabled={cell.isFuture}
                  data-testid={`drafts-heatmap-day-${cell.date}`}
                  data-count={cell.count}
                  aria-label={title}
                  aria-pressed={selected}
                  title={cell.isFuture ? "" : title}
                  onClick={() => {
                    if (cell.isFuture) return;
                    onSelectDate(selected ? null : cell.date);
                  }}
                  style={{
                    width: "100%",
                    aspectRatio: "1 / 1",
                    padding: 0,
                    borderRadius: 2,
                    border: selected
                      ? `1.5px solid ${colors.fg0}`
                      : cell.isToday
                        ? `1px solid ${colors.accent}`
                        : cell.isFuture
                          ? "1px solid transparent"
                          : cell.level === 0
                            ? `1px solid ${colors.lineSoft}`
                            : "1px solid transparent",
                    background: cellBg(cell),
                    cursor: cell.isFuture ? "default" : "pointer",
                    opacity: cell.isFuture ? 0 : 1,
                    boxSizing: "border-box",
                  }}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
