"use client";

import * as React from "react";
import {
  Button as CossButton,
  buttonVariants,
  type ButtonProps as CossButtonProps,
} from "@/components/ui/button";
import {
  Input as CossInput,
  type InputProps as CossInputProps,
} from "@/components/ui/input";
import {
  Textarea as CossTextarea,
  type TextareaProps as CossTextareaProps,
} from "@/components/ui/textarea";
import { Switch as CossSwitch } from "@/components/ui/switch";
import { Checkbox as CossCheckbox } from "@/components/ui/checkbox";
import {
  SegmentedControl as CossSegmentedControl,
  SegmentedControlItem as CossSegmentedControlItem,
} from "@/components/ui/segmented-control";
import { cn } from "@/lib/cn";

export type OdkButtonVariant =
  | NonNullable<CossButtonProps["variant"]>
  | "primary";

export interface ButtonProps extends Omit<CossButtonProps, "variant"> {
  variant?: OdkButtonVariant;
  fullWidth?: boolean;
}

/**
 * ODK Button — strictly backed by official Coss UI Button (`@/components/ui/button`).
 * Accepts `variant="primary"` as an ergonomic alias for Coss UI's `default` primary button.
 */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "outline", fullWidth, className, ...props }, ref) => {
    const resolvedVariant: CossButtonProps["variant"] =
      variant === "primary" ? "default" : variant;
    return (
      <CossButton
        ref={ref}
        variant={resolvedVariant}
        className={cn(fullWidth && "w-full", className)}
        {...props}
      />
    );
  },
);
Button.displayName = "OdkButton";

export interface IconButtonProps
  extends Omit<ButtonProps, "size"> {
  "aria-label": string;
  size?: "icon-xs" | "icon-sm" | "icon" | "icon-lg";
  active?: boolean;
}

/**
 * ODK IconButton — typed icon-only action button backed by official Coss UI Button.
 */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      variant = "ghost",
      size = "icon-sm",
      active = false,
      className,
      ...props
    },
    ref,
  ) => (
    <Button
      ref={ref}
      variant={variant}
      size={size}
      data-active={active ? "" : undefined}
      className={cn(
        active && "bg-accent text-foreground",
        className,
      )}
      {...props}
    />
  ),
);
IconButton.displayName = "OdkIconButton";

export type InputProps = CossInputProps;

/**
 * ODK Input — strictly backed by official Coss UI Input (`@/components/ui/input`).
 */
export function Input(props: InputProps): React.ReactElement {
  return <CossInput {...props} />;
}

export type TextareaProps = CossTextareaProps;

/**
 * ODK Textarea — strictly backed by official Coss UI Textarea (`@/components/ui/textarea`).
 */
export function Textarea(props: TextareaProps): React.ReactElement {
  return <CossTextarea {...props} />;
}

export type SwitchProps = React.ComponentProps<typeof CossSwitch>;

/**
 * ODK Switch — strictly backed by official Coss UI Switch (`@/components/ui/switch`).
 */
export function Switch(props: SwitchProps): React.ReactElement {
  return <CossSwitch {...props} />;
}

export type CheckboxProps = React.ComponentProps<typeof CossCheckbox>;

export function Checkbox(props: CheckboxProps): React.ReactElement {
  return <CossCheckbox {...props} />;
}

export const SegmentedControl = CossSegmentedControl;
export const SegmentedControlItem = CossSegmentedControlItem;

export interface FileInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  inputRef?: React.Ref<HTMLInputElement>;
}

/**
 * Hidden file-upload input primitive so screens never emit raw `<input type="file">` tags.
 */
export function FileInput({
  inputRef,
  className,
  ...props
}: FileInputProps): React.ReactElement {
  return (
    <input
      ref={inputRef}
      type="file"
      className={cn("hidden", className)}
      {...props}
    />
  );
}

export { buttonVariants };
