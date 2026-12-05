import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronRight, CircleAlert, FileText, Folder, Globe, LoaderCircle, Search, Terminal, MessageCircleQuestion, type LucideIcon } from "lucide-react";
import type { ToolView } from "@tilot/protocol";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui/collapsible";
import { ToolResult } from "./tool-result";
import { ElapsedTime } from "./elapsed-time";
import { useAutoDisclosure } from "../hooks/use-auto-disclosure";
import { ImageGallery } from "./images";
import { ShimmerText } from "./shimmer-text";

/** 解析展示用 JSON；无效模型参数保留原文供用户查看。 */
function readObject(text: string | null): Record<string, unknown> {
  if (text === null) return {};
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

/** 过程块和工具卡片共用动作名、图标和摘要。 */
export function describeTool(tool: ToolView, active: boolean) {
  const args = readObject(tool.arguments);
  const running = active && tool.running && tool.output === null;
  const pending = active && tool.inputPending === true;
  const busy = running || pending;
  const changesFile = tool.name === "edit" || tool.name === "write";
  const editing = changesFile && busy;
  const result = readObject(tool.output);
  const data = result.data && typeof result.data === "object" ? result.data as Record<string, unknown> : {};
  const unstarted = !tool.hosted && tool.startedAt === null && tool.durationMs === null;
  let status = running ? "执行中" : active ? "等待结果" : "执行结果未知";
  let failed = false;
  if (tool.output !== null) {
    if (result.status === "not_executed" || (result.status === "error" && unstarted)) status = "未执行";
    else if (result.status === "cancelled" || data.status === "cancelled") status = "已取消";
    else if (data.status === "timed_out") { status = "已超时"; failed = true; }
    else if (result.status === "error" || (typeof data.exitCode === "number" && data.exitCode !== 0)) { status = "执行失败"; failed = true; }
    else if (typeof data.logError === "string") { status = tool.name.startsWith("mcp__") ? "调用完成，输出缓存失败" : "命令完成，日志保存失败"; failed = true; }
    else status = "已完成";
  }
  const edited = changesFile && result.status === "ok" && status === "已完成";
  const fileTool = ["read", "write", "edit", "view_image"].includes(tool.name);
  const searchTool = ["find", "grep", "web_search", "web_find"].includes(tool.name);
  const webTool = tool.name === "web_fetch" || tool.name === "web_read";
  const questionTool = tool.name === "request_user_input_async";
  const labels: Record<string, string> = { read: "读取文件", write: "写入文件", edit: "编辑文件", shell: "执行命令", ls: "列出目录", find: "查找文件", grep: "搜索代码", web_fetch: "读取网页", request_user_input_async: "向用户提问", view_image: "查看图片",
    web_search: "联网搜索", web_read: "打开网页", web_find: "页内查找" };
  const label = editing ? "正在编辑" : edited ? "已编辑" : labels[tool.name] ?? tool.name;
  const summary = tool.hosted ? Array.isArray(args.queries) ? args.queries.join(" · ") : args.pattern ?? args.url
    : fileTool ? args.path ?? args.url ?? (typeof args.outputId === "string" ? "命令日志" : undefined)
    : tool.name === "shell" ? args.command : tool.name === "ls" ? args.path || "项目根目录" : searchTool ? args.pattern : webTool ? args.url ?? "网页缓存" : questionTool ? `${Array.isArray(args.questions) ? args.questions.length : 0} 个问题` : tool.name.startsWith("mcp__") ? "MCP" : tool.name;
  const detail = typeof summary === "string" ? summary : pending ? "等待文件路径" : "参数无效";
  const icon = busy ? LoaderCircle : questionTool ? MessageCircleQuestion : fileTool ? FileText
    : tool.name === "ls" ? Folder : searchTool ? Search : webTool ? Globe : Terminal;
  return { running, pending, busy, icon, label, detail, result, unstarted, status, failed, editing, edited };
}

export function ToolActionIcon({ icon: Icon, busy }: { icon: LucideIcon; busy: boolean }) {
  return <Icon aria-hidden="true" className={`size-3.5 shrink-0 self-center${busy ? " animate-spin" : ""}`} />;
}

/** 显示工具状态、参数及结果；执行中自动展开，执行结束自动收起。 */
export const ToolCall = memo(function ToolCall({ tool, active, reveal = false }: { tool: ToolView; active: boolean; reveal?: boolean }) {
  const { running, pending, busy, icon, label, detail, result, unstarted, status, failed, editing, edited } = describeTool(tool, active);
  const { open, onOpenChange, content } = useAutoDisclosure(running);
  const [compact, setCompact] = useState(running);
  const shellSnapshot = useRef<{ preview: ToolView["preview"] } | null>(null);
  const clearShellSnapshot = useCallback(() => { shellSnapshot.current = null; }, []);
  useLayoutEffect(() => {
    if (tool.name === "shell" && running && open) shellSnapshot.current = { preview: tool.preview };
  }, [tool.name, tool.preview, running, open]);
  // 命令结束时沿用上一帧的预览高度，展开后再展示最终结果。
  const closingShell = running && open ? null : shellSnapshot.current;
  const preview = closingShell ? closingShell.preview : tool.output === null ? tool.preview : undefined;
  // 执行中只预览开头几行，超出部分以省略号结尾；手动展开时显示全文并可滚动。
  const box = compact ? "line-clamp-4 overflow-hidden" : "max-h-40 overflow-auto";
  return <Collapsible open={open} onOpenChange={(value) => {
    if (value) { clearShellSnapshot(); setCompact(false); }
    onOpenChange(value);
  }} className="group/tool min-w-0 text-sm">
    <CollapsibleTrigger className="flex max-w-full min-w-0 items-center gap-2 rounded-sm text-left text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      <ToolActionIcon icon={icon} busy={busy} />
      <ShimmerText active={busy} reveal={reveal && !editing} detail={detail}>{label}</ShimmerText>
      {failed ? <span className="flex shrink-0 items-center gap-1 text-xs text-destructive"><CircleAlert className="size-3" />{status}</span>
        : !busy && <span className="flex shrink-0 items-center gap-1 text-xs">{status === "已完成" && <Check className="size-3" />}{edited ? null : status}</span>}
      {result.status !== "not_executed" && !tool.hosted && !unstarted && <ElapsedTime startedAt={tool.startedAt} durationMs={tool.durationMs} running={running} />}
      <ChevronRight className="disclosure-icon size-3.5 opacity-0 transition-[opacity,rotate] group-hover/tool:opacity-100 group-data-[state=open]/tool:rotate-90 group-data-[state=open]/tool:opacity-100" />
    </CollapsibleTrigger>
    <CollapsibleContent ref={content} onCollapsed={clearShellSnapshot} className="mt-2 min-w-0 overflow-hidden rounded-lg border bg-black/20">
      {pending ? <p className="px-3 py-2 text-xs text-muted-foreground">正在生成编辑内容…</p>
        : <pre aria-label="工具输入" className={`${box} border-b px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-muted-foreground`}>{tool.arguments}</pre>}
      {!closingShell && tool.output !== null && !(tool.name === "view_image" && result.status === "ok") && <ToolResult name={tool.name} result={result} output={tool.output} />}
      {!!tool.images?.length && <div className="p-3"><ImageGallery images={tool.images} /></div>}
      {preview && <pre aria-label="命令临时输出" className="max-h-72 overflow-auto px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">{preview.output || "（无输出）"}</pre>}
    </CollapsibleContent>
  </Collapsible>;
});
