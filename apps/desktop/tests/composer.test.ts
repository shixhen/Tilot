import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import type { Request } from "../src/client.ts";
import type { WorkspaceState } from "../src/hooks/use-workspace.ts";
import { ImageDrafts } from "../src/image-drafts.ts";

test("斜杠菜单点击或回车直接压缩，关闭菜单保留草稿", async () => {
  const { window: win } = new JSDOM('<button id="outside">外部</button><div id="root"></div>', { url: "http://localhost" });
  for (const key of ["window", "document", "HTMLElement", "Node", "HTMLTextAreaElement"] as const) {
    Object.defineProperty(globalThis, key, { value: key === "window" ? win : win[key], configurable: true });
  }
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
  const { createRoot } = await import("react-dom/client");
  const { Composer } = await import("../src/workspace/composer.tsx");
  const drafts = new ImageDrafts((async () => { throw new Error("无需调用本地服务"); }) as Request, win.localStorage);
  let compactions = 0;
  let messages = 0;
  const state = {
    drafts, draftKey: "thread", canSubmit: true, busy: false, running: null, permissionMode: "read-only", projectPath: null,
    chat: { connected: true, records: [{}], queue: { messages: [], paused: false, busy: false }, approvals: [], question: null },
    editDraft: (value: string) => drafts.edit("thread", value),
    compactDraft: () => { compactions++; drafts.edit("thread", ""); },
    submit: (event: Event) => { event.preventDefault(); messages++; },
  } as unknown as WorkspaceState;
  const root = createRoot(win.document.getElementById("root")!);
  try {
    await act(async () => root.render(createElement(Composer, { state })));
    const editor = win.document.querySelector("textarea")!;
    const commandButton = () => win.document.querySelector<HTMLButtonElement>('[aria-label="斜杠命令"] button');
    const type = async (value: string) => act(async () => {
      editor.focus();
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(editor, value);
      editor.dispatchEvent(new win.Event("input", { bubbles: true }));
    });
    const key = async (value: string) => act(async () => {
      editor.dispatchEvent(new win.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
    });

    await type("/");
    assert.equal(win.document.activeElement, editor);
    assert.equal(commandButton()?.disabled, false);
    await act(async () => commandButton()!.click());
    assert.equal(compactions, 1);
    assert.equal(messages, 0);
    assert.equal(commandButton(), null);

    await type("/co");
    await key("Escape");
    assert.equal(commandButton(), null);
    assert.equal(editor.value, "/co");
    await type("/com");
    await key("Enter");
    assert.equal(compactions, 2);
    assert.equal(messages, 0);

    await type("/");
    await act(async () => win.document.querySelector<HTMLButtonElement>("#outside")!.focus());
    assert.equal(commandButton(), null);
    await type("看看 /compact");
    assert.equal(commandButton(), null);
    await key("Enter");
    assert.equal(messages, 1);

    state.chat.records = [];
    await type("/");
    assert.equal(commandButton()?.disabled, true);
    await key("Enter");
    assert.equal(compactions, 2);
    assert.equal(messages, 1);
  } finally {
    await act(async () => root.unmount());
    win.close();
  }
});
