import { el } from "../../util/dom.js";
import { icon } from "../icons.js";

const pad = (value: number): string => String(value).padStart(2, "0");
/** The largest hour, minute and second. */
const LIMITS = [23, 59, 59];

const bare = (text: string): string => text.replace(/\D/g, "");

/** The digits typed, a part given one digit and then a colon read as 0 and that digit: 9:30 is 09:30. */
function digitsOf(text: string): string {
  return text.split(":").map((part, at, all) => {
    const digits = bare(part);
    return at < all.length - 1 && digits.length === 1 ? `0${digits}` : digits;
  }).join("");
}

/** Up to six digits as far as they go, the colons put in: 2, 20, 20:3, 20:30:1. */
function shape(digits: string): string {
  return digits.slice(0, 6).replace(/(\d{2})(?=\d)/g, "$1:");
}

/** The hour, minute and second, once the text holds a whole time: HH:MM or HH:MM:SS, each in range. */
function partsOf(text: string): [number, number, number] | null {
  const digits = bare(text);
  if (digits.length !== 4 && digits.length !== 6) return null;
  const parts: [number, number, number] = [Number(digits.slice(0, 2)), Number(digits.slice(2, 4)), Number(digits.slice(4, 6) || "0")];
  return parts.every((part, at) => part <= LIMITS[at]!) ? parts : null;
}

/**
 * A time to the second, typed and shown in 24 hours: digits fill HH:MM:SS and the colons
 * come by themselves, a digit goes in where the caret is and, once all six are there, takes
 * the place of the one after it, and ↑ ↓ move the part the caret is in. In place of a
 * dropdown, a popover of three columns, hours, minutes and seconds, as Ant Design's and
 * MUI's time pickers lay one out; a press on a cell sets that part at once, and a press
 * anywhere else, or Escape, puts the popover away.
 *
 * Note(yoochan.kim): not the browser's time box. That one takes the computer's clock format,
 * and on a 12-hour one (Korean Windows: 오후 07:30:00) its hour stops at 12, so the 2 of 20
 * was taken as 02 and the caret went on to the minutes after one key.
 *
 * `onTime` hears HH:MM:SS whenever the box holds a whole time, and, when it is `optional`,
 * "" once it is emptied; leaving it half typed puts back the last whole time.
 */
export function timeField(value: string, onTime: (value: string) => void, optional = false): HTMLElement {
  const input = el("input", { class: "editor__input num", type: "text", inputMode: "numeric", autocomplete: "off", placeholder: "00:00:00" }) as HTMLInputElement;
  input.value = value;
  let last = value;
  const key = el("button", { class: "timefield__key", type: "button", title: "시각 고르기" }, [icon("clock", 16)]);

  const report = (): void => {
    const parts = partsOf(input.value);
    if (parts) {
      last = parts.map(pad).join(":");
      onTime(last);
    } else if (input.value === "" && optional) {
      last = "";
      onTime("");
    }
    if (!pop.classList.contains("is-hidden")) show();
  };
  /** Puts the digits in as HH:MM:SS with the caret after the `caret`-th of them, and says what the box now holds. */
  const write = (digits: string, caret: number): void => {
    const shaped = shape(digits);
    input.value = shaped;
    let at = 0;
    for (let seen = 0; at < shaped.length && seen < caret; at += 1) if (shaped[at] !== ":") seen += 1;
    input.setSelectionRange(at, at);
    report();
  };
  const set = (parts: [number, number, number]): void => {
    input.value = parts.map(pad).join(":");
    report();
  };

  const columns = LIMITS.map((limit, part) =>
    el("div", { class: "timepop__col", role: "listbox" }, Array.from({ length: limit + 1 }, (_, at) => {
      const cell = el("button", { class: "timepop__cell", type: "button", textContent: pad(at) });
      cell.addEventListener("click", () => {
        const now = partsOf(input.value) ?? partsOf(last) ?? [0, 0, 0];
        now[part] = at;
        set(now);
        show(part);
      });
      return cell;
    })),
  );
  const pop = el("div", { class: "timepop is-hidden" }, columns);
  const wrap = el("div", { class: "timefield" }, [input, key, pop]);

  // Note(yoochan.kim): the chosen cell of each column painted, and brought to the column's top as Ant Design does.
  const show = (moved?: number): void => {
    const now = partsOf(input.value);
    columns.forEach((column, part) => {
      [...column.children].forEach((cell, at) => cell.classList.toggle("on", now !== null && now[part] === at));
      const chosen = column.querySelector<HTMLElement>(".on");
      if (chosen && (moved === undefined || moved === part)) {
        column.scrollTo({ top: chosen.offsetTop - column.offsetTop - 4, behavior: moved === undefined ? "auto" : "smooth" });
      }
    });
  };

  input.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const before = bare(input.value.slice(0, start));
    const after = bare(input.value.slice(end));
    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      const full = start === end && before.length + after.length >= 6;
      if (full && after === "") return;
      write(before + event.key + (full ? after.slice(1) : after), before.length + 1);
    } else if (event.key === ":") {
      event.preventDefault();
      const padded = before.length % 2 === 1 ? `${before.slice(0, -1)}0${before.slice(-1)}` : before;
      write(padded + after, padded.length);
    } else if (event.key === "Backspace" || event.key === "Delete") {
      // Note(yoochan.kim): a colon is not typed, so it is never what is taken; the digit beside it is.
      event.preventDefault();
      if (start !== end) write(before + after, before.length);
      else if (event.key === "Backspace") write(before.slice(0, -1) + after, Math.max(0, before.length - 1));
      else write(before + after.slice(1), before.length);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const now = partsOf(input.value) ?? partsOf(last);
      if (!now) return;
      event.preventDefault();
      const part = Math.min(2, Math.floor(start / 3));
      const span = LIMITS[part]! + 1;
      now[part] = (now[part] + (event.key === "ArrowUp" ? 1 : -1) + span) % span;
      set(now);
      input.setSelectionRange(part * 3, part * 3 + 2);
    } else if (event.key.length === 1) {
      event.preventDefault();
    }
  });
  // Note(yoochan.kim): what came by another way, pasted or from a phone's keypad, put into shape the same way.
  input.addEventListener("input", () => {
    write(digitsOf(input.value), digitsOf(input.value.slice(0, input.selectionStart ?? input.value.length)).length);
  });
  // Note(yoochan.kim): the whole time chosen on the way in, so the digits typed write a new one; a second press places the caret.
  let entering = false;
  input.addEventListener("focus", () => {
    input.select();
    entering = true;
  });
  input.addEventListener("mouseup", (event) => {
    if (entering) event.preventDefault();
    entering = false;
  });
  input.addEventListener("blur", () => {
    input.value = last;
  });

  const away = (event: MouseEvent): void => {
    if (!wrap.contains(event.target as Node)) close();
  };
  const escape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" && event.key !== "Enter") return;
    // Note(yoochan.kim): caught first, so the dialog under it is not closed along with the popover.
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  const close = (): void => {
    pop.classList.add("is-hidden");
    key.classList.remove("on");
    document.removeEventListener("mousedown", away);
    window.removeEventListener("keydown", escape, true);
  };
  const open = (): void => {
    pop.classList.remove("is-hidden");
    key.classList.add("on");
    show();
    pop.scrollIntoView({ block: "nearest" });
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", escape, true);
  };
  key.addEventListener("click", () => (pop.classList.contains("is-hidden") ? open() : close()));

  return wrap;
}
