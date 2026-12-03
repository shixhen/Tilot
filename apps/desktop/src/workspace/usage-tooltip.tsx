import type { ReactNode } from "react";
import { ChartNoAxesColumnIncreasing } from "lucide-react";
import type { TurnRecord } from "../conversation";
import { getConversationMetrics, type ConversationMetrics, type TurnMetrics } from "../request-metrics";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";

/** 单轮与整个对话使用同一套用量格式和固定价格。 */
export function MetricsDetails({ metrics }: { metrics?: TurnMetrics | ConversationMetrics | undefined }) {
  const conversation = metrics && "turnCount" in metrics ? metrics : null;
  const firstTokenMs = metrics && "firstTokenMs" in metrics ? metrics.firstTokenMs : conversation?.averageFirstTokenMs;
  const cacheHitRate = metrics?.inputTokens != null && metrics.inputTokens > 0 && metrics.cachedTokens != null
    ? `${Math.round(metrics.cachedTokens / metrics.inputTokens * 100)}%` : "暂无数据";
  const webToolCalls = metrics?.webToolCalls === undefined && metrics?.inputTokens != null ? 0 : metrics?.webToolCalls;
  const totalTokens = metrics?.inputTokens == null || metrics.outputTokens == null ? null : metrics.inputTokens + metrics.outputTokens;
  // 所有模型统一按人民币/百万 token 计算，缓存命中不重复计入普通输入。
  const cost = metrics?.inputTokens == null || metrics.cachedTokens == null || metrics.outputTokens == null
    ? null : (metrics.cachedTokens * 0.02 + (metrics.inputTokens - metrics.cachedTokens) + metrics.outputTokens * 4) / 1_000_000;
  const rows = [
    ...(conversation ? [["对话轮次", conversation.turnCount.toLocaleString()]] : []),
    ["模型请求次数", metrics?.requestCount.toLocaleString() ?? "暂无数据"],
    [conversation ? "平均首 token 耗时" : "首 token 耗时", firstTokenMs == null ? "暂无数据" : `${(firstTokenMs / 1000).toFixed(2)} s`],
    ["生成速度（TPS）", metrics?.tokensPerSecond == null ? "暂无数据" : `${metrics.tokensPerSecond.toFixed(1)} token/s`],
    ["缓存命中率", cacheHitRate],
    ["缓存命中", metrics?.cachedTokens?.toLocaleString() ?? "暂无数据"],
    ["缓存未命中", metrics?.inputTokens == null || metrics.cachedTokens == null ? "暂无数据" : (metrics.inputTokens - metrics.cachedTokens).toLocaleString()],
    ["输出 token", metrics?.outputTokens?.toLocaleString() ?? "暂无数据"],
    ...(conversation ? [["总 token", totalTokens?.toLocaleString() ?? "暂无数据"]] : []),
    ["联网次数", webToolCalls?.toLocaleString() ?? "暂无数据"],
    [conversation ? "累计费用" : "本轮费用", cost == null ? "暂无数据" : cost.toLocaleString("zh-CN", { style: "currency", currency: "CNY", minimumFractionDigits: 4, maximumFractionDigits: 8 })],
  ];
  return <div className="w-60 text-sm">
    <p className="mb-2 font-medium">{conversation ? "对话累计用量" : "本轮模型请求"}</p>
    <dl className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-1.5">{rows.map(([label, value]) =>
      <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="text-right tabular-nums">{value}</dd></div>)}</dl>
    {conversation && conversation.timedTurnCount > 0 && conversation.timedTurnCount < conversation.turnCount &&
      <p className="mt-2 text-xs text-muted-foreground">平均首 token 耗时基于 {conversation.timedTurnCount} 个有计时的轮次。</p>}
    {metrics && metrics.finishedRequestCount < metrics.requestCount && <p className="mt-2 text-xs text-muted-foreground">已汇总 {metrics.finishedRequestCount} 次已结束请求，用量将在当前请求结束后更新。</p>}
    {!!metrics?.missingUsageCount && <p className="mt-2 text-xs text-muted-foreground">{metrics.missingUsageCount} 次请求缺少部分用量，对应合计显示“暂无数据”。</p>}
  </div>;
}

function UsageTooltip({ label, side = "top", children }: { label: string; side?: "top" | "bottom"; children: ReactNode }) {
  return <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-xs" className="size-7 text-muted-foreground" aria-label={label}><ChartNoAxesColumnIncreasing className="size-[15px]" /></Button></TooltipTrigger>
    <TooltipContent side={side} align={side === "top" ? "start" : "end"} sideOffset={8} showArrow={false} className="rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg">
      {children}
    </TooltipContent>
  </Tooltip>;
}

export function MetricsButton({ metrics }: { metrics?: TurnMetrics | undefined }) {
  return <UsageTooltip label="本轮模型请求统计"><MetricsDetails metrics={metrics} /></UsageTooltip>;
}

/** 浮层打开才计算整个对话，流式输出时无需反复遍历所有历史。 */
function ConversationDetails({ records, loading }: { records: TurnRecord[]; loading: boolean }) {
  return loading ? <p className="w-60 text-sm text-muted-foreground">正在读取对话用量…</p>
    : <MetricsDetails metrics={getConversationMetrics(records)} />;
}

export function ConversationMetricsButton({ records, loading }: { records: TurnRecord[]; loading: boolean }) {
  return <UsageTooltip label="对话累计用量" side="bottom"><ConversationDetails records={records} loading={loading} /></UsageTooltip>;
}
