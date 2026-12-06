import { createContext, memo, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, Copy } from "lucide-react";
import { Button } from "../components/ui/button";
import { useCopyText } from "../hooks/use-copy-text";
import { markdownBlockStarts, normalizeMathDelimiters } from "./math";
import { ImageReference } from "./images";
import { rehypeStreamCharacters, type StreamBatch, type StreamRunElement } from "./stream-characters";
import { StreamRevealQueue, streamCharacterLifetime } from "./stream-reveal-queue";

const InsideLink = createContext(false);
const AutoLoadImages = createContext(true);
const RevealQueue = createContext<StreamRevealQueue | null>(null);
const initialAnimatedTail = 192;

/** 只允许完整网页地址，阻止模型生成的脚本和本地路径导航。 */
export function webURL(url: string): string {
  return /^https?:\/\//i.test(url) ? url : "";
}

/** 以主题色显示代码块，复制时只读取代码原文。 */
function CodeBlock({ children }: ComponentProps<"pre">) {
  const source = useRef<HTMLPreElement>(null);
  const { status, copy } = useCopyText();

  return <div className="my-4 overflow-hidden rounded-lg border bg-muted/30 shadow-sm">
    <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <span role="status">{status || "代码"}</span><Button type="button" variant="ghost" size="xs" className="h-6 hover:bg-background/80" onClick={() => void copy(source.current?.textContent ?? "")}>{status === "已复制" ? <Check className="size-3" /> : <Copy className="size-3" />}复制代码</Button>
    </div>
    <pre ref={source}>{children}</pre>
  </div>;
}

/** 通过系统浏览器打开链接，失败时留在当前对话并展示原因。 */
export function WebLink({ href, children, title, className }: ComponentProps<"a">) {
  const [failed, setFailed] = useState(false);
  if (!href) return <span>{children}</span>;

  /** 打开已经经过协议过滤的链接。 */
  async function open(): Promise<void> {
    try { await openUrl(href!); setFailed(false); }
    catch { setFailed(true); }
  }

  return <><a href={href} title={title ?? href} className={className} onClick={(event) => { event.preventDefault(); void open(); }}><InsideLink.Provider value={true}>{children}</InsideLink.Provider></a>{failed && <span role="status" className="text-destructive">（无法打开链接）</span>}</>;
}

function MarkdownImage({ alt, src }: ComponentProps<"img">) {
  const inLink = useContext(InsideLink);
  const autoLoad = useContext(AutoLoadImages);
  const reference = !inLink && typeof src === "string" ? src : undefined;
  return <ImageReference key={reference} src={reference} alt={alt} autoLoad={autoLoad} />;
}

/** 用稳定的键保留仍在播放的字形，新一批只挂载自己的字形。 */
function StreamRun({ node }: { node?: StreamRunElement }) {
  const queue = useContext(RevealQueue);
  return <>{node?.data.parts.map((part) => typeof part === "string" ? part
    : <span key={part.key} ref={queue?.register} className="stream-character">{part.text}</span>)}</>;
}

/** 组件类型保持稳定，流式更新时不重新挂载表格等已有内容。 */
const components: Components & { "tilot-stream-run": typeof StreamRun } = {
  pre: CodeBlock,
  a: WebLink,
  img: MarkdownImage,
  "tilot-stream-run": StreamRun,
  table: ({ children }) => <div className="my-4 overflow-x-auto rounded-lg border"><table>{children}</table></div>,
};

