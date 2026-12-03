import type { Element, Root } from "hast";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Markdown 仍按批次解析，只为新增的少量字形安排一次短动画。 */
export function rehypeStreamCharacters({ from }: { from: number }) {
  return (tree: Root): void => {
    const letters: Element[] = [];
    function reveal(parent: Root | Element): void {
      parent.children = parent.children.flatMap((node) => {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined || end <= from) return [node];
        if (node.type === "element") {
          const classes = node.properties.className;
          if (Array.isArray(classes) && (classes.includes("katex") || classes.includes("katex-display"))) return [node];
          reveal(node);
          return [node];
        }
        if (node.type !== "text") return [node];

        const boundary = Math.max(0, node.value.length - (end - Math.max(from, start)));
        const first = graphemes.segment(node.value).containing(boundary)?.index ?? boundary;
        const suffix: (Element | typeof node)[] = [];
        for (const { segment } of graphemes.segment(node.value.slice(first))) {
          const text = { type: "text" as const, value: segment };
          if (!segment.trim()) { suffix.push(text); continue; }
          const letter: Element = { type: "element", tagName: "span", properties: { className: ["stream-character"] }, children: [text] };
          letters.push(letter);
          suffix.push(letter);
        }
        const run: Element = { type: "element", tagName: "tilot-stream-run", properties: { dataStreamBatch: from }, children: suffix };
        return first ? [{ ...node, value: node.value.slice(0, first) }, run] : [run];
      });
    }
    reveal(tree);
    const step = Math.min(12, 34 / Math.max(1, letters.length - 1));
    letters.forEach((letter, index) => { letter.properties.style = `animation-delay:${index * step}ms`; });
  };
}
