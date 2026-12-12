import { el } from "../../util/dom.js";

/**
 * Where each decibel mark sits on the 0-100 volume scale.
 *
 * Note(yoochan.kim): the media server reads every level on the X32 fader's shape
 * (its loudness.ts: 100 = 0 dB, 50 = −20, then straight down to silence at 0), so a
 * mark is placed where that curve puts it rather than evenly. A phone keeps the
 * marks that do not crowd each other.
 */
const DB_MARKS: { at: number; label: string; minor?: boolean }[] = [
  { at: 0, label: "−∞" },
  { at: 100 / 12, label: "−60", minor: true },
  { at: 100 / 6, label: "−50", minor: true },
  { at: 25, label: "−40" },
  { at: 100 / 3, label: "−30", minor: true },
  { at: 50, label: "−20" },
  { at: 200 / 3, label: "−10" },
  { at: 250 / 3, label: "−5", minor: true },
  { at: 100, label: "0 dB" },
];

/** The level above the fader as the wire has it, and below it the decibels each place sounds at. */
export function scaleFader(slider: HTMLElement): void {
  const edge = (at: number): string => (at === 0 ? "start" : at === 100 ? "end" : "");
  const levels = el("div", { class: "vscale" });
  for (let level = 0; level <= 100; level += 10) {
    levels.append(el("span", {
      class: `${edge(level)}${level % 20 ? " minor" : ""}`,
      style: `left:${level}%`,
      textContent: String(level),
    }));
  }
  const decibels = el("div", { class: "dbscale" });
  for (const mark of DB_MARKS) {
    // Note(yoochan.kim): a tick is a <b>, since the slider's own fill is its <i> and is coloured red while muted.
    decibels.append(
      el("b", { style: `left:${mark.at}%` }),
      el("span", { class: `${edge(mark.at)}${mark.minor ? " minor" : ""}`, style: `left:${mark.at}%`, textContent: mark.label }),
    );
  }
  slider.append(levels, decibels);
}
