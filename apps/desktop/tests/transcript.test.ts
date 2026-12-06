import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import type { AttemptView, ToolView } from "@tilot/protocol";
import type { TurnRecord } from "../src/conversation.ts";
import { TooltipProvider } from "../src/components/ui/tooltip.tsx";
import { completedReasoningHeight } from "../src/workspace/reasoning-lines.ts";
import { listTranscriptBlocks, TurnMessages } from "../src/workspace/transcript.tsx";

function record(): TurnRecord {
  return {
    turn: { id: "turn", threadId: "thread", sequence: 1, permissionMode: "read-only", status: "running", createdAt: 1000, finishedAt: null, error: null },
    inputs: [{ id: 1, turnId: "turn", content: "原任务", createdAt: 1000 }], attempts: [], previews: [],
  };
}

function attempt(sequence: number, inputThroughId = 1): AttemptView {
  return { id: `attempt-${sequence}`, turnId: "turn", sequence, inputThroughId, status: "completed", error: null,
    createdAt: 1000, finishedAt: 2000, messages: [], tools: [] };
}

function tool(id: string): ToolView {
  return { id, outputIndex: 1, name: "read", arguments: '{"path":"file.ts"}', output: '{"status":"ok"}', running: false };
}

function render(current: TurnRecord): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TurnMessages, { record: current })));
}

function processStates(html: string): string[] {
  return [...html.matchAll(/<div\b[^>]*\bdata-process="[^"]+"[^>]*>/g)].map(([tag]) => {
    assert.match(tag, /data-state="(?:open|closed)"/);
    return tag.includes('data-state="open"') ? "open" : "closed";
  });
}

test("跨请求合并连续思考与工具，中间正文仅随整轮总开关收起", () => {
  const current = record();
  const first = attempt(1);
  first.messages = [{ itemId: "first", outputIndex: 0, parts: [{ kind: "reasoning", text: "第一次推理" }] }];
  first.tools = [tool("read-1")];
  const second = attempt(2);
  second.messages = [{ itemId: "second", outputIndex: 0, parts: [{ kind: "reasoning", text: "第二次推理" }] }];
  const third = attempt(3);
  third.messages = [{ itemId: "mixed", outputIndex: 0, parts: [
    { kind: "text", text: "文件已检查，继续验证。" }, { kind: "refusal", text: "需要保留的说明。" },
    { kind: "reasoning", text: "继续推理" },
  ] }];
  third.tools = [tool("read-2")];
  current.attempts = [first, second, third];
  current.previews = [{ itemId: "answer", parts: [{ kind: "text", text: "这是最终正文。" }], complete: false }];
  const blocks = listTranscriptBlocks(current);
  assert.deepEqual(blocks.map((block) => block.kind), ["input", "process", "message", "process", "message"]);
  const processes = blocks.filter((block) => block.kind === "process");
  assert.deepEqual(processes.map((block) => block.entries.map((entry) => entry.kind)), [["reasoning", "tool", "reasoning"], ["reasoning", "tool"]]);
  const body = blocks[2];
  assert.equal(body?.kind, "message");
  assert.equal(body.parts.length, 2);
  // 运行中和异常结束仍展示中间正文，成功后总开关默认收起全部过程。
  for (const status of ["running", "completed", "failed", "cancelled", "interrupted"] as const) {
    current.turn.status = status;
    const html = render(current);
    const text = html.replace(/<[^>]*>/g, "");
    if (status === "completed") {
      assert.deepEqual(processStates(html), []);
      assert.doesNotMatch(text, /文件已检查，继续验证。|需要保留的说明。/);
    } else {
      assert.deepEqual(processStates(html), ["closed", "closed"]);
      assert.match(text, /文件已检查，继续验证。/);
      assert.match(text, /需要保留的说明。/);
    }
    assert.match(text, /这是最终正文。/);
    assert.doesNotMatch(text, /第一次推理|第二次推理|继续推理/);
  }
});

test("用户补充消息分隔过程，只有当前块默认展开，轮次结束全部收起", () => {
  const current = record();
  const first = attempt(1);
  first.tools = [tool("read-1")];
  current.inputs.push({ id: 2, turnId: "turn", content: "补充要求", createdAt: 2000 });
  const second = attempt(2, 2);
  second.messages = [{ itemId: "reasoning", outputIndex: 0, parts: [{ kind: "reasoning", text: "补充后的推理", timing: { startedAt: 2100, durationMs: 1250 } }] }];
  second.tools = [tool("read-2")];
  current.attempts = [first, second];
  const blocks = listTranscriptBlocks(current);
  assert.deepEqual(blocks.map((block) => block.kind), ["input", "process", "input", "process"]);
  const html = render(current);
  assert.deepEqual(processStates(html), ["closed", "open"]);
  assert.match(html, /补充要求/);
  assert.match(html, /耗时 1.3s/);
  assert.match(html, /读取文件/);
  assert.doesNotMatch(html, /正在思考/);
  assert.match(html, /1 次思考 · 1 次工具调用/);
  current.turn.status = "cancelled";
  assert.deepEqual(processStates(render(current)), ["closed", "closed"]);
});

