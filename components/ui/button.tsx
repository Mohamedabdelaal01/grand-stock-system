import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import * as React from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium transition-colors select-none disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&_svg]:size-5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-brand text-ink hover:bg-brand-hover active:bg-brand-pressed active:text-cream",
        secondary: "bg-surface text-ink border border-ink hover:bg-band",
        ghost: "text-ink hover:bg-band",
        danger: "bg-surface text-danger border border-danger hover:bg-danger-tint",
        dangerSolid: "bg-danger text-surface hover:opacity-90",
        link: "text-ink underline underline-offset-4 rounded-none px-0 h-auto",
      },
      size: {
        md: "h-12 px-6 text-base",
        sm: "h-10 px-4 text-[15px]",
        lg: "h-14 px-8 text-lg",
        icon: "size-12",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
