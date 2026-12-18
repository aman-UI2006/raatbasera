import React from "react";

export default function Button({
  children,
  variant = "secondary",
  size = "md",
  type = "button",
  disabled = false,
  onClick,
  className = "",
  ...rest
}) {
  const variantClass =
    variant === "primary"
      ? "rb-btn-primary"
      : variant === "danger"
      ? "rb-btn-danger"
      : variant === "ghost"
      ? "rb-btn-ghost"
      : "";
  const sizeClass = size === "sm" ? "rb-btn-sm" : "";

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`rb-btn ${variantClass} ${sizeClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
