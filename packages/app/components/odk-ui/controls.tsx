"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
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
  InputGroup as CossInputGroup,
  InputGroupAddon as CossInputGroupAddon,
  InputGroupInput as CossInputGroupInput,
} from "@/components/ui/input-group";
import {
  Textarea as CossTextarea,
  type TextareaProps as CossTextareaProps,
} from "@/components/ui/textarea";
import { Switch as CossSwitch } from "@/components/ui/switch";
import { Checkbox as CossCheckbox } from "@/components/ui/checkbox";
import {
  Radio as CossRadio,
  RadioGroup as CossRadioGroup,
} from "@/components/ui/radio-group";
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
 *
 * Normalizes mobile typography/icon proportions so controls never overpower
 * 14px headings / 12px surrounding copy on narrow viewports (< 640px), while
 * preserving Coss UI's `pointer-coarse:after:min-h-11` invisible touch targets.
 */
const ODK_BUTTON_SCALE: Partial<Record<NonNullable<ButtonProps["size"]>, string>> = {
  xs: "text-xs [&_svg:not([class*='size-'])]:size-3.5",
  sm: "text-[13px] [&_svg:not([class*='size-'])]:size-3.5",
  default: "text-sm [&_svg:not([class*='size-'])]:size-4",
  lg: "text-sm [&_svg:not([class*='size-'])]:size-4",
  xl: "text-[15px] sm:text-[15px] [&_svg:not([class*='size-'])]:size-4.5",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "outline", size = "default", fullWidth, className, ...props }, ref) => {
    const resolvedVariant: CossButtonProps["variant"] =
      variant === "primary" ? "default" : variant;
    const scaleClass = size ? ODK_BUTTON_SCALE[size] : ODK_BUTTON_SCALE.default;
    return (
      <CossButton
        ref={ref}
        variant={resolvedVariant}
        size={size}
        className={cn(scaleClass, fullWidth && "w-full", className)}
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
 * Normalizes mobile font scale so inputs match ODK's 13–14px density instead of
 * Coss UI's 16px `text-base` below 640px.
 */
export function Input({
  size,
  className,
  ...props
}: InputProps): React.ReactElement {
  const scaleClass = size === "sm" ? "text-[13px] sm:text-[13px]" : "text-sm sm:text-sm";
  return <CossInput size={size} className={cn(scaleClass, className)} {...props} />;
}

export function InputGroup({
  className,
  ...props
}: React.ComponentProps<typeof CossInputGroup>): React.ReactElement {
  return (
    <CossInputGroup
      className={cn("text-[13px] sm:text-[13px]", className)}
      {...props}
    />
  );
}
export const InputGroupAddon = CossInputGroupAddon;
export const InputGroupInput = CossInputGroupInput;

export interface SearchInputProps extends Omit<CossInputProps, "type"> {
  groupClassName?: string;
  /** Called when the inline clear (`×`) button is clicked. Falls back to dispatching an empty `onChange`. */
  onClear?: () => void;
  /** Accessible label for the inline clear (`×`) button. */
  clearLabel?: string;
}

/**
 * ODK SearchInput — standardized search field backed by official Coss UI
 * `InputGroup` + `InputGroupAddon` + `InputGroupInput`.
 * Replaces all hand-positioned `<Search className="absolute" /> + <Input />` hacks
 * and automatically renders an inline clear (`×`) button whenever the field has text.
 */
export function SearchInput({
  size = "sm",
  groupClassName,
  onClear,
  clearLabel = "Clear search",
  className,
  ...props
}: SearchInputProps): React.ReactElement {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const hasValue = typeof props.value === "string" && props.value.length > 0;
  const canClear = hasValue && !props.disabled && Boolean(onClear || props.onChange);
  const baseTestId = (props as Record<string, unknown>)["data-testid"];
  const clearTestId =
    typeof baseTestId === "string" && baseTestId.length > 0
      ? `${baseTestId}-clear`
      : undefined;

  const handleClear = () => {
    if (onClear) {
      onClear();
    } else if (props.onChange) {
      const target = inputRef.current ?? ({ value: "" } as HTMLInputElement);
      const synthetic = {
        target: Object.assign(Object.create(target), { value: "" }),
        currentTarget: Object.assign(Object.create(target), { value: "" }),
        preventBaseUIHandler: () => {},
      } as Parameters<NonNullable<SearchInputProps["onChange"]>>[0];
      props.onChange(synthetic);
    }
    inputRef.current?.focus();
  };

  return (
    <InputGroup className={groupClassName}>
      <CossInputGroupAddon align="inline-start" className="text-muted-foreground">
        <Search className="size-3.5" strokeWidth={1.8} />
      </CossInputGroupAddon>
      <CossInputGroupInput
        ref={inputRef}
        type="search"
        size={size}
        className={cn(
          "[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden",
          className,
        )}
        {...props}
      />
      {canClear ? (
        <CossInputGroupAddon align="inline-end" className="pr-1">
          <IconButton
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={clearLabel}
            data-testid={clearTestId}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClear}
            className="size-6 rounded-full text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={2} />
          </IconButton>
        </CossInputGroupAddon>
      ) : null}
    </InputGroup>
  );
}

export type TextareaProps = CossTextareaProps;

/**
 * ODK Textarea — strictly backed by official Coss UI Textarea (`@/components/ui/textarea`).
 */
export function Textarea({
  size,
  className,
  ...props
}: TextareaProps): React.ReactElement {
  const scaleClass = size === "sm" ? "text-[13px] sm:text-[13px]" : "text-sm sm:text-sm";
  return <CossTextarea size={size} className={cn(scaleClass, className)} {...props} />;
}

/**
 * ODK CodeEditorTextarea — full-height monospace file editor backed by Coss UI Textarea.
 * Encapsulates monospace typography and sizing inside `odk-ui` so screen files never
 * override `h-*`, `leading-*`, or `text-*` directly on `Textarea`.
 */
export function CodeEditorTextarea({
  className,
  ...props
}: Omit<TextareaProps, "size">): React.ReactElement {
  return (
    <CossTextarea
      size="sm"
      spellCheck={false}
      className={cn(
        "h-full min-h-[280px] flex-1 resize-none font-mono text-xs leading-[19px] sm:text-xs",
        className,
      )}
      {...props}
    />
  );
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

export type RadioGroupProps = React.ComponentProps<typeof CossRadioGroup>;
export type RadioProps = React.ComponentProps<typeof CossRadio>;

export function RadioGroup(props: RadioGroupProps): React.ReactElement {
  return <CossRadioGroup {...props} />;
}

export function Radio(props: RadioProps): React.ReactElement {
  return <CossRadio {...props} />;
}

export const SegmentedControl = CossSegmentedControl;
export function SegmentedControlItem({
  className,
  ...props
}: React.ComponentProps<typeof CossSegmentedControlItem>): React.ReactElement {
  const isPressed =
    props["aria-pressed"] === true || props["aria-pressed"] === "true";
  return (
    <CossSegmentedControlItem
      data-pressed={isPressed ? "" : undefined}
      className={cn(
        "text-[13px] sm:text-[13px] [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    />
  );
}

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

export interface HiddenImeTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  textareaRef?: React.Ref<HTMLTextAreaElement>;
}

/**
 * Hidden 1x1 IME/keyboard capture primitive for remote canvas surfaces
 * (such as the live Agent Browser stream) so screens never emit raw `<textarea>` tags.
 */
export function HiddenImeTextarea({
  textareaRef,
  className,
  style,
  ...props
}: HiddenImeTextareaProps): React.ReactElement {
  return (
    <textarea
      ref={textareaRef}
      className={cn(
        "pointer-events-none absolute left-0 top-0 h-px w-px resize-none overflow-hidden border-0 p-0 opacity-0",
        className,
      )}
      style={style}
      {...props}
    />
  );
}

export { buttonVariants };