const MarkdownBlock = memo(function MarkdownBlock({ text, separated, growing, revealFrom }: {
  text: string; separated: boolean; growing: boolean; revealFrom: number | undefined;
}) {
  const markdown = useMemo(() => normalizeMathDelimiters(text), [text]);
  const previous = useRef<{ text: string; batches: StreamBatch[] }>({ text: "", batches: [] });
  const [finishedAt, setFinishedAt] = useState(0);
  const now = performance.now();
  const appended = markdown.startsWith(previous.current.text);
  let batches = appended ? previous.current.batches.filter((batch) => batch.expiresAt > Math.max(now, finishedAt)) : [];
  let batch: StreamBatch | undefined;
  if (revealFrom !== undefined && appended && markdown.length > previous.current.text.length) {
    const from = previous.current.text.length || (revealFrom ? normalizeMathDelimiters(text.slice(0, revealFrom)).length : 0);
    batch = { from, to: markdown.length, expiresAt: now + streamCharacterLifetime };
    batches = [...batches, batch];
  }
  useLayoutEffect(() => {
    if (batch) batch.expiresAt = performance.now() + streamCharacterLifetime;
    previous.current = { text: markdown, batches };
  });
  const expiresAt = growing ? undefined : batches.at(-1)?.expiresAt;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = setTimeout(() => setFinishedAt(expiresAt), Math.max(0, expiresAt - performance.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const rehypePlugins: NonNullable<ComponentProps<typeof Markdown>["rehypePlugins"]> = [[rehypeKatex, { trust: false, strict: false }]];
  if (batches.length) rehypePlugins.push([rehypeStreamCharacters, { batches }]);
  return <>{separated && "\n"}<Markdown skipHtml remarkPlugins={[remarkGfm, remarkMath]}
    rehypePlugins={rehypePlugins}
    urlTransform={(url, key, node) => key === "src" && node.tagName === "img" ? url : webURL(url)} components={components}>{markdown}</Markdown></>;
});

type MarkdownPrefix = { source: string; scannedLines: string; blocks: { start: number; text: string }[] };
const emptyPrefix: MarkdownPrefix = { source: "", scannedLines: "", blocks: [] };

/** 渲染 GFM 和公式。流式追加时，已解析的 Markdown 块由 React 复用。 */
export const MessageMarkdown = memo(function MessageMarkdown({ text, streaming = false, autoLoadImages = true, onLayout }: {
  text: string; streaming?: boolean; autoLoadImages?: boolean;
  onLayout?: (prose: HTMLDivElement, text: string, streaming: boolean) => void;
}) {
  const deferredText = useDeferredValue(text);
  const displayed = streaming ? deferredText : text;
  const prose = useRef<HTMLDivElement>(null);
  const [queue] = useState(() => onLayout ? null : new StreamRevealQueue());
  const committed = useRef({ text: "", streaming: false });
  const revealFrom = useMemo(() => {
    const previous = committed.current;
    if (!queue || (!streaming && !previous.streaming) || !displayed.startsWith(previous.text)) return displayed.length;
    // 打开已有的流式消息时，仅为末尾文字播放动画。
    return previous.text.length || Math.max(0, displayed.length - initialAnimatedTail);
  }, [displayed, streaming, queue]);
  useLayoutEffect(() => {
    committed.current = { text: displayed, streaming };
    if (prose.current) onLayout?.(prose.current, displayed, streaming);
  }, [displayed, streaming, onLayout]);
  const [prefix, setPrefix] = useState(emptyPrefix);
  // 引用和脚注定义可能改写前面的块，存在定义时按全文解析。
  const hasDefinitions = displayed.includes("]:");
  const previous = !hasDefinitions && displayed.startsWith(prefix.source) ? prefix : emptyPrefix;
  // 分块只在新的一行写完后检查。末行仍按实时 Markdown 渲染。
  const completeLines = streaming && !hasDefinitions ? displayed.slice(0, displayed.lastIndexOf("\n") + 1) : "";
  const stable = useMemo(() => {
    if (!completeLines || completeLines === previous.scannedLines) return previous;
    const base = previous.source.length;
    const starts = markdownBlockStarts(completeLines.slice(base));
    if (!starts.length) return previous;
    let offset = base;
    const blocks = starts.map((start) => {
      const next = base + start;
      const block = { start: offset, text: completeLines.slice(offset, next) };
      offset = next;
      return block;
    });
    return { source: completeLines.slice(0, offset), scannedLines: completeLines, blocks: [...previous.blocks, ...blocks] };
  }, [completeLines, previous]);
  if (stable !== prefix) setPrefix(stable);
  const tailStart = stable.source.length;
  return <div ref={prose} className="message-prose"><AutoLoadImages.Provider value={autoLoadImages}><RevealQueue.Provider value={queue}>
    {[...stable.blocks, { start: tailStart, text: displayed.slice(tailStart) }].map((block) => {
      const animate = block.start + block.text.length > revealFrom;
      return <MarkdownBlock key={block.start} text={block.text} separated={block.start > 0} growing={streaming && block.start === tailStart}
        revealFrom={animate ? Math.max(0, revealFrom - block.start) : undefined} />;
    })}
  </RevealQueue.Provider></AutoLoadImages.Provider></div>;
});
