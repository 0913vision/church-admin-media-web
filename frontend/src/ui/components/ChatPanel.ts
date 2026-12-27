import { el } from "../../util/dom.js";
import { icon } from "../icons.js";
import { dayLabelOf, goesOn, lastOf, lastUnread, lineOf, newId, unread, whenOf } from "../../util/chat.js";
import type { ChatMessage, ChatThread, KnownDevice, RoomChat } from "../../protocol.js";

export interface ChatPanelOptions {
  /** The conversation has been read on this screen, up to this message. */
  onRead: (device: string, upTo: string) => void;
  onSend: (device: string, id: string, text: string) => void;
}

/** The media server's own limit on a message. */
const MAX_LENGTH = 500;
/** How far off its end the conversation may be and still follow what comes in. */
const AT_END_PX = 24;

/**
 * Everybody's chat with the broadcast room: the devices, and the conversation with one of them.
 *
 * Note(yoochan.kim): the reply box is made once and never taken out, since a patch arrives several times a second
 * and one rebuilt under a person's hands loses the syllable being composed. What is written is kept per device, so
 * changing to another conversation never sends it to the wrong person.
 */
export class ChatPanel {
  readonly el: HTMLElement;
  private readonly list = el("div", { class: "ch__l" });
  private readonly name = el("b", {});
  private readonly standing = el("small", {});
  private readonly messages = el("div", { class: "ch__m" });
  private readonly reply = el("textarea", { rows: 1, maxLength: MAX_LENGTH });
  private readonly sendKey = el("button", { class: "btn btn--go", type: "button", textContent: "보내기" });
  private readonly thread: HTMLElement;
  private readonly none = el("div", { class: "ch__none" });

  private chat: RoomChat = { kind: "threads", threads: [] };
  private devices: KnownDevice[] = [];
  private today = "";
  private selected = "";
  private readonly drafts = new Map<string, string>();
  /** What was sent and has not come back in its conversation yet. */
  private readonly sent = new Map<string, { id: string; text: string }>();
  /** The last message told as read, so it is told once and not with every patch until the answer. */
  private told = "";

  constructor(private readonly options: ChatPanelOptions) {
    const back = el("button", { class: "ch__back", type: "button", title: "목록" }, [icon("back", 20)]);
    back.addEventListener("click", () => this.el.classList.remove("is-open"));
    this.reply.addEventListener("input", () => {
      this.drafts.set(this.selected, this.reply.value);
      this.fitReply();
    });
    this.reply.addEventListener("keydown", (event) => {
      // Note(yoochan.kim): the Enter that ends a Korean syllable is the keyboard's own, not a send.
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      this.send();
    });
    this.sendKey.addEventListener("click", () => this.send());
    this.messages.addEventListener("scroll", () => this.read());
    window.addEventListener("focus", () => this.read());

    this.thread = el("div", { class: "ch__t" }, [
      el("div", { class: "ch__h" }, [back, this.name, this.standing]),
      this.messages,
      el("div", { class: "ch__i" }, [this.reply, this.sendKey]),
    ]);
    this.el = el("div", { class: "ch" }, [this.list, this.thread, this.none]);
    this.render();
  }

  setChat(chat: RoomChat): void {
    this.chat = chat;
    for (const thread of this.threads()) this.settle(thread);
    this.render();
  }

  setDevices(devices: KnownDevice[]): void {
    this.devices = devices;
    this.render();
  }

  setToday(today: string): void {
    if (today === this.today) return;
    this.today = today;
    this.render();
  }

  open(device: string): void {
    this.select(device);
  }

  /** The tab has come on screen, where the conversation can be measured again. */
  shown(): void {
    this.toEnd();
    this.fitReply();
    this.read();
  }

  /**
   * Tells the open conversation as read, with nothing to press (the user, 2026-12-27).
   *
   * Note(yoochan.kim): only while somebody is at it: the page in use, the conversation on screen and at its end. A
   * page left open behind another program would otherwise tell people their words were read by nobody.
   */
  private read(): void {
    const thread = this.threads().find((each) => each.device === this.selected);
    const upTo = thread ? lastUnread(thread) : "";
    if (!upTo || upTo === this.told || !document.hasFocus() || this.messages.offsetParent === null || !this.atEnd()) return;
    this.told = upTo;
    this.options.onRead(this.selected, upTo);
  }

  private threads(): ChatThread[] {
    return this.chat.kind === "threads" ? this.chat.threads : [];
  }

  /** The devices nothing has been written with yet, which the broadcast room may write to first. */
  private quiet(): KnownDevice[] {
    const written = new Set(this.threads().map((thread) => thread.device));
    return this.devices.filter((device) => device.showsChat && !written.has(device.id));
  }

  private select(device: string): void {
    this.selected = device;
    this.told = "";
    this.reply.value = this.drafts.get(device) ?? "";
    this.el.classList.add("is-open");
    this.render();
    this.toEnd();
    this.fitReply();
    this.read();
  }