test("等待、流式思考、持久化和后续工具共用稳定过程标识，空正文不拆块", () => {
  const current = record();
  const waiting = listTranscriptBlocks(current).at(-1)!;
  assert.equal(waiting.kind, "process");
  assert.equal(waiting.entries.length, 0);
  current.previews = [{ itemId: "reasoning", parts: [{ kind: "reasoning", text: "开始推理" }, { kind: "text", text: "" }], complete: false }];
  const streamed = listTranscriptBlocks(current).at(-1)!;
  assert.equal(streamed.kind, "process");
  assert.equal(streamed.key, waiting.key);
  assert.equal(streamed.entries.length, 1);
  const first = attempt(1);
  first.messages = [{ itemId: "reasoning", outputIndex: 0, parts: current.previews[0]!.parts }];
  first.tools = [tool("read-1"), { ...tool("read-2"), outputIndex: 2 }];
  current.attempts = [first];
  current.previews = [];
  const saved = listTranscriptBlocks(current).at(-1)!;
  assert.equal(saved.kind, "process");
  assert.equal(saved.key, waiting.key);
  assert.deepEqual(saved.entries.map((entry) => entry.kind), ["reasoning", "tool", "tool"]);
});

test("流式思考在紧凑预览中也渲染 Markdown 和公式", () => {
  const current = record();
  const text = "较早的思考\n\n**最后一段** $x^2$";
  current.previews = [{ itemId: "reasoning", parts: [{ kind: "reasoning", text }], complete: false }];
  const html = render(current);
  assert.match(html, /max-h-36 overflow-hidden/);
  assert.match(html.match(/<strong>([\s\S]*?)<\/strong>/)?.[1]?.replace(/<[^>]*>/g, "") ?? "", /最后一段/);
  assert.match(html, /class="katex"/);
  assert.equal(current.previews[0]!.parts[0]!.text, text);
});

test("代码块写入下一行的半行时保留上一行的可见高度", () => {
  const { window } = new JSDOM('<main><div><pre><code>first\n</code></pre></div></main>');
  try {
    const prose = window.document.querySelector("main")!;
    const first = { width: 32, height: 18, top: 16, bottom: 34 };
    const second = { width: 16, height: 18, top: 37, bottom: 55 };
    Object.defineProperty(window.Range.prototype, "getClientRects", { value: function (this: Range) {
      return this.toString().endsWith("\n") ? [first] : [first, second];
    } });
    assert.equal(completedReasoningHeight(prose, "soft"), 34);
    prose.querySelector("code")!.append("half");
    assert.equal(completedReasoningHeight(prose, undefined), 34);
  } finally { window.close(); }
});

