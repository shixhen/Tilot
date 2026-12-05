import type { ToolView } from "@tilot/protocol";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";

/** 只读取顶层 path，跳过可能很长的文件内容和嵌套编辑参数。 */
class ArgumentPath {
  private depth = 0;
  private inString = false;
  private escaped = false;
  private key = false;
  private pathValue = false;
  private captured: string | undefined;

  push(delta: string): string | undefined {
    for (const character of delta) {
      if (this.inString) {
        if (this.captured !== undefined) this.captured += character;
        if (this.escaped) { this.escaped = false; continue; }
        if (character === "\\") { this.escaped = true; continue; }
        if (character !== '"') continue;
        this.inString = false;
        if (this.captured === undefined) continue;
        const token = this.captured;
        this.captured = undefined;
        let value: string;
        try { value = JSON.parse(token) as string; } catch { value = ""; }
        if (!this.key) return value || undefined;
        this.key = false;
        this.pathValue = value === "path";
      } else if (character === '"') {
        this.inString = true;
        if (this.depth === 1 && (this.key || this.pathValue)) this.captured = '"';
      } else if (character === "{" || character === "[") {
        this.depth++;
        this.key = this.depth === 1 && character === "{";
        this.pathValue = false;
      } else if (character === "}" || character === "]") {
        this.depth--;
      } else if (character === "," && this.depth === 1) {
        this.key = true;
        this.pathValue = false;
      }
    }
  }
}

/** 临时编辑卡片只保存路径，在参数生成完成后继续显示，直到正式工具状态接替。 */
export class FileEditPreviews {
  private readonly pending = new Map<number, { tool: ToolView; reader: ArgumentPath }>();

  apply(tools: ToolView[]): void {
    for (const { tool } of this.pending.values()) {
      const index = tools.findIndex((saved) => saved.outputIndex === tool.outputIndex);
      // 输出项可能已落库，模型响应结束前继续用同一位置展示预览。
      if (index === -1) tools.push(tool);
      else tools[index] = { ...tool, id: tools[index]!.id };
    }
  }

  update(event: ResponseStreamEvent): boolean {
    switch (event.type) {
      case "response.created": case "response.completed": case "response.failed": case "response.incomplete": case "error":
        this.pending.clear();
        return false;
      case "response.output_item.added": {
        const { item } = event;
        if (item.type !== "function_call" || (item.name !== "write" && item.name !== "edit")) return false;
        const reader = new ArgumentPath();
        const path = reader.push(item.arguments ?? "");
        const tool: ToolView = { id: item.id!, outputIndex: event.output_index, name: item.name,
          arguments: path ? JSON.stringify({ path }) : "{}", output: null, running: false, inputPending: true };
        this.pending.set(event.output_index, { tool, reader });
        return true;
      }
      case "response.function_call_arguments.delta": case "response.function_call_arguments.done": {
        const pending = this.pending.get(event.output_index);
        if (!pending) return false;
        const path = event.type === "response.function_call_arguments.done" ? new ArgumentPath().push(event.arguments)
          : pending.tool.arguments === "{}" ? pending.reader.push(event.delta) : undefined;
        if (!path) return false;
        const args = JSON.stringify({ path });
        if (args === pending.tool.arguments) return false;
        pending.tool = { ...pending.tool, arguments: args };
        return true;
      }
      default: return false;
    }
  }
}
