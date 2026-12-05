import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { MessageMarkdown, webURL } from "../src/workspace/markdown.tsx";
import { markdownBlockStarts, normalizeMathDelimiters } from "../src/workspace/math.ts";

// 检查流式未闭合围栏及完整代码、表格和任务列表的真实组件输出。
test("Markdown 保留代码缩进并支持未闭合代码块、表格和任务列表", () => {
  const partial = renderToStaticMarkup(createElement(MessageMarkdown, { text: "```ts\n  const answer = 42;" }));
  assert.match(partial, /<pre><code class="language-ts">  const answer = 42;/);
  assert.match(partial, /复制代码/);
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text: "## 标题\n\n- [x] 完成\n\n| 名称 | 状态 |\n| --- | --- |\n| Tilot | 已连接 |" }));
  assert.match(html, /<h2>标题<\/h2>/);
  assert.match(html, /type="checkbox"[^>]*disabled/);
  assert.match(html, /<table>/);
});

// 独立渲染 Markdown 时保留图片说明，图片加载由应用的预览组件负责。
test("Markdown 拒绝可执行内容与非网页链接，独立渲染时保留图片说明", () => {
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text: '<script>alert(1)</script>\n\n[脚本](javascript:alert%281%29) [文件](file:///C:/secret) [网页](https://example.com)\n\n![说明](https://example.com/tracker.png)' }));
  assert.doesNotMatch(html, /<script|<img|src=|href="(?:javascript|file):/);
  assert.match(html, /href="https:\/\/example.com"/);
  assert.match(html, /\[图片：说明\]/);
  for (const url of ["/relative", "//example.com", "mailto:user@example.com", "data:text/html,test"]) assert.equal(webURL(url), "");
});

test("流式 Markdown 保留表格与组合字符", () => {
  const text = "你好 world\n\n| 名称 | 状态 |\n| --- | --- |\n| Tilot | 已连接 e\u0301 👩‍💻 |";
  const streaming = renderToStaticMarkup(createElement(MessageMarkdown, { text, streaming: true }));
  const { window } = new JSDOM(streaming);
  try {
    const values = [...window.document.querySelectorAll("td")].map((cell) => cell.textContent);
    assert.deepEqual(values, ["Tilot", "已连接 e\u0301 👩‍💻"]);
  } finally { window.close(); }
});

test("流式正文逐字淡入，后续增量和新段落保留未播完的字形", async (context) => {
  const { window: win } = new JSDOM('<div id="root"></div>');
  let now = 1_000;
  let frame: FrameRequestCallback | undefined;
  const browser = { window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (callback: FrameRequestCallback) => { frame = callback; return 1; },
    cancelAnimationFrame: () => { frame = undefined; },
  };
  const globals = Object.entries(browser).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    return { key, previous };
  });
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
  const render = (text: string, streaming = true, key = "message") =>
    act(async () => root.render(createElement(MessageMarkdown, { text, streaming, key })));

  context.mock.method(performance, "now", () => now);
  function advance(ms: number): void {
    for (let end = now + ms; now < end;) {
      now = Math.min(now + 5, end);
      const callback = frame;
      frame = undefined;
      callback?.(now);
    }
  }
  await render("已有", false);
  await render("已有新字");
  const letters = () => [...win.document.querySelectorAll<HTMLElement>(".stream-character")];
  const firstBatch = letters();
  assert.deepEqual(firstBatch.map((letter) => letter.textContent), ["新", "字"]);
  advance(5);
  assert.deepEqual(firstBatch.map((letter) => letter.hasAttribute("data-revealed")), [true, false]);
  advance(10);
  await render("已有新字 **重点** 再次");
  assert.equal(letters().map((letter) => letter.textContent).join(""), "新字重点再次");
  assert.equal(letters()[0], firstBatch[0]);
  assert.ok(letters().slice(1).every((letter) => !letter.hasAttribute("data-revealed")));
  advance(30);
  assert.ok(firstBatch[1]!.hasAttribute("data-revealed"));
  await render("已有新字 **重点** 再次追加");
  assert.equal(win.document.querySelector(".message-prose")?.textContent, "已有新字 重点 再次追加");

  advance(10);
  const beforeNewParagraph = letters().at(-1);
  const final = "已有新字 **重点** 再次追加\n\n下一段\n";
  await render(final);
  assert.ok(letters().includes(beforeNewParagraph!));
  advance(180);
  assert.ok(letters().every((letter) => letter.hasAttribute("data-revealed")));

  const burst = "追加大量文字".repeat(50);
  await render(final + burst, false);
  const burstParts = letters().slice(-burst.length);
  assert.deepEqual(burstParts.map((part) => part.textContent), [...burst]);
  assert.ok(burstParts.some((part) => !part.hasAttribute("data-revealed")));
  advance(850);
  assert.ok(burstParts.every((part) => part.hasAttribute("data-revealed")));
  assert.equal(frame, undefined);

  const firstBurst = "字".repeat(100);
  await render(firstBurst, true, "sparse-batches");
  const shown = () => letters().filter((letter) => letter.hasAttribute("data-revealed")).length;
  assert.equal(letters().length, 100);
  advance(250);
  assert.ok(shown() >= 45 && shown() <= 55);
  advance(250);
  assert.equal(shown(), 100);
  await render(firstBurst + "续".repeat(100), true, "sparse-batches");
  advance(250);
  assert.ok(shown() >= 145 && shown() <= 155);
  advance(250);
  assert.equal(shown(), 200);
});