test("思考只显示完整的排版行，最后一行显示并滚动到位后收起", async (context) => {
  const { window: win } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const document = win.document;
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  let now = 1_000;
  let resizePreview: (() => void) | undefined;
  const globals = Object.entries({
    window: win, document, getComputedStyle: win.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      constructor(callback: () => void) { resizePreview = callback; }
      observe() {}
      disconnect() { resizePreview = undefined; }
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
  }).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    return { key, previous };
  });
  Object.defineProperty(win, "matchMedia", { value: () => ({ matches: false }) });
  Object.defineProperty(win.Element.prototype, "getAnimations", { value: () => [] });
  Object.defineProperty(win.Range.prototype, "getClientRects", { value: function (this: Range) {
    return Array.from({ length: Math.ceil(this.toString().length / 20) },
      (_, row) => ({ width: 200, height: 18, top: row * 21, bottom: row * 21 + 18 }));
  } });
  context.mock.method(performance, "now", () => now);
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root")!);
  context.after(async () => {
    await act(async () => root.unmount());
    win.close();
    for (const { key, previous } of globals) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const show = (record: TurnRecord) =>
    act(async () => root.render(createElement(TooltipProvider, null, createElement(TurnMessages, { record }))));
  const advance = (ms: number) => act(async () => {
    for (let end = now + ms; now < end;) {
      const step = Math.min(5, end - now);
      now += step;
      context.mock.timers.tick(step);
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(now));
    }
  });

  const current = record();
  const first = attempt(1);
  const initial = "字".repeat(10);
  const full = initial + "续".repeat(110);
  const thought = { itemId: "thought", outputIndex: 0, parts: [{ kind: "reasoning" as const, text: initial }] };
  await show({ ...current, attempts: [{ ...first, messages: [thought] }] });
  const prose = document.querySelector(".message-prose")!;
  const lines = prose.parentElement!;
  const preview = lines.parentElement!;
  const previewFrame = preview.parentElement!;
  const revealedHeight = () => Number.parseFloat(lines.style.getPropertyValue("--reasoning-lines-height"));
  Object.defineProperties(preview, {
    clientHeight: { value: 42 },
    scrollHeight: { get: () => Math.max(42, lines.hasAttribute("data-buffering") ? revealedHeight() : 126) },
  });
  resizePreview!();
  assert.ok(previewFrame.classList.contains("reasoning-preview"));
  assert.equal(previewFrame.hasAttribute("data-clipped-start"), false);
  assert.equal(previewFrame.hasAttribute("data-clipped-end"), false);
  const disclosure = prose.closest('[data-slot="collapsible-content"]')!.parentElement!;
  const process = document.querySelector("[data-process]")!;
  const turn = document.querySelector("[data-turn-process]")!;
  await advance(100);
  assert.equal(revealedHeight(), 0);
  assert.equal(preview.scrollTop, 0);
  for (const length of [21, 23]) {
    const wrapped = { ...thought, parts: [{ kind: "reasoning" as const, text: full.slice(0, length) }] };
    await show({ ...current, attempts: [{ ...first, messages: [wrapped] }] });
    await advance(100);
    assert.equal(revealedHeight(), 18);
    assert.equal(preview.scrollTop, 0);
  }
  assert.equal(prose.querySelectorAll(".stream-character").length, 0);

  const finished = { ...thought, parts: [{ kind: "reasoning" as const, text: full, timing: { startedAt: 1000, durationMs: 500 } }] };
  const running = { ...tool("shell"), name: "shell", arguments: '{"command":"npm test"}', running: true, output: null };
  await show({ ...current, attempts: [{ ...first, messages: [finished], tools: [running] }] });
  assert.equal(disclosure.getAttribute("data-state"), "open");
  assert.match(disclosure.querySelector("button")!.textContent!, /^思考/);
  assert.match(process.querySelector(":scope > button")!.textContent!, /执行命令/);
  assert.ok(process.querySelector(':scope > button .lucide-loader-circle'));
  assert.match(process.querySelector('[aria-label="工具输入"]')!.textContent!, /npm test/);
  assert.equal(lines.hasAttribute("data-buffering"), false);
  assert.equal(prose.textContent, full);
  resizePreview!();
  assert.equal(preview.scrollTop, 0);
  assert.equal(previewFrame.hasAttribute("data-clipped-start"), false);
  assert.equal(previewFrame.hasAttribute("data-clipped-end"), true);

  const answer = { itemId: "answer", outputIndex: 2, parts: [{ kind: "text" as const, text: "这是最终正文" }] };
  await show({ ...current, turn: { ...current.turn, status: "completed", finishedAt: 1510 },
    attempts: [{ ...first, messages: [finished, answer], tools: [{ ...running, running: false, output: '{"status":"ok"}' }] }] });
  assert.match(turn.textContent!, /这是最终正文/);
  const layers = [disclosure, process, turn];
  assert.ok(layers.every((layer) => layer.getAttribute("data-state") === "open"));
  await advance(50);
  assert.ok(preview.scrollTop > 0 && preview.scrollTop < 84);
  assert.ok(layers.every((layer) => layer.getAttribute("data-state") === "open"));
  await advance(220);
  assert.ok(layers.every((layer) => layer.getAttribute("data-state") === "closed"));
});

test("标题按单块运行状态切换，所有工具即使尚未执行也算命令", () => {
  for (const name of ["read", "write", "edit", "shell", "ls", "find", "grep", "web_fetch"]) {
    const current = record();
    const first = attempt(1);
    first.tools = [{ ...tool("unstarted"), name, startedAt: null, durationMs: null, output: '{"status":"not_executed"}' }];
    current.attempts = [first];
    assert.match(render(current), /未执行/);
    current.previews = [{ itemId: "mixed", parts: [{ kind: "text", text: "继续下一步" }, { kind: "reasoning", text: "再想一想" }], complete: false }];
    const during = render(current);
    assert.match(during, /已运行命令/);
    assert.match(during, /正在思考/);
    assert.match(during, /1 次工具调用/);
    assert.doesNotMatch(during, /次思考/);
    // 异常结束时总开关默认展开，仍能检查各过程块的结束文案。
    current.turn.status = "cancelled";
    const ended = render(current);
    assert.match(ended, /已运行命令/);
    assert.match(ended, /已完成思考/);
    assert.doesNotMatch(ended, /正在思考/);
  }
});

