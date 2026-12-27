import { el } from "../../util/dom.js";
import { icon } from "../icons.js";
import { WEEKDAY_KEYS } from "../../api/device.js";
import { LEAD, dayText, hoursMeet, phoneKept, phoneShape } from "../../util/contacts.js";
import type { ContactHours, ContactPerson, ContactSetup, ServiceContact } from "../../protocol.js";

/** The media server's own limits. */
const MAX_TEXT = 20;
const MAX_HOURS = 14;

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const isPhone = (text: string): boolean => /^[0-9+() -]+$/.test(text) && /\d/.test(text);

/** Digits as HH:MM, the colon put in: 7 is 07, 9:3 is 09:3. */
function clockShape(text: string): string {
  const typed = /^\d:/.test(text) || /^[3-9]/.test(text) ? `0${text}` : text;
  return typed.replace(/\D/g, "").slice(0, 4).replace(/^(\d{2})(?=\d)/, "$1:");
}

/** One wall-clock box, in 24 hours whatever the computer's own format is. */
function clockBox(value: string, onInput: () => void): HTMLInputElement {
  const box = el("input", { class: "editor__input", type: "text", inputMode: "numeric", autocomplete: "off", placeholder: "00:00", maxLength: 5, value });
  box.addEventListener("input", () => {
    // Note(yoochan.kim): only while writing at the end; reshaping round a caret in the middle would move it.
    if (box.selectionStart === box.value.length) box.value = clockShape(box.value);
    onInput();
  });
  // Note(yoochan.kim): the whole time chosen on the way in, so the digits typed write a new one; a second press places the caret.
  let entering = false;
  box.addEventListener("focus", () => {
    box.select();
    entering = true;
  });
  box.addEventListener("mouseup", (event) => {
    if (entering) event.preventDefault();
    entering = false;
  });
  box.addEventListener("blur", () => { box.value = clockShape(box.value); });
  return box;
}

interface HoursRow {
  el: HTMLElement;
  days: HTMLElement;
  day: () => string;
  from: HTMLInputElement;
  until: HTMLInputElement;
}

/**
 * One contact being written: the lead, or a service's with a role and hours of its own.
 *
 * Note(yoochan.kim): `save` checks what the media server would refuse, against the setup as it stands when pressed,
 * and marks the box that is wrong. It answers the whole setup, since that is how it is written.
 */
export class ContactEditor {
  readonly el: HTMLElement;
  /** Why it cannot be saved, for the foot of the dialog. */
  readonly warning = el("span", { class: "editor__warn" });
  private readonly role: HTMLInputElement;
  private readonly name: HTMLInputElement;
  private readonly phone: HTMLInputElement;
  private readonly hours = el("div", { class: "cf__f cf__f--all" });
  private readonly addHours: HTMLElement;
  private rows: HoursRow[] = [];

  constructor(private readonly id: string, setup: ContactSetup) {
    const service = setup.services.find((each) => each.id === id);
    const person: ContactPerson = id === LEAD.id ? { kind: "known", ...setup.lead } : (service?.person ?? { kind: "unset" });
    this.role = this.field(service?.role ?? "");
    this.name = this.field(person.kind === "known" ? person.name : "");
    this.phone = this.field(person.kind === "known" ? phoneShape(person.phone) : "");
    this.phone.inputMode = "tel";
    this.phone.addEventListener("input", () => {
      // Note(yoochan.kim): only while writing at the end, as the clock boxes do.
      if (this.phone.selectionStart === this.phone.value.length) this.phone.value = phoneShape(this.phone.value);
    });
    this.phone.addEventListener("blur", () => { this.phone.value = phoneShape(this.phone.value); });

    this.addHours = el("button", { class: "cf__add", type: "button" }, [icon("plus", 15), "시간 추가"]);
    this.addHours.addEventListener("click", () => this.addRow({ weekday: "", from: "", until: "" }));
    this.hours.append("담당 시간", this.addHours);
    for (const each of service?.hours ?? []) this.addRow(each);

    const fields = [labelled("이름", this.name), labelled("전화번호", this.phone)];
    this.el = el("div", { class: "cf" }, id === LEAD.id ? fields : [labelled("종류", this.role, true), ...fields, this.hours]);
  }

