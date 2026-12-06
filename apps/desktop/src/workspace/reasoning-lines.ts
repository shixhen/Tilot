/** 计算到最后一个完整排版行底部的可见高度。 */
export function completedReasoningHeight(prose: HTMLElement, ending: "block" | "hard" | "soft" | undefined): number {
  const tail = prose.lastElementChild;
  if (!tail) return 0;
  const bounds = prose.getBoundingClientRect();
  const code = tail.querySelector("pre");
  if (ending === "block" && !code) return bounds.height;

  const range = prose.ownerDocument.createRange();
  range.selectNodeContents(code ?? tail);
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
  const table = tail.firstElementChild?.tagName === "TABLE" ? tail.firstElementChild as HTMLTableElement : undefined;
  const displayMath = tail.matches(".katex-display") ||
    (tail.firstChild === tail.lastChild && tail.firstElementChild?.matches(".katex-display"));
  const atomicRow = table?.rows[table.rows.length - 1] ?? (displayMath ? tail : undefined);
  if (ending === "hard" || (ending && code)) {
    return Math.max(0, (atomicRow?.getBoundingClientRect().bottom ?? rects.at(-1)?.bottom ?? bounds.top) - bounds.top);
  }
  const nextLineTop = atomicRow?.getBoundingClientRect().top ?? rects.at(-1)?.top ?? tail.getBoundingClientRect().top;
  let bottom = tail.previousElementSibling?.getBoundingClientRect().bottom ?? bounds.top;
  for (const rect of rects) {
    if (rect.bottom <= nextLineTop + 0.5) bottom = Math.max(bottom, rect.bottom);
  }
  return Math.max(0, bottom - bounds.top);
}