test("逐字动画只包装少量新字，保留 Markdown、完整字形和公式", () => {
  const text = `${"旧内容".repeat(350)}\n\n${"最新".repeat(110)} **新的 e\u0301🚄** $x^2$`;
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text, streaming: true }));
  const { window } = new JSDOM(html);
  try {
    const letters = [...window.document.querySelectorAll(".stream-character")];
    assert.ok(letters.length <= 192);
    assert.ok(letters.every((letter) => !letter.textContent?.includes("旧")));
    assert.deepEqual(letters.slice(-2).map((letter) => letter.textContent), ["e\u0301", "🚄"]);
    assert.equal(window.document.querySelector("strong")?.textContent, "新的 e\u0301🚄");
    assert.ok(window.document.querySelector(".katex math"));
    assert.equal(window.document.querySelector(".katex .stream-character"), null);
  } finally { window.close(); }
});

test("流式分块保留列表、未闭合代码和跨段公式的上下文", () => {
  assert.deepEqual(markdownBlockStarts("第一段\n\n第二段"), []);
  const code = "已完成\n\n```ts\nconst x = 1;\n\nconst y = 2;";
  assert.deepEqual(markdownBlockStarts(code), [code.indexOf("```")]);
  const list = "- 一\n\n- 二\n\n  后续段落\n\n外部段落\n";
  assert.deepEqual(markdownBlockStarts(list), [list.indexOf("外部段落")]);
  const formula = "已完成\n\n\\[\nx^2 + y^2\n\nz^2\n\\]\n\n继续\n";
  assert.deepEqual(markdownBlockStarts(formula), [formula.indexOf("\\["), formula.indexOf("继续")]);
  const reference = "前面的 [链接][ref]\n\n第二段\n\n[ref]: https://example.com\n";
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text: reference, streaming: true }));
  const { window } = new JSDOM(html);
  try { assert.equal(window.document.querySelector('a[href="https://example.com"]')?.textContent, "链接"); }
  finally { window.close(); }
});

// 截图中的反斜杠分隔符必须在 Markdown 吞掉转义前识别，求和上下标交给 KaTeX。
test("截图中的行内及独立求和公式渲染为数学内容，兼容美元分隔符", () => {
  const text = "先看 \\(\\sum d\\)。\n\n对于原串 \\(s\\)，如果 \\(s_i\\ne s_{i+1}\\)，变化被包含在 \\(i(n-i)\\) 个子串中。\n\n所以：\n\n\\[\n\\sum d=\\sum_{i=1}^{n-1}[s_i\\ne s_{i+1}]\\cdot i(n-i)\n\\]\n\n再看 \\(\\sum(d\\bmod 2)\\)。";
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text }));
  assert.equal((html.match(/class="katex"/g) ?? []).length, 6);
  assert.equal((html.match(/class="katex-display"/g) ?? []).length, 1);
  assert.match(html, /<math xmlns="http:\/\/www.w3.org\/1998\/Math\/MathML"/);
  assert.match(html, /<munderover><mo>∑<\/mo>/);
  assert.doesNotMatch(html, /katex-error/);
  const dollars = renderToStaticMarkup(createElement(MessageMarkdown, { text: "$x_i^2+\\frac{1}{2}$\n\n$$\n\\sqrt{n}+\\sum_{i=1}^{n}i\n$$" }));
  assert.equal((dollars.match(/class="katex"/g) ?? []).length, 2);
  assert.match(dollars, /class="katex-display"/);
  assert.doesNotMatch(dollars, /katex-error/);
});

