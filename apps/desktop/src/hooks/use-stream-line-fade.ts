import { useLayoutEffect, useRef } from "react";

function lastTextRect(element: HTMLElement, range: Range) {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.lastChild() as Text | null; node; node = walker.previousNode() as Text | null) {
    const end = node.data.trimEnd().length;
    if (!end) continue;
    range.setStart(node, end - 1);
    range.setEnd(node, end);
    const rect = range.getBoundingClientRect();
    if (rect.width && rect.height) return { rect, parent: node.parentElement! };
  }
}

/** 每条新行独立淡入，补字时保持原动画。只绘制该行大小的覆盖层。 */
export function useStreamLineFade(text: string, streaming: boolean) {
  const content = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const range = useRef<Range | null>(null);
  const last = useRef<{ top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const overlays = layer.current;
    return () => { overlays?.replaceChildren(); };
  }, []);
  useLayoutEffect(() => {
    if (!streaming) {
      last.current = null;
      range.current = null;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const prose = content.current;
      const overlays = layer.current;
      if (!prose || !overlays || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      range.current ??= prose.ownerDocument.createRange();
      const target = lastTextRect(prose, range.current);
      if (!target) return;
      const { top: origin, width } = prose.getBoundingClientRect();
      const top = target.rect.top - origin;
      const previous = last.current;
      if (previous && Math.abs(width - previous.width) < 1 && Math.abs(top - previous.top) < target.rect.height / 2) return;
      if (previous && (Math.abs(width - previous.width) >= 1 || top < previous.top)) overlays.replaceChildren();
      last.current = { top, width };

      const lineHeight = parseFloat(getComputedStyle(target.parent).lineHeight);
      const padding = Number.isFinite(lineHeight) ? Math.max(0, (lineHeight - target.rect.height) / 2) : 0;
      const overlay = prose.ownerDocument.createElement("div");
      overlay.className = "stream-line-fade";
      overlay.style.top = `${top - padding}px`;
      overlay.style.height = `${target.rect.height + 2 * padding}px`;
      overlays.append(overlay);
      const animation = overlay.animate([{ opacity: 0.7 }, { opacity: 0 }], { duration: 160, easing: "ease-out" });
      animation.onfinish = () => overlay.remove();
    });
    return () => cancelAnimationFrame(frame);
  }, [text, streaming]);
  return { content, layer };
}