test("外层过程复用实际运行中的工具动作和命令，扫光覆盖命令但排除耗时", () => {
  const current = record();
  const first = attempt(1);
  first.tools = [
    { ...tool("shell"), name: "shell", arguments: '{"command":"node query.mjs"}', running: true, output: null, startedAt: Date.now() },
    { ...tool("read"), outputIndex: 2, output: null },
  ];
  current.attempts = [first];
  const html = render(current);
  assert.match(html, /耗时/);
  assert.equal([...html.matchAll(/lucide-loader-circle\b/g)].length, 2);
  const bands = [...html.matchAll(/class="shimmer-band">([\s\S]*?)<\/code>/g)];
  assert.equal(bands.length, 3);
  for (const band of bands.slice(0, 2)) {
    assert.match(band[1]!, /执行命令[\s\S]*node query\.mjs/);
    assert.doesNotMatch(band[1]!, /耗时|次工具调用/);
  }
  assert.doesNotMatch(html, /正在思考/);
});

test("外层保留快速完成的动作，图标、标题和摘要与工具行一致", () => {
  const current = record();
  const first = attempt(1);
  current.attempts = [first];
  const cases: { updates: Partial<ToolView>; label: string; detail: string; icon: string }[] = [
    { updates: { name: "edit", output: null, inputPending: true }, label: "正在编辑", detail: "file.ts", icon: "loader-circle" },
    { updates: { name: "edit" }, label: "已编辑", detail: "file.ts", icon: "file-text" },
    { updates: { name: "write" }, label: "已编辑", detail: "file.ts", icon: "file-text" },
    { updates: { name: "view_image", arguments: '{"path":"preview.png"}' }, label: "查看图片", detail: "preview.png", icon: "file-text" },
    { updates: { name: "read" }, label: "读取文件", detail: "file.ts", icon: "file-text" },
    { updates: { name: "shell", arguments: '{"command":"node query.mjs"}' }, label: "执行命令", detail: "node query.mjs", icon: "terminal" },
    { updates: { name: "grep", arguments: '{"pattern":"pattern"}' }, label: "搜索代码", detail: "pattern", icon: "search" },
    { updates: { name: "web_search", hosted: true, arguments: '{"queries":["搜索主题"]}' }, label: "联网搜索", detail: "搜索主题", icon: "search" },
    { updates: { name: "mcp__demo__lookup", arguments: "{}" }, label: "mcp__demo__lookup", detail: "MCP", icon: "terminal" },
  ];
  for (const { updates, label, detail, icon } of cases) {
    first.tools = [{ ...tool("operation"), ...updates }];
    const html = render(current);
    const titles = [...html.matchAll(/class="shimmer-text"[^>]*><span class="shimmer-words"><span class="shrink-0">([^<]+)<\/span><code[^>]*>([^<]+)<\/code>/g)];
    assert.deepEqual(titles.map(([, action, summary]) => [action, summary]), [[label, detail], [label, detail]]);
    const icons = [...html.split('data-process="')[1]!.matchAll(/<button\b[^>]*><svg\b[^>]*class="lucide lucide-([a-z-]+)/g)];
    assert.deepEqual(icons.map(([, name]) => name), [icon, icon]);
    assert.doesNotMatch(html, /正在思考/);
  }

  current.previews = [{ itemId: "next-thought", parts: [{ kind: "reasoning", text: "检查工具结果" }], complete: false }];
  const html = render(current);
  assert.match(html.split('data-process="')[1]!.split("</button>")[0]!, /正在思考/);
});

test("整轮总开关覆盖全部中间正文和过程块，保留补充输入及最终结果", () => {
  const current = record();
  const first = attempt(1);
  first.messages = [{ itemId: "first", outputIndex: 0, parts: [
    { kind: "reasoning", text: "第一段思考" }, { kind: "text", text: "第一段中间输出" },
  ] }];
  first.tools = [tool("read-1")];
  const second = attempt(2, 2);
  second.messages = [{ itemId: "second", outputIndex: 0, parts: [
    { kind: "reasoning", text: "第二段思考" }, { kind: "text", text: "第二段中间输出" },
  ] }];
  second.tools = [tool("read-2")];
  current.inputs.push({ id: 2, turnId: "turn", content: "用户补充要求", createdAt: 2000 });
  current.attempts = [first, second];
  current.previews = [{ itemId: "answer", parts: [{ kind: "text", text: "最终任务结果" }], complete: true }];
  for (const status of ["running", "failed", "cancelled", "interrupted"] as const) {
    current.turn.status = status;
    const html = render(current);
    assert.match(html, /data-state="open"[^>]*data-turn-process="turn"/);
    // 用户补充消息两侧各是一段整体动画，而不是每个过程块分别动画。
    const controlled = html.match(/aria-controls="([^"]+)"/)![1]!.split(" ");
    assert.equal(controlled.length, 2);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
    assert.equal(new Set(ids).size, ids.length);
    for (const [, controls] of html.matchAll(/aria-controls="([^"]+)"/g)) {
      for (const id of controls!.split(" ")) assert.ok(ids.includes(id));
    }
    assert.match(html, /第一段中间输出/);
    assert.match(html, /第二段中间输出/);
    assert.match(html.replace(/<[^>]*>/g, ""), /最终任务结果/);
  }
  current.turn = { ...current.turn, status: "completed", finishedAt: 9000 };
  const ended = render(current);
  assert.match(ended, /data-state="closed"[^>]*data-turn-process="turn"/);
  assert.match(ended, /用时 8.0s/);
  assert.doesNotMatch(ended, /第一段中间输出|第二段中间输出/);
  assert.match(ended, /原任务/);
  assert.match(ended, /用户补充要求/);
  assert.match(ended, /最终任务结果/);
  assert.equal((ended.match(/aria-label="复制消息"/g) ?? []).length, 3);
  assert.equal((ended.match(/aria-label="本轮模型请求统计"/g) ?? []).length, 1);
});

