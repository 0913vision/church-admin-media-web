import type { VolumeMove } from "../../protocol.js";
import { el } from "../../util/dom.js";

export interface VolumeMoveOptions {
  onMove: (move: VolumeMove) => void;
  onStop: () => void;
}

/** Longest move the media server takes, in seconds (VolumeMove.overMs). */
const MAX_SECONDS = 60;

/**
 * 이동: the volume slid to a level over a time, the way a hand moves a fader.
 *
 * Note(yoochan.kim): 목표, 시간 and [이동] are the move, standing where the fader was; a
 * preset only fills them, and nothing sounds until [이동] is pressed (the user,
 * 2026-12-11: "이동을 따로 누르게 해야지 123 이거는 그냥 프리셋이니까").
 */
export class VolumeMoveControl {
  readonly fields: HTMLElement;
  readonly go: HTMLButtonElement;
  readonly presetRow: HTMLElement;
  private readonly target: HTMLInputElement;
  private readonly seconds: HTMLInputElement;
  private readonly strip: HTMLElement;
  private presets: VolumeMove[] = [];
  private filled = false;
  private disabled = false;
  /** The move this screen started, until it lands, is stopped or runs out of time. */
  private moving: VolumeMove | null = null;
  private timer = 0;

  constructor(private readonly options: VolumeMoveOptions) {
    this.target = this.input();
    this.seconds = this.input();
    this.target.max = "100";
    this.seconds.max = String(MAX_SECONDS);
    this.seconds.step = "0.1";
    this.go = el("button", { class: "btn btn--go", type: "button", textContent: "이동" });
    this.go.addEventListener("click", () => (this.moving ? this.stop() : this.start()));
    this.fields = el("div", { class: "movefields" }, [
      this.group("목표", this.target, ""),
      this.group("시간", this.seconds, "초"),
    ]);
    this.strip = el("div", { class: "segctl segctl--sm" });
    this.presetRow = el("div", { class: "presetrow" }, [el("span", { textContent: "프리셋" }), this.strip]);
  }

  setPresets(presets: VolumeMove[]): void {
    this.presets = presets;
    // Note(yoochan.kim): the fields open on the first preset, so [이동] has something to run.
    if (!this.filled && presets.length > 0) {
      this.fill(presets[0]);
      this.filled = true;
    }
    this.strip.replaceChildren(...presets.map((move, index) => {
      const key = el("button", { type: "button", textContent: String(index + 1) }) as HTMLButtonElement;
      key.disabled = this.disabled;
      key.addEventListener("click", () => this.fill(move));
      return key;
    }));
    this.presetRow.classList.toggle("is-hidden", presets.length === 0);
    this.markPreset();
  }

  /** What is sounding now: a move that has reached its level is over. */
  setVolume(volume: number): void {
    if (this.moving && volume === this.moving.to) this.finish();
  }

  setDisabled(disabled: boolean): void {
    this.disabled = disabled;
    this.target.disabled = disabled;
    this.seconds.disabled = disabled;
    this.go.disabled = disabled;
    this.strip.querySelectorAll("button").forEach((key) => { key.disabled = disabled; });
    if (disabled) this.finish();
  }

  /** The media server refused the move, so nothing is moving. */
  refused(): void {
    this.finish();
  }

  private start(): void {
    const to = Number(this.target.value);
    const seconds = Number(this.seconds.value);
    const toOk = this.target.value.trim() !== "" && Number.isInteger(to) && to >= 0 && to <= 100;
    const secondsOk = this.seconds.value.trim() !== "" && Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_SECONDS;
    this.target.parentElement!.classList.toggle("is-bad", !toOk);
    this.seconds.parentElement!.classList.toggle("is-bad", !secondsOk);
    if (!toOk || !secondsOk) return;

    const move = { to, overMs: Math.round(seconds * 1000) };
    this.options.onMove(move);
    this.moving = move;
    this.go.textContent = "멈춤";
    this.go.className = "btn btn--stop";
    // Note(yoochan.kim): the server says nothing when a move ends, so its own length (and a
    // second for the last steps to arrive) is when this key stops offering to stop it.
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.finish(), move.overMs + 1000);
  }

  private stop(): void {
    this.options.onStop();
    this.finish();
  }

  private finish(): void {
    window.clearTimeout(this.timer);
    this.moving = null;
    this.go.textContent = "이동";
    this.go.className = "btn btn--go";
  }

  private fill(move: VolumeMove): void {
    this.target.value = String(move.to);
    this.seconds.value = (move.overMs / 1000).toFixed(1);
    this.target.parentElement?.classList.remove("is-bad");
    this.seconds.parentElement?.classList.remove("is-bad");
    this.markPreset();
  }

  /** The preset the fields hold, lit; none once a field is edited away from it. */
  private markPreset(): void {
    const to = Number(this.target.value);
    const overMs = Math.round(Number(this.seconds.value) * 1000);
    [...this.strip.children].forEach((key, index) => {
      const move = this.presets[index];
      key.classList.toggle("on", move !== undefined && move.to === to && move.overMs === overMs);
    });
  }

  private input(): HTMLInputElement {
    const input = el("input", { type: "number", inputMode: "decimal" }) as HTMLInputElement;
    input.min = "0";
    input.addEventListener("input", () => {
      input.parentElement?.classList.remove("is-bad");
      this.markPreset();
    });
    return input;
  }

  /** shadcn's input group: the field's words sit inside its one box. */
  private group(before: string, input: HTMLInputElement, after: string): HTMLElement {
    return el("label", { class: "ig" }, [
      el("span", { class: "ig__a", textContent: before }),
      input,
      ...(after ? [el("span", { class: "ig__z", textContent: after })] : []),
    ]);
  }
}
