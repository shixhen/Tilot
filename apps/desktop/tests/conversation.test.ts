import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TurnMessages } from "../src/workspace/transcript.tsx";
import { TooltipProvider } from "../src/components/ui/tooltip.tsx";
import type { AttemptView, Turn } from "@tilot/protocol";
import { applyEvent, loadConversation, mergeHistory, type TurnRecord } from "../src/conversation.ts";
import type { Request } from "../src/client.ts";

/** 创建独立轮次，供历史与实时事件交错测试使用。 */
function turn(id = "turn"): Turn {
  return { id, threadId: "thread", sequence: 1, permissionMode: "read-only", status: "running", createdAt: 1, finishedAt: null, error: null };
}

test("取消历史保留完整 A/B 正文，完成快照替换预览，未完成片段仅作临时展示", () => {
  const running = turn();
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  const delta = { event: "message.delta" as const, threadId: running.threadId, turnId: running.id, itemId: "options", contentIndex: 0, kind: "text" as const, delta: "A/B", seq: 2 };
  records = applyEvent(records, delta);
  records = applyEvent(records, { ...delta, itemId: "partial", delta: "未写完", seq: 3 });
  const attempt: AttemptView = { id: "attempt", turnId: running.id, sequence: 1, inputThroughId: 1, status: "cancelled", error: "已取消",
    createdAt: 1, finishedAt: 2, messages: [{ itemId: "options", outputIndex: 0, parts: [{ kind: "text", text: "A：第一项；B：第二项" }] }], tools: [] };
  records = applyEvent(records, { event: "attempt.updated", threadId: running.threadId, turnId: running.id, attempt, seq: 4 });
  records = applyEvent(records, { event: "turn.finished", turn: { ...running, status: "cancelled", finishedAt: 2 }, seq: 5 });
  assert.deepEqual(records[0]!.previews.map((preview) => preview.itemId), ["partial"]);
  records = mergeHistory(records, [{ turn: { ...running, status: "cancelled", finishedAt: 2 }, inputs: [], attempts: [attempt], previews: [] }]);
  assert.equal(records[0]!.attempts[0]!.messages.length, 1);
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: records[0]! })));
  assert.match(html, /A：第一项；B：第二项/);
  assert.match(html, /未写完/);
  assert.match(html, /临时预览/);
  const loaded: TurnRecord = { ...records[0]!, previews: [] };
  const afterRestart = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: loaded })));
  assert.match(afterRestart, /A：第一项；B：第二项/);
  assert.doesNotMatch(afterRestart, /未写完/);
});

test("MCP 连接提示独立显示，不被历史查询覆盖，也不影响正常完成", () => {
  const running = turn();
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  records = applyEvent(records, { event: "turn.notice", turnId: running.id, threadId: running.threadId, message: "MCP demo：连接失败", seq: 2 });
  records = mergeHistory(records, [{ turn: running, inputs: [], attempts: [], previews: [] }]);
  records = applyEvent(records, { event: "turn.finished", turn: { ...running, status: "completed" }, seq: 3 });
  assert.deepEqual(records[0]!.notices, ["MCP demo：连接失败"]);
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: records[0]! })));
  assert.match(html, /MCP demo：连接失败/);
  assert.doesNotMatch(html, /生成失败/);
});