// 普通代码仍可复制原文，已有公式内的括号与链接地址不参与二次转换。
test("公式识别不改写行内代码、代码围栏、链接或已有公式", () => {
  const text = "行内 `\\(x\\) $y$`"
    + "\n\n~~~latex\n\\[\\sum i\\]\n$x$\n~~~\n\n[网页](https://example.com/\\(literal\\))\n\n正文 \\(x+1\\)";
  const normalized = normalizeMathDelimiters(text);
  assert.ok(normalized.includes("\\(x\\) $y$"));
  assert.ok(normalized.includes("\\[\\sum i\\]\n$x$"));
  assert.ok(normalized.includes("https://example.com/\\(literal\\)"));
  assert.equal(normalizeMathDelimiters("$\\text{\\(literal\\)}$"), "$\\text{\\(literal\\)}$");
  assert.equal(normalizeMathDelimiters("\\\\(literal\\\\)"), "\\\\(literal\\\\)");
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text }));
  assert.equal((html.match(/class="katex"/g) ?? []).length, 1);
  assert.match(html, /<code class="language-latex">/);
  assert.ok(html.includes("\\[\\sum i\\]"));
  assert.match(html, /复制代码/);
});

// 引用和列表中的公式沿用原层级；LaTeX 内的美元字符不能关闭 Markdown 数学区域。
test("公式保留引用及列表层级，也可显示正文中的美元字符", () => {
  const text = "> \\[\n> x^2+1\n> \\]\n\n- 推导：\n\n  \\[\n  y=\\frac{1}{2}\n  \\]\n\n\\(\\text{price \\$5}\\)";
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text }));
  assert.match(html, /<blockquote>\s*<span class="katex-display"/);
  assert.match(html, /<li>[\s\S]*class="katex-display"[\s\S]*<\/li>/);
  assert.equal((html.match(/class="katex"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /katex-error/);
});

// 流式未完成或错误公式不让整条消息崩溃，渐变不得拆开数学字形与无障碍标记。
test("流式及无效公式可继续阅读，数学内容不插入渐变 span", () => {
  const partial = renderToStaticMarkup(createElement(MessageMarkdown, { text: "正在生成 \\(\\frac{1}{", streaming: true }));
  assert.match(partial.replace(/<[^>]*>/g, ""), /正在生成/);
  const broken = renderToStaticMarkup(createElement(MessageMarkdown, { text: "\\(\\frac{1}{\\) 后续文字 $x+1$" }));
  assert.match(broken, /katex-error/);
  assert.match(broken, /后续文字/);
  assert.match(broken, /class="katex"/);
  const streamed = renderToStaticMarkup(createElement(MessageMarkdown, { text: "先看 \\(\\sum d\\)", streaming: true }));
  assert.match(streamed, /class="katex"/);
  assert.doesNotMatch(streamed, /stream-tail/);
});

// 数学命令仍不能请求远程图片、注入 HTML 或创建脚本与本地文件链接。
test("LaTeX 渲染不开放远程资源或可执行内容", () => {
  const text = "$\\includegraphics{https://example.com/tracker.png}$\n\n$\\href{javascript:alert(1)}{点击}$\n\n$\\href{file:///C:/secret}{文件}$\n\n$\\htmlClass{injected}{内容}$";
  const html = renderToStaticMarkup(createElement(MessageMarkdown, { text }));
  assert.doesNotMatch(html, /<img|<script|class="injected"|href="(?:javascript|file):/);
});
