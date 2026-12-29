import { useCallback, useEffect, useRef, useState } from "react";
import {
  BloubBot,
  type ActionId,
  type AvatarHandle,
  type ExpressionId,
  type MaterialValue,
  type RenderStatus,
  type StateId,
} from "@meowsora/bloub-react";

import { bloubColorSwatch, type BloubAvatarDef } from "@/lib/agentAvatarSets";
import { cn } from "@/lib/cn";
import { useTheme } from "@/lib/theme";

/**
 * `static` holds a single poster frame (list rows, pickers); `idle` blinks gently;
 * `working` scans lines as it works; `asking` leans in attentively; `done` smiles & nods;
 * `sleeping` is a still picture with drowsy eyes.
 */
export type AgentBloubState = "static" | "idle" | "working" | "asking" | "done" | "sleeping";

const CLICK_GESTURES: readonly ActionId[] = ["wink", "hop", "laugh", "tilt"];

function resolveBloubBehavior(
  state: AgentBloubState,
  baseExpression: ExpressionId,
): {
  bloubState: StateId;
  expression: ExpressionId;
  paused: boolean;
} {
  switch (state) {
    case "static":
      return { bloubState: "idle", expression: baseExpression, paused: true };
    case "working":
      return { bloubState: "work", expression: baseExpression, paused: false };
    case "asking":
      return { bloubState: "listen", expression: "curious", paused: false };
    case "done":
      return { bloubState: "idle", expression: "smile", paused: false };
    case "sleeping":
      // Most Agents sleep most of the time: a still picture, not one more animation in every list
      return { bloubState: "sleep", expression: "drowsy", paused: true };
    case "idle":
    default:
      return { bloubState: "idle", expression: baseExpression, paused: false };
  }
}

/**
 * Crisp SVG fallback used during SSR and on environments without WebGL 2 so avatars never render
 * as empty squares.
 */
function BloubFallbackGlyph({
  def,
  theme,
}: {
  def: BloubAvatarDef;
  theme: "light" | "dark";
}) {
  const fill = bloubColorSwatch(def.color, theme);
  const eyeFill = def.color === "ink" && theme === "dark" ? "#111113" : "#FFFFFF";
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      className="block size-full select-none"
    >
      <circle cx="32" cy="33" r="22" fill={fill} />
      <ellipse cx="25" cy="31" rx="2.7" ry="4.8" fill={eyeFill} />
      <ellipse cx="39" cy="31" rx="2.7" ry="4.8" fill={eyeFill} />
    </svg>
  );
}

/**
 * An Agent's character: an animated WebGL 2 avatar (`@meowsora/bloub-react`) sharing one
 * offscreen GPU context across the document. Fills its parent's width; the parent sets the size
 * and corner radius (`overflow-hidden`).
 */
export function AgentBloub({
  def,
  state = "static",
  interactive = false,
  className,
}: {
  def: BloubAvatarDef;
  state?: AgentBloubState;
  /** Enables gaze tracking, plush fur brushing, and click-to-play cute gestures. */
  interactive?: boolean;
  className?: string;
}) {
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === "dark" ? "dark" : "light";
  const handleRef = useRef<AvatarHandle | null>(null);
  const prevStateRef = useRef<AgentBloubState>(state);
  const gestureIndexRef = useRef(0);
  const [fallback, setFallback] = useState(() => typeof window === "undefined");

  const { bloubState, expression, paused } = resolveBloubBehavior(state, def.expression);

  const material: MaterialValue =
    def.material === "plush" && interactive && !paused
      ? { type: "plush", brush: true }
      : def.material;

  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;
    if (prev === state || fallback || paused) return;
    if (state === "asking") {
      handleRef.current?.play("hop");
    } else if (state === "done") {
      handleRef.current?.play("nod");
    }
  }, [state, fallback, paused]);

  const handleRenderStatus = useCallback((status: RenderStatus) => {
    if (status === "unavailable" || status === "error") {
      setFallback(true);
    } else if (status === "ready") {
      setFallback(false);
    }
  }, []);

  const handleClick = useCallback(() => {
    if (!interactive || paused || fallback) return;
    const action = CLICK_GESTURES[gestureIndexRef.current % CLICK_GESTURES.length]!;
    gestureIndexRef.current += 1;
    handleRef.current?.play(action);
  }, [interactive, paused, fallback]);

  return (
    <span
      aria-hidden="true"
      data-avatar={`bloub:${def.shape}`}
      data-bloub-shape={def.shape}
      data-bloub-material={def.material}
      data-bloub-color={def.color}
      data-bloub-expression={expression}
      data-state={state}
      onClick={interactive ? handleClick : undefined}
      className={cn(
        "odk-bloub relative block aspect-square size-full overflow-hidden bg-muted/45 select-none",
        interactive && !paused && "cursor-pointer",
        className,
      )}
    >
      {fallback ? (
        <BloubFallbackGlyph def={def} theme={theme} />
      ) : (
        <BloubBot
          ref={handleRef}
          shape={def.shape}
          material={material}
          color={def.color}
          expression={expression}
          state={bloubState}
          theme={theme}
          size={96}
          follow={interactive && !paused}
          paused={paused}
          onRenderStatus={handleRenderStatus}
        />
      )}
    </span>
  );
}