test("思考计时不被后续增量抹掉，取消历史可补齐终止耗时，迟到起点不恢复计时", () => {
  const running = turn();
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  const delta = { event: "message.delta" as const, threadId: "thread", turnId: running.id, itemId: "r1", contentIndex: 0,
    kind: "reasoning" as const, delta: "思考", seq: 2 };
  records = applyEvent(records, delta);
  const timing = { itemId: "r1", contentIndex: 0, startedAt: 1000, durationMs: null };
  records = applyEvent(records, { event: "message.timing", threadId: "thread", turnId: running.id, timing, seq: 3 });
  records = applyEvent(records, { ...delta, seq: 4 });
  assert.deepEqual(records[0]!.previews[0]!.parts[0]!.timing, { startedAt: 1000, durationMs: null });
  records = applyEvent(records, { event: "turn.finished", turn: { ...running, status: "cancelled" }, seq: 5 });
  const attempt: AttemptView = { id: "attempt", turnId: running.id, sequence: 1, inputThroughId: 1, status: "cancelled",
    createdAt: 1, finishedAt: 2250, error: null, messages: [], tools: [], reasoningTimings: [{ ...timing, durationMs: 1250 }] };
  records = mergeHistory(records, [{ turn: { ...running, status: "cancelled" }, inputs: [], attempts: [attempt], previews: [] }]);
  records = applyEvent(records, { event: "message.timing", threadId: "thread", turnId: running.id, timing, seq: 3 });
  assert.deepEqual(records[0]!.previews[0]!.parts[0]!.timing, { startedAt: 1000, durationMs: 1250 });
  assert.equal(records[0]!.previews[0]!.parts[0]!.text, "思考思考");
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: records[0]! })));
  assert.match(html, /已完成思考/);
  assert.doesNotMatch(html, /次思考/);
  assert.doesNotMatch(html, /正在思考/);
  // 历史过程默认收起；展开的当前块仍显示已保存的终止耗时。
  const resumed = { ...records[0]!, turn: running };
  const open = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: resumed })));
  assert.match(open, /耗时 1.3s/);
  assert.match(open, />思考<\/span>/);
});

test("实时引导立即显示，重复事件不重添，旧历史不能移除新输入或覆盖流式内容", () => {
  const running = turn();
  const input = { id: 2, turnId: running.id, content: "补充中文🙂", createdAt: 2 };
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  records = applyEvent(records, { event: "message.delta", threadId: "thread", turnId: running.id, itemId: "partial", contentIndex: 0, kind: "text", delta: "仍在生成", seq: 2 });
  const event = { event: "turn.input" as const, threadId: "thread", turnId: running.id, input, seq: 3 };
  records = applyEvent(applyEvent(records, event), event);
  records = mergeHistory(records, [{ turn: running, inputs: [{ id: 1, turnId: running.id, content: "原任务", createdAt: 1 }], attempts: [], previews: [] }]);
  assert.deepEqual(records[0]!.inputs.map((input) => input.content), ["原任务", "补充中文🙂"]);
  assert.equal(records[0]!.previews[0]!.parts[0]!.text, "仍在生成");
});

test("编辑预览保持输出顺序，历史刷新不抹掉它，正式结果替换同一张卡片", () => {
  const running = turn();
  const attempt: AttemptView = { id: "attempt", turnId: running.id, sequence: 1, inputThroughId: 1, status: "running", error: null,
    createdAt: 1, finishedAt: null, messages: [], tools: [] };
  const tool = { id: "provisional", outputIndex: 1, name: "write", arguments: '{"path":"file.ts"}', output: null, running: false };
  const event = { event: "attempt.updated" as const, threadId: running.threadId, turnId: running.id, seq: 2 };
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  records = applyEvent(records, { ...event, attempt: { ...attempt, tools: [{ ...tool, inputPending: true }] } });
  records = applyEvent(records, { ...event, event: "message.delta", seq: 3, itemId: "message", attemptId: attempt.id, outputIndex: 0,
    contentIndex: 0, kind: "text", delta: "先说明改动" });
  records = mergeHistory(records, [{ turn: running, inputs: [], attempts: [attempt], previews: [] }]);
  const registered = { ...tool, id: "saved", arguments: '{"path":"file.ts","content":"新内容"}' };
  records = mergeHistory(records, [{ turn: running, inputs: [], attempts: [{ ...attempt, tools: [registered] }], previews: [] }]);
  assert.deepEqual(records[0]!.attempts[0]!.tools, [{ ...tool, inputPending: true }]);
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: records[0]! })));
  assert.match(html, /先说明改动[\s\S]*正在编辑[\s\S]*file\.ts/);
  const cancelled = applyEvent(records, { event: "turn.finished", turn: { ...running, status: "cancelled" }, seq: 4 });
  assert.deepEqual(cancelled[0]!.attempts[0]!.tools, []);

  const saved = { ...registered, output: '{"status":"ok"}' };
  records = applyEvent(records, { ...event, seq: 4, attempt: { ...attempt, tools: [saved] } });
  assert.deepEqual(records[0]!.attempts[0]!.tools, [saved]);
});

