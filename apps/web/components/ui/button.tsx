import Link from "next/link";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const button = cva("btn", {
  variants: {
    variant: {
      primary: "primary",
      leaf: "leaf",
      secondary: "secondary",
      quiet: "quiet",
    },
    size: { md: "", big: "big", icon: "icon" },
    block: { true: "block", false: "" },
  },
  defaultVariants: { variant: "primary", size: "md", block: false },
});

type Variants = VariantProps<typeof button>;

export function Button({
  variant,
  size,
  block,
  className,
  ...props
}: React.ComponentProps<"button"> & Variants) {
  return (
    <button
      type="button"
      {...props}
      className={cn(button({ variant, size, block }), className)}
    />
  );
}

export function ButtonLink({
  variant,
  size,
  block,
  className,
  ...props
}: React.ComponentProps<typeof Link> & Variants) {
  return (
    <Link {...props} className={cn(button({ variant, size, block }), className)} />
  );
}