  /** The setup with this contact in it, or nothing when something has to be put right first. */
  save(setup: ContactSetup): ContactSetup | undefined {
    this.clear();
    const [name, phone] = [this.name.value.trim(), phoneKept(this.phone.value.trim())];
    const lead = this.id === LEAD.id;
    // Note(yoochan.kim): a service may have nobody yet, both left empty; the lead may not.
    const unset = !lead && !name && !phone;
    if (!unset && !name) return this.refuse("이름이 비어 있습니다", this.name);
    if (!unset && !phone) return this.refuse("전화번호가 비어 있습니다", this.phone);
    if (!unset && !isPhone(phone)) return this.refuse("전화번호가 올바르지 않습니다", this.phone);
    if (lead) return { ...setup, lead: { name, phone } };

    const role = this.role.value.trim();
    const others = setup.services.filter((each) => each.id !== this.id);
    if (!role) return this.refuse("종류가 비어 있습니다", this.role);
    if (role === LEAD.role || others.some((each) => each.role === role)) return this.refuse("같은 종류가 있습니다", this.role);

    const hours: ContactHours[] = [];
    for (const row of this.rows) {
      const each = { weekday: row.day(), from: row.from.value, until: row.until.value };
      if (!each.weekday) return this.refuse("요일이 비어 있습니다", row.days);
      const empty = [row.from, row.until].filter((box) => !box.value);
      if (empty.length > 0) return this.refuse("시간이 비어 있습니다", ...empty);
      if (!CLOCK.test(each.from)) return this.refuse("시간이 올바르지 않습니다", row.from);
      if (!CLOCK.test(each.until) || each.until === each.from) return this.refuse("시간이 올바르지 않습니다", row.until);
      if (hours.some((before) => hoursMeet(before, each))) return this.refuse("담당 시간이 겹칩니다", row.from, row.until);
      const taken = others.find((other) => other.hours.some((theirs) => hoursMeet(theirs, each)));
      if (taken) return this.refuse(`${taken.role} 시간과 겹칩니다`, row.from, row.until);
      hours.push(each);
    }
    const written: ServiceContact = { id: this.id, role, person: unset ? { kind: "unset" } : { kind: "known", name, phone }, hours };
    const known = setup.services.some((each) => each.id === this.id);
    return { ...setup, services: known ? setup.services.map((each) => (each.id === this.id ? written : each)) : [...setup.services, written] };
  }

  private field(value: string): HTMLInputElement {
    const box = el("input", { class: "editor__input", type: "text", autocomplete: "off", maxLength: MAX_TEXT, value });
    box.addEventListener("input", () => this.clear());
    return box;
  }

  private addRow(hours: ContactHours): void {
    let day = hours.weekday;
    const days = el("div", { class: "segctl segctl--days" }, WEEKDAY_KEYS.map((key) => {
      const pick = el("button", { class: key === day ? "on" : "", type: "button", textContent: dayText(key) });
      pick.addEventListener("click", () => {
        day = key;
        for (const each of days.children) each.classList.toggle("on", each === pick);
        this.clear();
      });
      return pick;
    }));
    const from = clockBox(hours.from, () => this.clear());
    const until = clockBox(hours.until, () => this.clear());
    const off = el("button", { class: "textbtn textbtn--icon", type: "button", title: "삭제" }, [icon("close", 15)]);
    const row: HoursRow = {
      el: el("div", { class: "hr" }, [days, from, el("span", { textContent: "–" }), until, off]),
      days, day: () => day, from, until,
    };
    off.addEventListener("click", () => {
      row.el.remove();
      this.rows = this.rows.filter((each) => each !== row);
      this.clear();
      this.limitRows();
    });
    this.rows.push(row);
    this.hours.insertBefore(row.el, this.addHours);
    this.clear();
    this.limitRows();
  }

  private limitRows(): void {
    this.addHours.classList.toggle("is-hidden", this.rows.length >= MAX_HOURS);
  }

  private refuse(why: string, ...boxes: HTMLElement[]): undefined {
    this.warning.textContent = why;
    for (const box of boxes) box.classList.add("is-bad");
    if (boxes[0] instanceof HTMLInputElement) boxes[0].focus();
    return undefined;
  }

  private clear(): void {
    this.warning.textContent = "";
    for (const box of [this.role, this.name, this.phone, ...this.rows.flatMap((row) => [row.days, row.from, row.until])]) {
      box.classList.remove("is-bad");
    }
  }
}

function labelled(text: string, box: HTMLElement, wide = false): HTMLElement {
  return el("label", { class: `cf__f${wide ? " cf__f--all" : ""}` }, [text, box]);
}
