import type { ContactHours, ContactSetup, ServiceContact } from "../protocol.js";
import { WEEKDAY_KEYS, WEEKDAY_LABELS } from "../api/device.js";

/** The lead's id and role, which no other contact may take. */
export const LEAD = { id: "lead", role: "총괄" } as const;

const DAY_SEC = 86_400;
const WEEK_SEC = 7 * DAY_SEC;

/** Seconds since Monday began; one past Sunday's midnight runs on past the week. */
interface Span {
  from: number;
  until: number;
}

function secondsOf(clock: string): number {
  return Number(clock.slice(0, 2)) * 3600 + Number(clock.slice(3, 5)) * 60;
}

function spanOf({ weekday, from, until }: ContactHours): Span {
  const day = WEEKDAY_KEYS.indexOf(weekday) * DAY_SEC;
  const [opens, closes] = [secondsOf(from), secondsOf(until)];
  return { from: day + opens, until: day + closes + (closes <= opens ? DAY_SEC : 0) };
}

/** Whether two stretches of the week share any time, over the week's end too. */
export function hoursMeet(one: ContactHours, other: ContactHours): boolean {
  const [a, b] = [spanOf(one), spanOf(other)];
  return [-WEEK_SEC, 0, WEEK_SEC].some((shift) => a.from + shift < b.until && b.from < a.until + shift);
}

/** Who the hours put on duty, by the media server's own rule: the lead through the hours of anyone not given yet. */
export function byHours(setup: ContactSetup, now: Date): string {
  // Note(yoochan.kim): getDay() counts Sunday first; the week here starts on Monday.
  const at = ((now.getDay() + 6) % 7) * DAY_SEC + now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const holds = (hours: ContactHours): boolean => {
    const span = spanOf(hours);
    return [at, at + WEEK_SEC].some((second) => second >= span.from && second < span.until);
  };
  return setup.services.find((each) => each.person.kind === "known" && each.hours.some(holds))?.id ?? LEAD.id;
}

/** 수 19:00–21:30, a Sunday as 주일. */
export function hoursText(service: ServiceContact): string {
  if (service.hours.length === 0) return "직접 선택할 때만";
  return service.hours.map(({ weekday, from, until }) => {
    // Note(yoochan.kim): a space and joiners a line never breaks at, so many of them break only after a comma.
    return `${dayText(weekday)}\u00a0${from}\u2060–\u2060${until}`;
  }).join(", ");
}

/** A Korean number with its dashes put in, as far as it is written: 010-1234-5678. Any other is left as it is. */
export function phoneShape(text: string): string {
  const digits = text.replace(/[ -]/g, "");
  if (!/^\d{1,11}$/.test(digits)) return text;
  // Note(yoochan.kim): 02 is the one area code of two digits, and 1588 and its like have none.
  const area = !digits.startsWith("0") ? 0 : digits.startsWith("02") ? 2 : 3;
  const rest = digits.slice(area);
  if (rest.length > 8) return digits;
  const middle = area === 0 || digits.startsWith("010") || rest.length > 7 ? 4 : 3;
  return [digits.slice(0, area), rest.slice(0, middle), rest.slice(middle)].filter(Boolean).join("-");
}

/** The number as it is kept: the digits alone, the dashes being only how it is shown (the user, 2026-12-27). */
export function phoneKept(text: string): string {
  const digits = text.replace(/[ -]/g, "");
  return /^\d+$/.test(digits) ? digits : text;
}

export function dayText(weekday: string): string {
  return weekday === "sun" ? "주일" : (WEEKDAY_LABELS[WEEKDAY_KEYS.indexOf(weekday)] ?? weekday);
}