// 前端更新而旧 Node 服务仍在运行时，缺少新增字段不能让历史渲染白屏。
test("旧服务未返回 tools 时仍可加载、合并并渲染回答", async () => {
  const savedTurn = { ...turn(), status: "completed" as const };
  const request = (async (method: string) => {
    if (method === "turn.list") return [savedTurn];
    if (method === "turn.inputs") return [{ id: 1, turnId: savedTurn.id, content: "你好", createdAt: 1 }];
    if (method === "turn.attempts") return [{
      id: "old-attempt", turnId: savedTurn.id, sequence: 1, inputThroughId: 1,
      status: "completed", error: null, createdAt: 1, finishedAt: 2,
      messages: [{ itemId: "answer", outputIndex: 0, parts: [{ kind: "text", text: "已收到消息" }] }],
    }];
    throw new Error(`不应调用 ${method}`);
  }) as Request;
  const records = mergeHistory([], await loadConversation(request, "thread"));
  assert.deepEqual(records[0]!.attempts[0]!.tools, []);
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: records[0]! })));
  assert.match(html, /已收到消息/);
  assert.match(html, /你好/);
});

// 工具完成事件与旧历史查询交错时，结果不能退回执行中，消息不能重复。
test("工具快照替换预览并保留比历史查询更新的结果", () => {
  const running = turn();
  const attempt: AttemptView = {
    id: "attempt", turnId: running.id, sequence: 1, inputThroughId: 1,
    status: "completed", error: null, createdAt: 1, finishedAt: 2,
    messages: [{ itemId: "reasoning", outputIndex: 0, parts: [{ kind: "reasoning", text: "读取文件" }] }],
    tools: [{ id: "tool", outputIndex: 1, name: "read", arguments: '{"path":"a.ts"}', output: null, running: true }],
  };
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  records = applyEvent(records, { event: "message.delta", threadId: "thread", turnId: running.id, itemId: "reasoning", contentIndex: 0, kind: "reasoning", delta: "读取", seq: 2 });
  records = applyEvent(records, { event: "attempt.updated", threadId: "thread", turnId: running.id, attempt, seq: 3 });
  assert.equal(records[0]!.previews.length, 0);
  const finished = { ...attempt, tools: [{ ...attempt.tools[0]!, running: false, output: '{"status":"ok"}' }] };
  records = applyEvent(records, { event: "attempt.updated", threadId: "thread", turnId: running.id, attempt: finished, seq: 4 });
  records = mergeHistory(records, [{ turn: running, inputs: [], attempts: [attempt], previews: [] }]);
  assert.deepEqual(records[0]!.attempts[0]!.tools, finished.tools);
});

// 查询可能晚于事件完成；正式消息替换预览，迟到的完成事件不应重复显示。
test("历史与流式事件交错时保留终态、替换预览并隔离轮次", () => {
  const running = turn();
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  records = applyEvent(records, { event: "message.delta", seq: 2, threadId: "thread", turnId: running.id, itemId: "answer", contentIndex: 0, kind: "text", delta: "前半" });
  const old: TurnRecord = { turn: running, inputs: [], attempts: [], previews: [] };
  records = applyEvent(records, { event: "turn.finished", turn: { ...running, status: "completed" }, seq: 3 });
  records = mergeHistory(records, [old]);
  assert.equal(records[0]?.turn.status, "completed");
  assert.equal(records[0]?.previews[0]?.parts[0]?.text, "前半");
  const completed = { event: "message.completed" as const, seq: 4, threadId: "thread", turnId: running.id, itemId: "answer", outputIndex: 0, parts: [{ kind: "text" as const, text: "完整回答" }] };
  records = applyEvent(records, completed);
  assert.equal(records[0]?.previews[0]?.parts[0]?.text, "完整回答");
  records = mergeHistory(records, [{ ...old, turn: { ...running, status: "completed" }, attempts: [{ id: "attempt", turnId: running.id, sequence: 1, inputThroughId: 1, status: "completed", error: null, createdAt: 1, finishedAt: 2, tools: [], messages: [{ itemId: "answer", outputIndex: 0, parts: completed.parts }] }] }]);
  records = applyEvent(records, completed);
  assert.equal(records[0]?.previews.length, 0);
  const other = applyEvent(records, { event: "message.delta", seq: 5, threadId: "other", turnId: "other", itemId: "answer", contentIndex: 0, kind: "text", delta: "不能混入" });
  assert.deepEqual(other, records);
});

