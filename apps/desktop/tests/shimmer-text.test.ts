import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { JSDOM } from "jsdom";
import { ShimmerText } from "../src/workspace/shimmer-text.tsx";
import { TurnMessages } from "../src/workspace/transcript.tsx";
import type { TurnRecord } from "../src/conversation.ts";

test("标题和工具摘要随首轮扫光连续显露，摘要更新不重播", async (context) => {
  const { window: win } = new JSDOM('<style>.shimmer-text { --shimmer-travel: 80%; }</style><div id="root"></div>', { pretendToBeVisual: true });
  const globals = Object.entries({ window: win, document: win.document, getComputedStyle: win.getComputedStyle,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame, IS_REACT_ACT_ENVIRONMENT: true }).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    return { key, previous };
  });
  Object.defineProperty(win, "matchMedia", { value: () => ({ matches: false }) });
  Object.defineProperty(win.HTMLElement.prototype, "getAnimations", { value: () => [{ startTime: 60, effect: {
    getComputedTiming: () => ({ duration: 3200 }),
    getKeyframes: () => [{ computedOffset: 0 }, { computedOffset: 0.375 }, { computedOffset: 1 }],
  } }] });
  const reveals: { frames: Keyframe[]; duration: number; startTime: number | null; cancel(): void }[] = [];
  Object.defineProperty(win.HTMLElement.prototype, "animate", { value(frames: Keyframe[], { duration }: { duration: number }) {
    const reveal = { frames, duration, startTime: null, cancel() {} };
    reveals.push(reveal);
    return reveal;
  } });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(win.document.getElementById("root")!);
  context.after(async () => {
    await act(async () => root.unmount());
    win.close();
    for (const { key, previous } of globals) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  await act(async () => root.render(createElement(ShimmerText, { active: true, reveal: true, detail: "e\u0301🚄", children: "执行" })));
  const band = win.document.querySelector(".shimmer-band");
  assert.equal(band?.textContent, "执行e\u0301🚄");
  const first = reveals[0]!;
  assert.equal(first.duration, 1200);
  assert.equal(first.startTime, 60);
  assert.deepEqual(first.frames.map((frame) => Math.round(frame.offset! * first.duration)), [0, 225, 975, 1200]);
  assert.equal(first.frames[1]!.easing, "linear");
  assert.deepEqual(first.frames.map((frame) => frame.clipPath), ["inset(0 100% 0 0)", "inset(0 100% 0 0)", "inset(0 0% 0 0)", "inset(0 0% 0 0)"]);
  await act(async () => root.render(createElement(ShimmerText, { active: true, reveal: false, detail: "node query.mjs", children: "执行" })));
  assert.equal(reveals.length, 1);
  assert.equal(win.document.querySelector(".shimmer-band"), band);
  assert.equal(band?.textContent, "执行node query.mjs");

  await act(async () => root.render(createElement(ShimmerText, { key: "reasoning", active: true, reveal: true, children: "正在思考" })));
  const title = reveals[1]!;
  assert.equal(title.startTime, 60);
  assert.deepEqual(title.frames, first.frames);

  const record: TurnRecord = {
    turn: { id: "turn", threadId: "thread", sequence: 1, permissionMode: "workspace-write", status: "running", createdAt: 1, finishedAt: null, error: null },
    inputs: [], previews: [], attempts: [],
  };
  const attempt = { id: "attempt", turnId: "turn", sequence: 1, inputThroughId: 1, status: "running" as const,
    error: null, createdAt: 1, finishedAt: null, messages: [] };
  await act(async () => root.render(createElement(TurnMessages, { record })));
  const editing = { outputIndex: 0, name: "write", arguments: '{"path":"index.html"}', running: false };
  const withTool: TurnRecord = { ...record, attempts: [{ ...attempt, tools: [{ ...editing, id: "pending", output: null, inputPending: true }] }] };
  await act(async () => root.render(createElement(TurnMessages, { record: withTool })));
  const editingLabels = win.document.querySelectorAll('button .shimmer-text[data-sweeping] > .shimmer-words');
  assert.deepEqual([...editingLabels].map((label) => label.textContent), ["正在编辑index.html", "正在编辑index.html"]);
  assert.equal(reveals.length, 2);

  const saved = { ...editing, id: "saved", output: '{"status":"ok"}' };
  await act(async () => root.render(createElement(TurnMessages, { record: { ...record, attempts: [{ ...attempt, tools: [saved] }] } })));
  assert.equal(win.document.body.textContent?.includes("正在编辑"), false);
  assert.equal(win.document.querySelectorAll("button .shimmer-text").length, 2);
  assert.match(win.document.body.textContent!, /已编辑index\.html/);
});
