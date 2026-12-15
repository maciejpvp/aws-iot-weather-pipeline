import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[5px] text-[13px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0 [&_svg]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-active",
        outline:
          "border border-border-strong bg-surface hover:bg-surface-hover",
        ghost:
          "text-foreground-secondary hover:bg-surface-hover hover:text-foreground active:bg-primary-subtle",
        active: "bg-primary-subtle text-primary-active font-semibold",
      },
      size: { default: "h-9 px-4", sm: "h-8 px-3 text-xs", icon: "size-8" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      title={size === "icon" ? props["aria-label"] : undefined}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}
export { Button, buttonVariants };