test("没有补充消息时，全部中间正文及过程块共用一个整体动画容器", () => {
  const current = record();
  current.attempts = [1, 2].map((sequence) => ({ ...attempt(sequence),
    messages: [{ itemId: `message-${sequence}`, outputIndex: 0, parts: [
      { kind: "reasoning", text: `第 ${sequence} 段思考` }, { kind: "text", text: `第 ${sequence} 段中间正文` },
    ] }], tools: [tool(`read-${sequence}`)],
  }));
  current.previews = [{ itemId: "answer", parts: [{ kind: "text", text: "最终结果" }], complete: true }];
  const html = render(current);
  const controlled = html.match(/aria-controls="([^"]+)"/)![1]!.split(" ");
  assert.equal(controlled.length, 1);
  assert.match(html, /第 1 段中间正文/);
  assert.match(html, /第 2 段中间正文/);
  current.turn = { ...current.turn, status: "completed", finishedAt: 9000 };
  const ended = render(current);
  assert.doesNotMatch(ended, /中间正文/);
  assert.match(ended, /最终结果/);
});

test("只有思考的过程块不显示次数，运行时和结束后都保持简洁标题", () => {
  const current = record();
  current.attempts = [1, 2].map((sequence) => ({ ...attempt(sequence), messages: [
    { itemId: `thought-${sequence}`, outputIndex: 0, parts: [{ kind: "reasoning", text: "推理内容" }] },
  ] }));
  const running = render(current);
  assert.match(running, /正在思考/);
  assert.doesNotMatch(running, /次思考|次工具调用/);
  current.turn.status = "completed";
  const ended = render(current);
  assert.match(ended, /已完成思考/);
  assert.doesNotMatch(ended, /次思考|次工具调用/);
});

test("纯过程轮次不显示复制和用量操作，用户消息和正文操作分别保留", () => {
  const current = record();
  const first = attempt(1);
  first.messages = [{ itemId: "thought", outputIndex: 0, parts: [{ kind: "reasoning", text: "检查问题" }] }];
  first.tools = [{ ...tool("failed"), output: '{"status":"error","error":"失败"}' }];
  current.attempts = [first];
  current.turn.status = "completed";
  const processOnly = render(current);
  assert.equal((processOnly.match(/aria-label="复制消息"/g) ?? []).length, 1);
  assert.doesNotMatch(processOnly, /aria-label="本轮模型请求统计"|曾有.*失败/);
  current.previews = [{ itemId: "body", parts: [{ kind: "text", text: "正文回复" }], complete: true }];
  const withBody = render(current);
  assert.equal((withBody.match(/aria-label="复制消息"/g) ?? []).length, 2);
  assert.equal((withBody.match(/aria-label="本轮模型请求统计"/g) ?? []).length, 1);
});
