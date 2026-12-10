"use client";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover border border-transparent shadow-card",
  secondary: "bg-surface text-fg border border-border hover:bg-surface-3 shadow-card",
  ghost: "bg-transparent text-fg border border-transparent hover:bg-surface-3",
  danger: "bg-danger text-white border border-transparent hover:opacity-90 shadow-card",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-2.5 text-[13px] gap-1.5",
  md: "h-9 px-3.5 text-sm gap-2",
  lg: "h-11 px-5 text-[15px] gap-2",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon, className = "", children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex select-none items-center justify-center rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  shortcut?: string;
  active?: boolean;
  tooltipSide?: "top" | "bottom" | "right";
}

/** Square icon button with an accessible label and a hover/focus tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, shortcut, active, className = "", children, tooltipSide = "bottom", type = "button", ...rest },
  ref,
) {
  const tip =
    tooltipSide === "bottom"
      ? "top-full mt-1.5 left-1/2 -translate-x-1/2"
      : tooltipSide === "top"
        ? "bottom-full mb-1.5 left-1/2 -translate-x-1/2"
        : "left-full ml-2 top-1/2 -translate-y-1/2";
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      className={`group relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-fg transition-colors hover:bg-surface-3 disabled:cursor-not-allowed disabled:opacity-40 ${
        active ? "bg-accent-soft text-accent hover:bg-accent-soft" : ""
      } ${className}`}
      {...rest}
    >
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-50 hidden whitespace-nowrap rounded bg-fg px-2 py-1 text-[11px] font-medium text-bg shadow-pop group-hover:block group-focus-visible:block ${tip}`}
      >
        {label}
        {shortcut ? <span className="ml-1.5 opacity-70">{shortcut}</span> : null}
      </span>
    </button>
  );
});
