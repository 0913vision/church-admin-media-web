import type { KnownDevice } from "../../protocol.js";
import { el } from "../../util/dom.js";
import { icon } from "../icons.js";

export interface DevicesPanelOptions {
  /** Asked to grant or take away admin; the dashboard asks first. */
  onAdmin: (device: KnownDevice, admin: boolean) => void;
}

/** "12월 6일 11:52", or without the time for the day a device first came. */
function dayOf(instant: string, withTime: boolean): string {
  const at = new Date(instant);
  if (Number.isNaN(at.getTime())) return instant;
  const day = `${at.getMonth() + 1}월 ${at.getDate()}일`;
  if (!withTime) return day;
  return `${day} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** Node writes an IPv4 client as an IPv6 address; a person knows it by its IPv4. */
function addressOf(address: string): string {
  return address.replace(/^::ffff:/, "");
}

/**
 * Every device that has connected, most recent first, like a router's list of clients.
 *
 * Note(yoochan.kim): the column says 관리자 and a row carries only its box (the user,
 * 2026-12-11: "열 헤더가 관리자이고 체크로 그냥 풀고 빼고"). A device known only by its name
 * cannot be granted, since a name is only what a device says about itself, and it says
 * 버전 미달 there. The small line under a name is its key's first 8 hex, which tells two
 * devices of one name apart.
 */
export class DevicesPanel {
  readonly el: HTMLElement;
  private readonly count = el("small", {});
  private readonly rows = el("div", {});
  private canGrant = false;
  private devices: KnownDevice[] = [];

  constructor(private readonly options: DevicesPanelOptions) {
    this.el = el("div", { class: "devs" }, [
      el("div", { class: "devs__t" }, [el("span", { textContent: "기기" }), this.count]),
      el("div", { class: "devs__r devs__r--h" }, ["이름", "상태", "주소", "처음 접속", "관리자"].map((label) =>
        el("span", { textContent: label }))),
      this.rows,
    ]);
  }

  /** Whether this server grants admin to a device; an older one shows no boxes. */
  setCanGrant(canGrant: boolean): void {
    this.canGrant = canGrant;
    this.render();
  }

  setDevices(devices: KnownDevice[]): void {
    this.devices = devices;
    this.render();
  }

  private render(): void {
    this.count.textContent = `${this.devices.length}대`;
    this.rows.replaceChildren(...this.devices.map((device) => this.row(device)));
  }

  private row(device: KnownDevice): HTMLElement {
    const key = device.hasKey ? device.id.replace(/^key:/, "").slice(0, 8) : "";
    return el("div", { class: "devs__r" }, [
      el("span", { class: "devs__n" }, [
        el("b", { textContent: device.name, title: device.name }),
        ...(key ? [el("code", { textContent: key })] : []),
      ]),
      el("span", { class: "devs__s" }, [
        el("span", { class: `led ${device.connected ? "led--go" : "led--off"}` }),
        el("span", { textContent: device.connected ? "접속 중" : dayOf(device.lastSeen, true) }),
      ]),
      el("span", { class: "devs__a num", textContent: addressOf(device.address) }),
      el("span", { class: "devs__f num", textContent: dayOf(device.firstSeen, false) }),
      el("span", { class: "devs__k" }, [this.adminCell(device)]),
    ]);
  }

  private adminCell(device: KnownDevice): HTMLElement {
    if (!this.canGrant) return el("span", {});
    if (!device.hasKey) return el("span", { class: "devs__none", textContent: "버전 미달" });
    const box = el("button", { class: `lib__t${device.admin ? " on" : ""}`, type: "button", title: "관리자" }, [
      el("span", { class: "lib__box" }, device.admin ? [icon("check", 13)] : []),
      // Note(yoochan.kim): a phone has no column heading, so the box keeps its word there.
      el("span", { class: "devs__kl", textContent: "관리자" }),
    ]);
    box.addEventListener("click", () => this.options.onAdmin(device, !device.admin));
    return box;
  }
}
