import { el } from "../../util/dom.js";
import type { ConsoleInput, DeskUse } from "../../protocol.js";
import { levelText, meter, unmuteButton } from "./meter.js";
import { DeskBands, heldChip, heldStrips } from "./DeskBands.js";
import { Fader } from "./Fader.js";

/** The meter's own span, so an adjustable input's fader reads on the same scale as the rows around it. */
const FADER_FLOOR_DB = -60;
const FADER_CEIL_DB = 10;

export interface ConsolePanelOptions {
  /** `resend` when the press was a hold on an input that already sounds. */
  onEnable: (inputId: string, resend: boolean) => void;
  /** An adjustable input's fader moved here, in dB; −90 is the desk's −∞. */
  onLevel: (inputId: string, db: number) => void;
  /** Puts the whole desk back to where a service starts. */
  onInitialize: () => void;
  /** Sets a note of a move put back aside. */
  onDismissNote: (id: string) => void;
  /** Today in church time, 2026-11-13. */
  today: () => string;
}

/**
 * The console as a channel strip, drawn from the desk's own answers.
 *
 * The inputs, their order and their names all arrive with the state: how a
 * building is wired is the media server's to say, so rewiring or renaming one
 * never means touching this page.
 */
export class ConsolePanel {
  readonly el: HTMLElement;
  private readonly strip: HTMLElement;
  private readonly led: HTMLElement;
  private readonly conn: HTMLElement;
  private readonly initialize: HTMLButtonElement;
  private readonly bands: DeskBands;
  private reachable = false;
  private state: ConsoleInput[] = [];
  private held = new Set<string>();
  /** One per adjustable input, kept across renders so a drag outlives the desk's answers to it. */
  private readonly faders = new Map<string, Fader>();

  constructor(private readonly options: ConsolePanelOptions) {
    this.bands = new DeskBands(options.onDismissNote, options.today);
    this.strip = el("div", {});
    this.led = el("span", { class: "led led--go" });
    this.conn = el("span", { textContent: "연결됨" });
    // Note(yoochan.kim): the same act as the panel's two-finger press — every
    // input up, the mute group released, the masters at their levels. It is one
    // press for the whole desk, so it sits with the desk rather than in a row.
    this.initialize = el("button", { class: "btn btn--small x32__init", type: "button", textContent: "전체 초기화" });
    this.initialize.addEventListener("click", () => this.options.onInitialize());
    this.el = el("div", { class: "x32" }, [
      // Note(yoochan.kim): the lamp sits with the word it is about. Beside the
      // title it looked like a lamp for the desk itself, which is not what it
      // reports — it reports whether we are hearing from it.
      el("div", { class: "x32__h" }, [
        el("b", { textContent: "X32 콘솔" }),
        el("span", { class: "x32__link" }, [this.conn, this.led]),
        this.initialize,
      ]),
      this.bands.el,
      this.strip,
    ]);
  }

  /** What the server does with the desk for itself, absent from a server too old to say. */
  setDeskUse(use: DeskUse | undefined): void {
    this.bands.set(use);
    this.held = heldStrips(use);
    this.render();
  }

  /** Disabled while the media server is out of reach — the console is its job. */
  setReachable(reachable: boolean): void {
    this.reachable = reachable;
    this.render();
  }

  setState(state: ConsoleInput[]): void {
    this.state = state;
    this.render();
  }

  private render(): void {
    // Note(yoochan.kim): connected means the desk itself answered, not that
    // the media server did — a silent desk says 응답 없음.
    const heard = this.state.some((input) => input.state.kind === "read");
    this.led.className = `led ${this.reachable && heard ? "led--go" : "led--bad"}`;
    this.initialize.disabled = !this.reachable;
    this.conn.textContent = !this.reachable ? "알 수 없음" : heard ? "연결됨" : "응답 없음";
    // Note(yoochan.kim): the desk answers a drag while it goes on; drawing the rows again then would drop the hand.
    if ([...this.faders.values()].some((fader) => fader.isDragging)) return;

    this.strip.replaceChildren(
      ...this.state.map((input) => {
        const on = input.state.kind === "read" && input.state.on;
        const button = unmuteButton(input, this.reachable, (resend) => this.options.onEnable(input.id, resend));

        // Note(yoochan.kim): no per-row reset key. Holding the row's own button
        // already re-sends that input's level, and putting the whole desk back
        // is one act — it belongs to the panel, not to a row.
        const held = input.strips?.some((strip) => this.held.has(strip)) === true;
        return el("div", { class: `chrow${on ? " on" : ""}` }, [
          el("span", { class: "chrow__n" }, [input.label, ...(held ? [heldChip()] : [])]),
          input.adjustable ? this.faderOf(input, held).el : meter(input),
          levelText(input),
          el("span", {}),
          button,
        ]);
      }),
    );
  }

  /**
   * An input a person sets the level of, as the player's own slider on the meter's
   * scale, the left end the desk's −∞.
   */
  private faderOf(input: ConsoleInput, held: boolean): Fader {
    let fader = this.faders.get(input.id);
    if (!fader) {
      fader = new Fader({ min: FADER_FLOOR_DB, max: FADER_CEIL_DB, onInput: (db) => this.options.onLevel(input.id, db <= FADER_FLOOR_DB ? -90 : db) });
      // Note(yoochan.kim): the desk's answers during the drag were held back, so the row catches up as the hand lets go.
      fader.el.addEventListener("pointerup", () => this.render());
      fader.el.addEventListener("pointercancel", () => this.render());
      this.faders.set(input.id, fader);
    }
    const read = input.state;
    fader.setValue(read.kind === "read" ? read.db : FADER_FLOOR_DB);
    fader.setDisabled(!this.reachable || read.kind !== "read" || held);
    fader.setMuted(read.kind === "read" && !read.on);
    return fader;
  }
}
