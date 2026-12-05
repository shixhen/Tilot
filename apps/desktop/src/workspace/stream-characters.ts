import type { Element, Root } from "hast";

export type StreamBatch = { from: number; to: number; expiresAt: number };
type StreamPart = string | { key: string; text: string };
export type StreamRunElement = Element & { data: { parts: StreamPart[] } };

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function streamRun(parts: StreamPart[]): StreamRunElement {
  return { type: "element", tagName: "tilot-stream-run", properties: {}, children: [], data: { parts } };
}

/** 只包装最近几个批次的字形，按批次和字形位置保留 DOM。 */
export function rehypeStreamCharacters({ batches }: { batches: StreamBatch[] }) {
  return (tree: Root): void => {
    if (!batches.length) return;
    const from = batches[0]!.from;
    const to = batches.at(-1)!.to;
    function reveal(parent: Root | Element): void {
      let wrapsText = false;
      const children = parent.children.map((node) => {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined || end <= from || start >= to) return node;
        if (node.type === "element") {
          const classes = node.properties.className;
          if (!Array.isArray(classes) || (!classes.includes("katex") && !classes.includes("katex-display"))) reveal(node);
          return node;
        }
        if (node.type !== "text") return node;

        const parts: StreamPart[] = [];
        const segments = graphemes.segment(node.value);
        const textIndex = (offset: number): number => {
          if (offset <= start) return 0;
          if (offset >= end) return node.value.length;
          const index = Math.max(0, node.value.length - (end - offset));
          return segments.containing(index)?.index ?? index;
        };
        let cursor = 0;
        for (const { from, to } of batches) {
          const first = textIndex(from);
          const last = textIndex(to);
          if (first === last) continue;
          if (first > cursor) parts.push(node.value.slice(cursor, first));
          for (let index = first; index < last;) {
            const { segment: text } = segments.containing(index)!;
            parts.push(text.trim() ? { key: `${from}:${index - first}`, text } : text);
            index += text.length;
          }
          cursor = last;
        }
        if (!parts.length) return node;
        if (cursor < node.value.length) parts.push(node.value.slice(cursor));
        wrapsText = true;
        return streamRun(parts);
      });
      // 同级文本始终占用相同的组件序号，较早批次到期时不会重新挂载后面的字形。
      parent.children = wrapsText ? children.map((node) => node.type === "text" && node.position ? streamRun([node.value]) : node) : children;
    }
    reveal(tree);
  };
}
