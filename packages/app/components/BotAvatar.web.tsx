import type { CSSProperties, MouseEvent } from "react";

import { botAvatarColor, botInitial } from "@/lib/botsModel";

/** Initial on a color derived from the name; the same Bot always looks the same. */
export function BotAvatar({
  name,
  size = 18,
  title,
  testId,
  onClick,
  style,
}: {
  name: string;
  size?: number;
  title?: string;
  testId?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  style?: CSSProperties;
}) {
  const base: CSSProperties = {
    width: size,
    height: size,
    borderRadius: "50%",
    background: botAvatarColor(name),
    color: "#fff",
    fontSize: Math.max(9, Math.round(size * 0.55)),
    fontWeight: 600,
    lineHeight: 1,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    userSelect: "none",
    padding: 0,
    border: "none",
    ...style,
  };
  if (onClick) {
    return (
      // A span, not a button: the avatar sits inside the tab's own button.
      <span
        role="button"
        tabIndex={0}
        data-testid={testId}
        title={title ?? name}
        aria-label={title ?? name}
        // The tab drags from anywhere on it; a click on the avatar is not a tab click.
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onClick(event);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            onClick(event as unknown as MouseEvent<HTMLElement>);
          }
        }}
        style={{ ...base, cursor: "pointer" }}
      >
        {botInitial(name)}
      </span>
    );
  }
  return (
    <span data-testid={testId} title={title ?? name} aria-hidden={title ? undefined : true} style={base}>
      {botInitial(name)}
    </span>
  );
}
