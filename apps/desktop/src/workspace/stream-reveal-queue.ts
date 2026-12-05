const slowInterval = 40;
const maxWait = 800;
const cadenceReset = 1_000;
const fadeDuration = 80;

// 最长等待、80ms 淡入和两帧提交余量。
export const streamCharacterLifetime = maxWait + fadeDuration + 32;
export const revealPendingAttribute = "data-reveal-pending";
export const revealSettledEvent = "tilot-reveal-settled";

/** 按近期到达量保持连续出字，积压过久时加快。 */
export class StreamRevealQueue {
  private readonly pending = new Map<HTMLSpanElement, number>();
  private frame: number | undefined;
  private lastFrame = 0;
  private nextAt = 0;
  private interval = slowInterval;
  private recentGap = 0;
  private recentSize = 1;
  private lastArrival: number | undefined;
  private incomingAt = 0;
  private incomingSize = 0;
  private reducedMotion: MediaQueryList | undefined;
  private scope: HTMLElement | null = null;
  private fadeEndsAt = 0;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly deferAutoClose: boolean;

  constructor(deferAutoClose = false) { this.deferAutoClose = deferAutoClose; }

  register = (node: HTMLSpanElement | null): (() => void) | undefined => {
    if (!node || node.hasAttribute("data-revealed")) return;
    this.reducedMotion ??= node.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (this.reducedMotion?.matches) {
      node.setAttribute("data-revealed", "");
      return;
    }
    const now = performance.now();
    if (!this.pending.size) {
      this.nextAt = Math.max(this.nextAt, now);
      if (this.deferAutoClose) {
        clearTimeout(this.settleTimer);
        this.scope = node.closest(".message-prose");
        this.scope?.setAttribute(revealPendingAttribute, "");
      }
    }
    if (!this.incomingSize) this.incomingAt = now;
    this.incomingSize++;
    this.pending.set(node, now);
    if (this.frame === undefined) {
      this.lastFrame = now;
      this.frame = requestAnimationFrame(this.reveal);
    }
    // Markdown 结构改变或消息卸载时，及时移除已不存在的字形。
    return () => {
      this.pending.delete(node);
      if (!this.pending.size && this.frame !== undefined) {
        cancelAnimationFrame(this.frame);
        this.frame = undefined;
        this.incomingSize = 0;
        this.finishAfterFade();
      }
    };
  };

  private finishAfterFade(): void {
    const scope = this.scope;
    if (!scope) return;
    this.settleTimer = setTimeout(() => {
      this.scope = null;
      scope.removeAttribute(revealPendingAttribute);
      // 收到最终快照时旧内容可能已经卸载，通知仍要到达外层。
      const document = scope.ownerDocument;
      document.dispatchEvent(new document.defaultView!.Event(revealSettledEvent));
    }, Math.max(0, this.fadeEndsAt - performance.now()));
  }

  private observeArrivals(): void {
    if (!this.incomingSize) return;
    const gap = this.lastArrival === undefined ? Infinity : this.incomingAt - this.lastArrival;
    if (gap >= cadenceReset) {
      // 首批缺少间隔样本。长批先按约 5ms 一字铺开，短批更容易逐字看清。
      this.recentGap = Math.min(600, Math.max(70, this.incomingSize * 5));
      this.recentSize = this.incomingSize;
      this.interval = Math.min(slowInterval, this.recentGap / this.recentSize);
    } else {
      this.recentGap += (gap - this.recentGap) * 0.35;
      this.recentSize += (this.incomingSize - this.recentSize) * 0.35;
    }
    this.lastArrival = this.incomingAt;
    this.incomingSize = 0;
  }

  private reveal = (now: number): void => {
    this.frame = undefined;
    if (!this.pending.size) return;
    this.observeArrivals();
    const oldest = this.pending.values().next().value!;
    const target = Math.max(1, Math.min(slowInterval, this.recentGap / this.recentSize,
      (maxWait - fadeDuration - (now - oldest)) / this.pending.size));
    const elapsed = Math.max(0, now - this.lastFrame);
    this.interval += (target - this.interval) * (1 - Math.exp(-elapsed / 24));
    this.lastFrame = now;
    for (const [node, queuedAt] of this.pending) {
      if (this.nextAt > now && now - queuedAt < maxWait) break;
      // 同一帧内到期的字沿用各自的进度，前一个字的淡入会稍早一些。
      const skip = Math.min(16, Math.max(0, now - this.nextAt));
      if (skip > 0) node.style.animationDelay = `-${skip}ms`;
      node.setAttribute("data-revealed", "");
      if (this.scope) this.fadeEndsAt = Math.max(this.fadeEndsAt, now + fadeDuration - skip);
      this.pending.delete(node);
      this.nextAt = Math.min(this.nextAt, now) + this.interval;
    }
    if (this.pending.size) this.frame = requestAnimationFrame(this.reveal);
    else this.finishAfterFade();
  };
}
