import * as React from "react";
import { Button, type ButtonProps } from "@/components/ui/button";

export interface LinkButtonProps {
  href: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  ariaLabel?: string;
  children?: React.ReactNode;
}

export function LinkButton({
  href,
  variant = "default",
  size = "default",
  className,
  ariaLabel,
  children,
}: LinkButtonProps): React.ReactElement {
  return (
    <Button
      className={className}
      render={<a href={href} aria-label={ariaLabel} />}
      size={size}
      variant={variant}
    >
      {children}
    </Button>
  );
}
