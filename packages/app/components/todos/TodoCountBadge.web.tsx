import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";

/**
 * Numeric pill on a Todos icon button (the parent must be positioned). `count` is
 * today's open todos, which already includes the overdue ones.
 */
export function TodoCountBadge({ count, overdue, testId }: { count: number; overdue: boolean; testId: string }) {
  if (count <= 0) return null;
  return (
    <span
      data-testid={testId}
      data-overdue={overdue ? "true" : "false"}
      aria-hidden="true"
      style={{
        position: "absolute",
        top: 2,
        right: 0,
        minWidth: 16,
        height: 16,
        padding: "0 4px",
        boxSizing: "border-box",
        borderRadius: 999,
        background: overdue ? colors.err : colors.accent,
        color: overdue ? colors.onErr : colors.onAccent,
        fontSize: rem(10),
        fontWeight: 700,
        lineHeight: "16px",
        textAlign: "center",
        pointerEvents: "none",
      }}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
