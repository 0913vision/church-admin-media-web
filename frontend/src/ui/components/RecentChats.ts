import { el } from "../../util/dom.js";
import { icon } from "../icons.js";
import { lastOf, lineOf, toConfirm, unconfirmed, whenOf } from "../../util/chat.js";
import type { ChatThread } from "../../protocol.js";

export interface RecentChatsOptions {
  onConfirm: (device: string, upTo: string) => void;
  /** Takes it off the dashboard and nothing else: it stays unconfirmed in the chat tab. */
  onDismiss: (device: string, upTo: string) => void;
  onOpen: (device: string) => void;
}

/** Rows drawn when everything is confirmed; one still waiting is always drawn. */
const MAX_ROWS = 5;

/** The dashboard's chats: the last thing said in each, until a person takes it off. */
export class RecentChats {
  readonly el: HTMLElement;
  private readonly count = el("span", { class: "unread is-hidden" });
  private readonly rows = el("div", { class: "rc__b" });
  private threads: ChatThread[] = [];
  private today = "";

  constructor(private readonly options: RecentChatsOptions, goto: HTMLElement) {
    this.el = el("div", { class: "rc" }, [
      el("div", { class: "rc__h" }, [el("b", { textContent: "채팅" }), this.count, goto]),
      this.rows,
    ]);
    this.render();
  }

  setThreads(threads: ChatThread[]): void {
    this.threads = threads;
    this.render();
  }

  setToday(today: string): void {
    if (today === this.today) return;
    this.today = today;
    this.render();
  }

  private render(): void {
    const kept = this.threads.filter((thread) => !thread.offDashboard);
    const waiting = kept.reduce((sum, thread) => sum + unconfirmed(thread), 0);
    this.count.textContent = String(waiting);
    this.count.classList.toggle("is-hidden", waiting === 0);
    const shown = kept.filter((thread, index) => index < MAX_ROWS || unconfirmed(thread) > 0);
    this.rows.replaceChildren(...(shown.length > 0
      ? shown.map((thread) => this.row(thread))
      : [el("p", { class: "rc__none", textContent: "새 채팅이 없습니다" })]));
  }

  private row(thread: ChatThread): HTMLElement {
    const last = lastOf(thread);
    const upTo = toConfirm(thread);
    const text = el("p", { textContent: lineOf(last), title: lineOf(last) });
    text.addEventListener("click", () => this.options.onOpen(thread.device));

    const off = el("button", { class: "rc__x", type: "button", title: "대시보드에서 지우기" }, [icon("close", 15)]);
    off.addEventListener("click", () => this.options.onDismiss(thread.device, last.id));

    return el("div", { class: `rc__r${upTo ? "" : " is-read"}` }, [
      el("b", { textContent: thread.name, title: thread.name }),
      text,
      el("time", { textContent: whenOf(last.at, this.today) }),
      upTo ? this.confirmKey(thread.device, upTo) : el("small", { textContent: "확인함" }),
      off,
    ]);
  }

  private confirmKey(device: string, upTo: string): HTMLElement {
    const confirm = el("button", { class: "btn btn--small", type: "button", textContent: "확인" });
    confirm.addEventListener("click", () => this.options.onConfirm(device, upTo));
    return confirm;
  }
}