// 取消时保留临时推理与正文，但不能把它们当作正式保存的回答。
test("取消保留独立推理和正文预览，迟到启动应答不恢复运行状态", () => {
  const running = turn();
  let records = applyEvent([], { event: "turn.started", turn: running, seq: 1 });
  for (const [index, kind] of ["reasoning", "text"].entries()) {
    records = applyEvent(records, { event: "message.delta", seq: index + 2, threadId: "thread", turnId: "turn", itemId: kind, contentIndex: 0, kind: kind as "reasoning" | "text", delta: "片段" });
  }
  records = applyEvent(records, { event: "turn.finished", turn: { ...running, status: "cancelled" }, seq: 4 });
  records = applyEvent(records, { event: "turn.started", turn: running, seq: 0 });
  assert.equal(records[0]?.turn.status, "cancelled");
  assert.deepEqual(records[0]?.previews.map((preview) => [preview.parts[0]?.kind, preview.complete]), [["reasoning", false], ["text", false]]);
  assert.deepEqual(records[0]?.attempts, []);
});

// 三类列表都必须读取后续页，而非只处理默认第一页。
test("历史读取覆盖轮次、输入与请求的全部分页", async () => {
  const request: Request = (async (method: string, params: Record<string, number | string>) => {
    if (method === "turn.list") return params.afterSequence === 0 ? Array.from({ length: 100 }, (_, index) => ({ ...turn(String(index)), sequence: index + 1 })) : [{ ...turn("last"), sequence: 101 }];
    if (method === "turn.inputs") return params.afterId === 0 ? Array.from({ length: 100 }, (_, index) => ({ id: index + 1, turnId: params.turnId, content: "输入", createdAt: 1 })) : [{ id: 101, turnId: params.turnId, content: "最后一页", createdAt: 1 }];
    if (method === "turn.attempts") return params.afterSequence === 0 ? Array.from({ length: 100 }, (_, index) => ({ id: String(index), sequence: index + 1, tools: [], messages: [] })) : [];
    throw new Error(`不应调用 ${method}`);
  }) as Request;
  const records = await loadConversation(request, "thread");
  assert.equal(records.length, 101);
  assert.equal(records.at(-1)?.inputs.at(-1)?.content, "最后一页");
  assert.equal(records.at(-1)?.attempts.length, 100);
});

test("命令进度替换临时快照、保留于旧查询之后，最终结果清除预览且拒绝迟到进度", () => {
  const running = turn();
  const attempt: AttemptView = { id: "attempt", turnId: running.id, sequence: 1, inputThroughId: 1,
    status: "completed", error: null, createdAt: 1, finishedAt: 2, messages: [],
    tools: [{ id: "tool", outputIndex: 0, name: "shell", arguments: "{}", output: null, running: true }],
  };
  let records: TurnRecord[] = [{ turn: running, inputs: [], attempts: [attempt], previews: [] }];
  const progress = { event: "tool.progress" as const, seq: 1, threadId: "thread", turnId: "turn", attemptId: "attempt", toolId: "tool",
    output: "第一段", truncated: false, partialLine: false,
  };
  records = applyEvent(records, progress);
  records = applyEvent(records, { ...progress, seq: 2, output: "尾部", truncated: true, partialLine: true });
  records = mergeHistory(records, [{ turn: running, inputs: [], attempts: [attempt], previews: [] }]);
  assert.deepEqual(records[0]!.attempts[0]!.tools[0]!.preview, { output: "尾部", truncated: true, partialLine: true });
  for (const wrong of [{ threadId: "other" }, { turnId: "other" }, { attemptId: "other" }, { toolId: "other" }]) {
    assert.deepEqual(applyEvent(records, { ...progress, ...wrong }), records);
  }
  const finished = { ...attempt, tools: [{ ...attempt.tools[0]!, running: false, output: '{"status":"ok","data":{"output":"正式结果"}}' }] };
  records = applyEvent(records, { event: "attempt.updated", threadId: "thread", turnId: "turn", seq: 3, attempt: finished });
  assert.equal(records[0]!.attempts[0]!.tools[0]!.preview, undefined);
  assert.deepEqual(applyEvent(records, progress), records);
  const terminal = [{ ...records[0]!, turn: { ...running, status: "cancelled" as const }, attempts: [attempt] }];
  assert.deepEqual(applyEvent(terminal, progress), terminal);
});
