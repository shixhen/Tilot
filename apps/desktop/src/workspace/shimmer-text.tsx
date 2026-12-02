import { cn } from "../lib/utils";

export function ShimmerText({ children, active, className }: { children: string; active: boolean; className?: string }) {
  return <span className={active ? cn(className, "shimmer-text") : className}>
    {children}
    {active && <span aria-hidden="true" className="shimmer-band" data-label={children} />}
  </span>;
}
