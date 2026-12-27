import { el } from "../../util/dom.js";
import { hhmmOf } from "../../util/churchClock.js";
import { LEAD, byHours, hoursText, phoneShape } from "../../util/contacts.js";
import type { ContactOnDuty, ContactPerson, ContactSetup } from "../../protocol.js";

const DAY_NAMES = ["주일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

/** The dashboard's card: who a client is telling people to call right now. */
export class DutyCard {
  readonly el: HTMLElement;
  private readonly who = el("div", { class: "dc__v" });

  constructor(goto: HTMLElement) {
    this.el = el("div", { class: "dc" }, [
      el("div", { class: "clock__t" }, [el("span", { textContent: "현재 담당자" }), goto]),
      this.who,
    ]);
  }

  setOnDuty(contact: ContactOnDuty): void {
    this.who.replaceChildren(
      el("b", { textContent: contact.name }),
      el("span", { textContent: contact.role }),
      el("em", { textContent: phoneShape(contact.phone) }),
    );
  }
}

export interface ContactsPanelOptions {
  /** Church time, which the hours are read against */
  now: () => Date;
  onChoose: (id: string) => void;
  onEdit: (id: string) => void;
  onAdd: () => void;
}

/** Everyone who may be on duty, their hours, and which of them it is now. */
export class ContactsPanel {
  readonly el: HTMLElement;
  private readonly head = el("div", { class: "ct__h" });
  private readonly rows = el("div", {});
  private readonly add = el("button", { class: "btn btn--small btn--add", type: "button", textContent: "담당자 추가" });
  private readonly auto = el("button", { class: "btn btn--small btn--auto", type: "button", textContent: "자동으로 전환" });
  private setup: ContactSetup | null = null;
  private onDuty: ContactOnDuty | null = null;

  constructor(private readonly options: ContactsPanelOptions) {
    this.add.addEventListener("click", () => this.options.onAdd());
    // Note(yoochan.kim): choosing whoever the hours give is what puts the hours back in charge.
    this.auto.addEventListener("click", () => {
      if (this.setup) this.options.onChoose(byHours(this.setup, this.options.now()));
    });
    this.el = el("div", { class: "ct" }, [this.head, this.rows]);
  }

  set(setup: ContactSetup, onDuty: ContactOnDuty): void {
    this.setup = setup;
    this.onDuty = onDuty;
    const { chosen } = onDuty;
    this.head.replaceChildren(
      el("b", { textContent: "담당자" }),
      el("small", { textContent: chosen.kind === "hand" ? `직접 선택, ${untilText(chosen.until)}까지` : "시간에 따라 자동 선택" }),
      ...(chosen.kind === "hand" ? [this.auto] : []),
      this.add,
    );
    this.rows.replaceChildren(
      el("div", { class: "ct__r ct__r--h" }, ["현재 담당자", "이름", "전화번호", "담당 시간", ""].map((text) => el("span", { textContent: text }))),
      this.row(LEAD.id, LEAD.role, { kind: "known", ...setup.lead }, "다른 담당자가 없는 시간"),
      ...setup.services.map((service) => this.row(service.id, service.role, service.person, hoursText(service))),
    );
  }

  private row(id: string, role: string, person: ContactPerson, hours: string): HTMLElement {
    const known = person.kind === "known";
    const choose = el("button", { class: `ct__k${this.onDuty?.id === id ? " on" : ""}`, type: "button", disabled: !known }, [el("i"), role]);
    choose.addEventListener("click", () => this.options.onChoose(id));
    const edit = el("button", { class: "btn btn--small", type: "button", textContent: "수정" });
    edit.addEventListener("click", () => this.options.onEdit(id));
    return el("div", { class: "ct__r" }, [
      choose,
      el("span", { class: `ct__n${known ? "" : " ct__none"}`, textContent: known ? person.name : "지정 안 됨" }),
      el("span", { class: "ct__p", textContent: known ? phoneShape(person.phone) : "" }),
      el("span", { class: "ct__w", textContent: hours }),
      edit,
    ]);
  }
}

function untilText(at: string): string {
  const until = new Date(at);
  return `${DAY_NAMES[until.getDay()]} ${hhmmOf(until)}`;
}
