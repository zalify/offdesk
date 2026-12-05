import { avatarBlobPath, avatarFill, avatarInitial } from "@/lib/assistantModel";
import { useTheme } from "@/lib/theme";

/**
 * A soft blob in one of five hue families (tuned for the light or dark theme in use), generated
 * from the Bot's id so it never changes, with the first character of its name in white sans 600.
 */
export function AssistantAvatar({ id, name, size = 36 }: { id: string; name: string; size?: number }) {
  const { resolvedTheme } = useTheme();
  const fill = avatarFill(id, resolvedTheme);
  return (
    <span
      className="odk-as-avatar"
      aria-hidden="true"
      data-testid="assistant-avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      <svg viewBox="0 0 100 100" width={size} height={size} focusable="false">
        <path d={avatarBlobPath(id)} fill={fill} />
      </svg>
      <span className="odk-as-avatar-initial">{avatarInitial(name)}</span>
    </span>
  );
}
