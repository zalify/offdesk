import { GLASS_DESK_SRC, type GlassAvatarDef } from "@/lib/agentAvatarSets";
import { cn } from "@/lib/cn";

/**
 * `static` holds still (a row, a picker); `idle` blinks; `working` looks down and reads;
 * `asking` jumps up from behind the desk; `done` smiles.
 */
export type AgentGlassState = "static" | "idle" | "working" | "asking" | "done";

const EYE_WIDTH = 7.6;
const EYE_HEIGHT = 15;

/**
 * An Agent of the `glass` set: a piece of glass sitting behind the bar of the Offdesk mark. The
 * glass is a photograph; its eyes and the bar are drawn over it, so they can move. A square that
 * fills its parent's width; the parent sets the size and the corners (`overflow-hidden`).
 */
export function AgentGlass({
  def,
  state = "static",
  className,
}: {
  def: GlassAvatarDef;
  state?: AgentGlassState;
  className?: string;
}) {
  const [x, y, gap] = def.eyes;
  // Narrow glass has its eyes close together: the smile stays inside them
  const half = Math.min(EYE_WIDTH, gap * 0.68);
  return (
    <span
      aria-hidden="true"
      data-avatar={`glass:${def.id}`}
      data-avatar-bg={def.bg}
      data-state={state}
      className={cn("odk-glass relative block aspect-square w-full overflow-hidden select-none", className)}
      style={{ backgroundColor: def.bg }}
    >
      <span className="odk-glass-head">
        <img src={def.src} alt="" draggable={false} className="block size-full object-cover" />
        <svg viewBox="0 0 100 100" className="absolute inset-0 size-full overflow-visible">
          <g className="odk-glass-look">
            {[-1, 1].map((side) => {
              const cx = x + side * gap;
              return (
                <g key={side}>
                  <rect
                    className="odk-glass-eye"
                    x={cx - EYE_WIDTH / 2}
                    y={y - EYE_HEIGHT / 2}
                    width={EYE_WIDTH}
                    height={EYE_HEIGHT}
                    rx={EYE_WIDTH / 2}
                    fill={def.ink}
                  />
                  <path
                    className="odk-glass-smile"
                    d={`M${cx - half * 0.9} ${y + EYE_HEIGHT * 0.16}q${half * 0.9} ${-EYE_HEIGHT * 0.6} ${half * 1.8} 0`}
                    stroke={def.ink}
                    strokeWidth={half * 0.6}
                  />
                </g>
              );
            })}
          </g>
        </svg>
      </span>
      <i className="odk-glass-desk" style={{ backgroundImage: `url(${GLASS_DESK_SRC})` }} />
    </span>
  );
}
