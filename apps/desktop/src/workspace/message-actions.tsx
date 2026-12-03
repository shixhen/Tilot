import { useCopyText } from "../hooks/use-copy-text";
import { Check, Copy, Pencil } from "lucide-react";
import type { TurnMetrics } from "../request-metrics";
import { Button } from "../components/ui/button";
import { MetricsButton } from "./usage-tooltip";

/** 消息操作条：用户操作悬停显示，回复操作常驻；时间使用消息记录中的实际时间。 */
interface MessageActionsProps {
  text: string;
  time: number | null;
  user?: boolean;
  metrics?: TurnMetrics | undefined;
  onEdit?: ((text: string) => void) | undefined;
  disabled?: boolean;
  running?: boolean;
}

/** AI 操作在整轮结束后显示；运行中保留高度，用户消息仍立即提供操作。 */
export function MessageActions({ text, time, user = false, metrics, onEdit, disabled, running = false }: MessageActionsProps) {
  const { status: copyStatus, copy } = useCopyText();
  if (running && !user) return <div className="mt-1 h-7" aria-hidden="true" />;
  const timestamp = time === null ? null : <time dateTime={new Date(time).toISOString()} title={new Date(time).toLocaleString()}
    className={`px-1 text-[12px] tabular-nums ${user ? "" : "opacity-0 transition-opacity group-hover/message:opacity-100 group-focus-within/message:opacity-100"}`}>
    {new Date(time).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}
  </time>;
  return <div className={`mt-1 flex h-7 items-center gap-1 text-muted-foreground ${user ? "justify-end opacity-0 pointer-events-none transition-opacity group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100" : ""}`}>
    {user && timestamp}
    <Button type="button" variant="ghost" size="icon-xs" className="size-7" aria-label={copyStatus || "复制消息"} title={copyStatus || "复制消息"} onClick={() => void copy(text)}>
      {copyStatus === "已复制" ? <Check className="size-[15px]" /> : <Copy className="size-[15px]" />}
    </Button>
    {user ? <Button type="button" variant="ghost" size="icon-xs" className="size-7" aria-label="编辑消息" title="放回输入框编辑，作为新消息发送" disabled={disabled || !onEdit} onClick={() => onEdit?.(text)}><Pencil className="size-[15px]" /></Button>
      : <MetricsButton metrics={metrics} />}
    {!user && timestamp}
    <span role="status" className="sr-only">{copyStatus}</span>
  </div>;
}