  private send(): void {
    const text = this.reply.value;
    if (!text.trim() || this.reply.disabled) return;
    // Note(yoochan.kim): pressed again before it is back, it goes with the same id, which the server keeps once.
    const before = this.sent.get(this.selected);
    const id = before?.text === text ? before.id : newId();
    this.sent.set(this.selected, { id, text });
    this.options.onSend(this.selected, id, text);
  }

  /** Takes a reply out of its box once it is in the conversation, and not before: one refused is still there to send again. */
  private settle(thread: ChatThread): void {
    const sent = this.sent.get(thread.device);
    if (!sent || !thread.messages.some((message) => message.id === sent.id)) return;
    this.sent.delete(thread.device);
    if (this.drafts.get(thread.device) !== sent.text) return;
    this.drafts.delete(thread.device);
    if (thread.device !== this.selected) return;
    this.reply.value = "";
    this.fitReply();
    this.toEnd();
  }

  private render(): void {
    const threads = this.threads();
    const quiet = this.quiet();
    const known = [...threads.map((thread) => thread.device), ...quiet.map((device) => device.id)];
    if (!known.includes(this.selected)) {
      this.selected = known[0] ?? "";
      this.reply.value = this.drafts.get(this.selected) ?? "";
      this.el.classList.remove("is-open");
    }

    this.list.replaceChildren(
      ...threads.map((thread) => this.person(thread.device, thread.name, lineOf(lastOf(thread)),
        whenOf(lastOf(thread).at, this.today), unread(thread))),
      ...quiet.map((device) => this.person(device.id, device.name, "주고받은 채팅 없음", "", 0)),
    );
    const empty = known.length === 0;
    this.el.classList.toggle("is-empty", empty);
    this.none.textContent = this.chat.kind === "notAdmin" ? "미디어 서버에 관리자로 접속하지 못했습니다" : "채팅이 없습니다";
    if (!empty) this.renderThread(threads.find((thread) => thread.device === this.selected));
  }

  private person(device: string, name: string, line: string, when: string, waiting: number): HTMLElement {
    const key = el("button", { class: `ch__p${device === this.selected ? " sel" : ""}`, type: "button" }, [
      el("b", { textContent: name }),
      el("time", { textContent: when }),
      el("span", { textContent: line }),
      ...(waiting > 0 ? [el("span", { class: "unread", textContent: String(waiting) })] : []),
    ]);
    key.addEventListener("click", () => this.select(device));
    return key;
  }

  private renderThread(thread: ChatThread | undefined): void {
    const device = this.devices.find((each) => each.id === this.selected);
    this.name.textContent = thread?.name ?? device?.name ?? "";
    this.standing.replaceChildren(...(device?.connected ? [el("span", { class: "led led--go" }), "접속 중"] : []));

    const takes = device?.showsChat === true;
    this.reply.disabled = !takes;
    this.sendKey.disabled = !takes;
    this.reply.placeholder = takes ? "답장" : "이 기기에는 답장할 수 없습니다";

    const { scrollTop } = this.messages;
    const following = this.atEnd();
    this.messages.replaceChildren(...this.conversation(thread));
    this.messages.scrollTop = following ? this.messages.scrollHeight : scrollTop;
    this.read();
  }

  private conversation(thread: ChatThread | undefined): HTMLElement[] {
    if (!thread) return [];
    let day = "";
    const read = thread.messages.filter((message) => message.from === "room" && message.confirmed).pop();
    return thread.messages.flatMap((message, index) => {
      const turned = message.at.slice(0, 10) !== day;
      day = message.at.slice(0, 10);
      const time = message.at.slice(11, 16);
      const under = message === read ? `${time} 읽음` : goesOn(message, thread.messages[index + 1]) ? "" : time;
      const bubble = this.bubble(message, under);
      return turned ? [el("span", { class: "ch__d", textContent: dayLabelOf(message.at, this.today) }), bubble] : [bubble];
    });
  }

  private bubble(message: ChatMessage, under: string): HTMLElement {
    return el("div", { class: `mg${message.from === "room" ? " me" : ""}${under ? "" : " goes-on"}` }, [
      el("p", { textContent: message.text }),
      ...(under ? [el("small", { textContent: under })] : []),
    ]);
  }

  private atEnd(): boolean {
    const { scrollTop, scrollHeight, clientHeight } = this.messages;
    return scrollHeight - scrollTop - clientHeight < AT_END_PX;
  }

  private toEnd(): void {
    this.messages.scrollTop = this.messages.scrollHeight;
  }

  /** As tall as what is written in it, to the height its style allows. */
  private fitReply(): void {
    this.reply.style.height = "";
    // Note(yoochan.kim): 2px for the border, which scrollHeight leaves out.
    if (this.reply.scrollHeight > this.reply.clientHeight) this.reply.style.height = `${this.reply.scrollHeight + 2}px`;
  }
}
