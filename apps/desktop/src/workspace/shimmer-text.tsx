import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../lib/utils";

const hidden = "inset(0 100% 0 0)";
const visible = "inset(0 0% 0 0)";

/** 入场和扫光共用起点和速度，文字随亮带连续揭示。 */
function revealText(element: HTMLSpanElement): Animation | undefined {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const sweep = element.lastElementChild!.getAnimations()[0];
  const effect = sweep?.effect as KeyframeEffect | null | undefined;
  if (!effect) return;
  // 第二个关键帧结束移动，亮带中心在这段时间内从 0.5 - travel 走到 0.5 + travel。
  const duration = Number(effect.getComputedTiming().duration) * effect.getKeyframes()[1]!.computedOffset;
  const travel = parseFloat(window.getComputedStyle(element).getPropertyValue("--shimmer-travel")) / 100;
  const entry = (travel - 0.5) / (2 * travel);
  const reveal = element.animate([
    { offset: 0, clipPath: hidden },
    { offset: entry, clipPath: hidden, easing: "linear" },
    { offset: 1 - entry, clipPath: visible },
    { offset: 1, clipPath: visible },
  ], { duration, fill: "backwards" });
  if (sweep?.startTime != null) reveal.startTime = sweep.startTime;
  return reveal;
}

function Words({ label, detail, copy = false }: { label: string; detail?: string | undefined; copy?: boolean }) {
  return <span className="shimmer-words">
    <span className="shrink-0">{label}</span>
    {detail !== undefined && <code className="min-w-0 truncate font-mono text-[13px]" title={copy ? undefined : detail}>{detail}</code>}
  </span>;
}

export function ShimmerText({ children, detail, active, reveal = false, className }: {
  children: string; detail?: string | undefined; active: boolean; reveal?: boolean; className?: string;
}) {
  const [intro, setIntro] = useState(reveal);
  const element = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!intro || !element.current) return;
    const animation = revealText(element.current);
    if (!animation) { setIntro(false); return; }
    // 快速结束的工具也播完首轮亮带；持续运行时由 CSS 接着循环。
    animation.onfinish = () => setIntro(false);
    return () => animation.cancel();
  }, [intro]);

  const shining = active || intro;
  if (!shining && detail === undefined) return <span className={className}>{children}</span>;
  return <span ref={element} className={cn("shimmer-text", className)} data-sweeping={shining || undefined}>
    <Words label={children} detail={detail} />
    {shining && <span aria-hidden="true" className="shimmer-band"><Words label={children} detail={detail} copy /></span>}
  </span>;
}
