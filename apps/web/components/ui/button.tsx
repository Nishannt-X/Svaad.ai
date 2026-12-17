import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";
const button = cva("btn", {
  variants: {
    variant: { primary: "primary", secondary: "secondary", quiet: "quiet" },
  },
  defaultVariants: { variant: "primary" },
});
export function Button({
  variant,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "quiet";
}) {
  return <button {...props} className={cn(button({ variant }), className)} />;
}
