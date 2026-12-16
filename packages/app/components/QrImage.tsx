import { useEffect, useState } from "react";

/** Give QR images an explicit square viewport, including in desktop WebViews. */
export function QrImage({ svg, size, label }: { svg: string; size: number; label: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [svg]);
  if (failed) {
    return (
      <span role="alert" className="text-xs text-destructive-foreground">
        Could not display the QR code. Copy the link instead.
      </span>
    );
  }
  return (
    <img
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
      alt={label}
      aria-label={label}
      width={size}
      height={size}
      draggable={false}
      onError={() => setFailed(true)}
      className="block max-w-full shrink-0 object-contain"
      style={{ width: size, height: size }}
    />
  );
}
