import type { AttemptView, ResponseMetrics } from "@tilot/protocol";
import type { TurnRecord } from "./conversation";

/** 请求集合的累计；用量缺失时对应合计保持未知，不以部分数据冒充完整用量。 */
export interface RequestMetrics extends Omit<ResponseMetrics, "durationMs" | "firstTokenMs"> {
  tokensPerSecond: number | null;
  requestCount: number;
  finishedRequestCount: number;
  missingUsageCount: number;
}

export interface TurnMetrics extends RequestMetrics { firstTokenMs: number | null }
export interface ConversationMetrics extends RequestMetrics {
  turnCount: number;
  timedTurnCount: number;
  averageFirstTokenMs: number | null;
}

/** 最近一次请求的输入占用，服务端累计用量单独用于费用与请求统计。 */
export function getContextTokens(records: TurnRecord[]): number | null {
  for (let index = records.length - 1; index >= 0; index--) {
    const attempts = records[index]!.attempts;
    for (let attemptIndex = attempts.length - 1; attemptIndex >= 0; attemptIndex--) {
      const estimate = attempts[attemptIndex]!.estimatedInputTokens;
      if (estimate !== undefined) return estimate;
    }
  }
  return null;
}

/** 每个请求只计一次，包含已结束的失败/取消请求；运行中的请求等最终用量返回后再计入。 */
export function getRequestMetrics(attempts: AttemptView[]): RequestMetrics {
  const finished = attempts.filter((attempt) => attempt.status !== "running");
  const sumUsage = (field: "inputTokens" | "cachedTokens" | "outputTokens" | "webToolCalls") => {
    let total = 0;
    if (finished.length === 0) return null;
    for (const attempt of finished) {
      const value = attempt.metrics?.[field];
      if (field === "webToolCalls" && value === undefined && attempt.metrics?.inputTokens != null) continue;
      if (value == null) return null;
      total += value;
    }
    return total;
  };
  const outputTokens = sumUsage("outputTokens");
  const webToolCalls = sumUsage("webToolCalls");
  let generationMs = 0;
  let timingComplete = true;
  for (const attempt of finished) {
    const metrics = attempt.metrics;
    if (metrics?.outputTokens === 0 && metrics.firstTokenMs === null) continue;
    if (metrics?.firstTokenMs == null || metrics.durationMs == null || metrics.durationMs <= metrics.firstTokenMs) {
      timingComplete = false;
      break;
    }
    generationMs += metrics.durationMs - metrics.firstTokenMs;
  }
  return {
    requestCount: attempts.length,
    finishedRequestCount: finished.length,
    missingUsageCount: finished.filter((attempt) => !attempt.metrics ||
      attempt.metrics.inputTokens == null || attempt.metrics.cachedTokens == null || attempt.metrics.outputTokens == null ||
      attempt.metrics.webToolCalls === null).length,
    tokensPerSecond: outputTokens !== null && timingComplete && generationMs > 0 ? outputTokens / (generationMs / 1000) : null,
    inputTokens: sumUsage("inputTokens"),
    cachedTokens: sumUsage("cachedTokens"),
    outputTokens,
    webToolCalls,
  };
}

/** 轮次开始到首次实际输出，跳过可确认没有输出的请求。 */
function getFirstTokenMs(record: TurnRecord): number | null {
  for (const attempt of record.attempts) {
    if (attempt.metrics?.firstTokenMs != null) {
      return Math.max(0, attempt.createdAt - record.turn.createdAt + attempt.metrics.firstTokenMs);
    }
    // 没有输出的请求可跳过；旧记录缺少计时但可能有输出时，不能改用后一次请求的时间。
    if (attempt.metrics?.outputTokens !== 0) break;
  }
  return null;
}

export function getTurnMetrics(record: TurnRecord): TurnMetrics {
  return { ...getRequestMetrics(record.attempts), firstTokenMs: getFirstTokenMs(record) };
}

/** 从各轮的原始请求累计用量，首 token 耗时按有计时的轮次取平均。 */
export function getConversationMetrics(records: TurnRecord[]): ConversationMetrics {
  let totalFirstTokenMs = 0;
  let timedTurnCount = 0;
  for (const record of records) {
    const firstTokenMs = getFirstTokenMs(record);
    if (firstTokenMs === null) continue;
    totalFirstTokenMs += firstTokenMs;
    timedTurnCount++;
  }
  return {
    ...getRequestMetrics(records.flatMap((record) => record.attempts)),
    turnCount: records.length,
    timedTurnCount,
    averageFirstTokenMs: timedTurnCount ? totalFirstTokenMs / timedTurnCount : null,
  };
}
