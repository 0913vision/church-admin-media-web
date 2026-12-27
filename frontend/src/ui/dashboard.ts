import { authApi } from "../api/auth.js";
import { asScheduledFlow, deviceApi, scheduleApi } from "../api/device.js";
import { subscribeEvents } from "../api/events.js";
import type { Rejection, SystemStats } from "../api/events.js";
import { UnauthorizedError } from "../api/http.js";
import { ATTRIBUTES as ATTRIBUTE_RANGES, MuteState } from "../protocol.js";
import type { KnownDevice, State, StatePatch, Track } from "../protocol.js";
import { Store } from "../state/store.js";
import type { Dashboard, Link } from "../state/store.js";
import { BLANK, el } from "../util/dom.js";
import { throttle } from "../util/rate.js";
import { objectParticle } from "../util/korean.js";
import { ConsolePanel } from "./components/ConsolePanel.js";
import { DeskBands, heldChip, heldStrips } from "./components/DeskBands.js";
import { levelText, meter, unmuteButton } from "./components/meter.js";
import { holdToFire } from "./components/hold.js";
import { Modal } from "./components/Modal.js";
import { Alert } from "./components/Alert.js";
import { TrackAdd } from "./components/TrackAdd.js";
import { LevelMatchWindow } from "./components/LevelMatch.js";
import { Fader } from "./components/Fader.js";
import { SchedulePanel } from "./components/SchedulePanel.js";
import { SystemPanel, formatUptime } from "./components/SystemPanel.js";
import { ClockPanel } from "./components/ClockPanel.js";
import { FlowPanel } from "./components/FlowPanel.js";
import { ChurchClock, driftOf, hhmmOf, instantOf, noOffset, ssOf } from "../util/churchClock.js";
import { TransportControls } from "./components/TransportControls.js";
import { icon } from "./icons.js";
import { countdownAudio, flowOwnsDeck, isCountdownAudio } from "../util/flow.js";
import { LibraryPanel } from "./components/LibraryPanel.js";
import { scaleFader } from "./components/faderScale.js";
import { VolumeMoveControl } from "./components/VolumeMove.js";
import { DevicesPanel } from "./components/DevicesPanel.js";
import { ChatPanel } from "./components/ChatPanel.js";
import { RecentChats } from "./components/RecentChats.js";
import { ContactsPanel, DutyCard } from "./components/ContactsPanel.js";
import { ContactEditor } from "./components/ContactEditor.js";
import { newId, unconfirmed } from "../util/chat.js";
import { LEAD } from "../util/contacts.js";

type ViewKey = "overview" | "chat" | "player" | "schedule" | "console" | "contacts" | "devices" | "clock" | "system" | "logs";

// Note(yoochan.kim): the machine and its logs are two tabs, not one. A log line is
// long and there are hundreds of them, and sharing a page with the host's own
// readings left it a few rows deep — the one panel nobody can use in a strip.
const NAV: { key: ViewKey; label: string; icon: string }[] = [
  { key: "overview", label: "대시보드", icon: "grid" },
  { key: "chat", label: "채팅", icon: "chat" },
  { key: "player", label: "재생기", icon: "audio" },
  { key: "schedule", label: "자동 진행", icon: "music" },
  { key: "console", label: "X32", icon: "sliders" },
  { key: "contacts", label: "담당자", icon: "person" },
  { key: "devices", label: "기기", icon: "phone" },
  { key: "clock", label: "시계", icon: "clock" },
  { key: "system", label: "시스템", icon: "cpu" },
  { key: "logs", label: "로그", icon: "logs" },
];

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** The tab an address names, or nothing when it names none this build has. */
function viewOf(hash: string): ViewKey | null {
  const key = hash.replace(/^#/, "");
  return NAV.some((entry) => entry.key === key) ? (key as ViewKey) : null;
}

/**
 * A track's length for a column of them.
 *
 * Note(yoochan.kim): mm:ss rather than the list's "61분 25초". Right-aligned, the two
 * numbers in that form put 분 in a different place on every row. Past an hour the hours
 * lead (1:01:24): 173:24 does not read as a length.
 */
function lengthOf(seconds: number): string {
  const whole = Math.round(seconds);
  const pad = (value: number): string => String(value).padStart(2, "0");
  if (whole >= 3600) return `${Math.floor(whole / 3600)}:${pad(Math.floor((whole % 3600) / 60))}:${pad(whole % 60)}`;
  return `${Math.floor(whole / 60)}:${pad(whole % 60)}`;
}

/** Every attribute the dashboard needs before it can claim to show the device */
const ATTRIBUTES = [
  "playback", "volume", "mute", "loop", "song", "deck", "unlockWhenDone", "musicEndsAt", "tracks",
  "adminLock", "adminHold", "audioLock", "isAdmin", "flow", "schedule", "clockOffsetSec", "console",
] as const;

const REJECT_LABEL: Record<string, string> = {
  invalidValue: "값이 올바르지 않습니다",
  invalidPassword: "비밀번호가 올바르지 않습니다",
  notAdmin: "방송실에서만 할 수 있습니다",
  notWritable: "바꿀 수 없습니다",
  adminLocked: "관리자 잠금이 걸려 있습니다",
  deviceBusy: "바뀌는 중입니다",
  unknownTrack: "등록되지 않은 곡입니다",
  flowActive: "이미 도는 자동 진행이 있습니다",
  noFlow: "도는 자동 진행이 없습니다",
  windowPassed: "이미 지난 시각입니다",
  musicOutsideLock: "곡이 잠금 시간을 벗어납니다",
  deckSong: "앱에서 고르는 곡입니다",
  trackInUse: "쓰고 있는 곡입니다",
  unknownUpload: "재생기에 올리지 못했습니다",
  tooLarge: "300MB를 넘습니다",
  fetchFailed: "영상을 받지 못했습니다",
  fetchBusy: "다른 곡을 받고 있습니다",
  titleTaken: "같은 제목이 있습니다",
  unknownTarget: "서버가 모르는 요청입니다",
  protocolMismatch: "버전이 맞지 않습니다. 업데이트가 필요합니다",
  levelMatching: "볼륨 측정 중입니다",
  notMeasuring: "측정 중이 아닙니다",
  outOfReach: "볼륨 범위를 벗어납니다",
  consoleHeld: "다른 작업이 X32를 쓰고 있습니다",
  consoleSilent: "X32가 응답하지 않습니다",
  deckPlaying: "재생 중에는 곡을 바꿀 수 없습니다",
  deviceConnected: "접속 중인 기기는 삭제할 수 없습니다",
};

/** The most presets the media server keeps (volumePresets, at most 6: six fit one row on a phone). */
const MAX_PRESETS = 6;

/** How the deck's level is moved: by hand on the fader, or to a level over a time. Remembered per browser. */
type DeckMode = "fader" | "move";

function savedDeckMode(): DeckMode {
  try {
    return localStorage.getItem("deckMode") === "move" ? "move" : "fader";
  } catch {
    return "fader";
  }
}

/**
 * The device's state, but only once every attribute has arrived. Until then
 * there is nothing honest to draw, and filling the gaps with defaults would
 * show values the device never reported.
 */
function deviceOf(patch: StatePatch): { known: true; state: State } | { known: false } {
  return ATTRIBUTES.every((name) => patch[name] !== undefined)
    ? { known: true, state: patch as State }
    : { known: false };
}

/** The deck's second line: a lamp and a phrase, plus the flow chip when one plays. */
interface DeckMeta {
  el: HTMLElement;
  set(state: State, titles: Map<string, string>): void;
}

function deckMeta(): DeckMeta {
  const chip = el("span", { class: "chip chip--go is-hidden" });
  return {
    // Note(yoochan.kim): no lamp and no "정지됨". The key beside this is already
    // the state and the way to change it; a second telling can only disagree.
    el: el("div", { class: "deck__meta" }, [chip]),
    set(state) {
      const flow = state.flow;
      chip.classList.toggle("is-hidden", flow.phase !== "playing");
      if (flow.phase === "playing") chip.textContent = `자동 진행 ${flow.track.index}/${flow.track.total}`;
    },
  };
}

/**
 * The deck's mute, read the same way a console input is: the key says what
 * pressing it does, and while the deck is silent its level is red.
 */
function muteChip(onChange: (next: boolean) => void): { el: HTMLButtonElement; set(on: boolean, disabled: boolean): void } {
  let muted = false;
  const button = el("button", { class: "mute", type: "button", textContent: "음소거" });
  button.addEventListener("click", () => onChange(!muted));
  return {
    el: button,
    set(on, disabled) {
      muted = on;
      button.classList.toggle("on", on);
      button.textContent = on ? "음소거 해제" : "음소거";
      button.disabled = disabled;
    },
  };
}

export function renderDashboard(root: HTMLElement, onLoggedOut: () => void): void {
  const store = new Store();

  let stopStream: () => void = () => {};
  let noticeTimer = 0;
  const leave = (): void => {
    stopStream();
    onLoggedOut();
  };
  const guard = (promise: Promise<unknown>): void => {
    promise.catch((err) => {
      if (err instanceof UnauthorizedError) leave();
    });
  };

  // Note(yoochan.kim): Writes are relayed as attribute writes, the same shape the device speaks.
  const write = <K extends keyof State>(field: K, value: State[K]): void => {
    guard(deviceApi.write(field, value));
  };
  const sendVolume = throttle((value: number) => write("volume", value), 60);
  // Note(yoochan.kim): a desk fader is OSC over Wi-Fi, so a drag sends at most every 100ms, the last step always.
  const sendLevel = throttle(
    (input: string, db: number) => guard(deviceApi.invoke({ command: "setConsoleInputLevel", args: { input, db } })),
    100,
  );

  /** What the library holds, kept for the settings dialog to open onto. */
  let libraryTracks: Track[] = [];
  let tracksKnown = false;
  let deckSongIds = new Set<string>();
  /** Whether this server renames and deletes tracks: ready says, and the controls follow. */
  let canEditTracks = false;
  /** Tracks this screen asked to delete, so the one that asked is the one told it happened. */
  const deleting = new Set<string>();
  /** The settings dialog's rows while it is open, so a deletion takes its row with it. */
  const settingsRows = new Map<string, HTMLElement>();
  /** A fetch this screen started, so the one that asked is the one told it arrived. */
  let fetchAsked = false;

  /**
   * Drives one console input to its own level.
   *
   * Note(yoochan.kim): a re-send says so out loud. Nothing on screen changes — the
   * desk already reported the input as sounding — so without a word the press
   * looks like it missed.
   */
  const sendConsole = (input: string, resend: boolean): void => {
    guard(deviceApi.invoke({ command: "enableConsoleInput", args: { input } }));
    // Note(yoochan.kim): an input a person sets the level of has no level of its own to go back to.
    if (!resend || consoleState.find((entry) => entry.id === input)?.adjustable) return;
    const label = consoleState.find((entry) => entry.id === input)?.label ?? "입력";
    showNotice(`${label} 소리를 기준으로 되돌렸습니다`, true);
  };

  /**
   * Puts the whole desk back to where a service starts — the same command the
   * panel's two-finger press sends.
   *
   * Note(yoochan.kim): asked first, in the same words the panel uses. It moves the
   * masters, so the room hears it the moment it lands.
   */
  const initializeConsole = (): void => {
    askFirst.open({
      title: "본당 음향을 예배와 동일하게 변경하시겠습니까?",
      message: "외부입력은 꺼집니다.",
      action: "변경",
      tone: "go",
      onAction: () => {
        guard(deviceApi.invoke({ command: "initializeConsole", args: {} }));
        showNotice("본당 음향을 예배와 동일하게 맞췄습니다", true);
      },
    });
  };

  /**
   * A write to the calendar, and what it did. A refusal used to be swallowed by
   * `guard`, so a save the backend rejected left the dialog open saying nothing.
   */
  const written = (call: Promise<unknown>, done: string, failed: string): void => {
    call
      .then(() => {
        // Note(yoochan.kim): the new calendar is not read back here — it arrives as state,
        // to every screen at once, and this one is no more entitled than the rest.
        schedulePanel.closeEditor();
        schedulePanel.showMessage(done);
      })
      .catch((err) => {
        if (err instanceof UnauthorizedError) leave();
        else showNotice(err instanceof Error && err.message ? err.message : failed);
      });
  };

  // --- controls ---
  const transport = new TransportControls({ onToggle: (next) => write("playback", next) });
  const fader = new Fader({ onInput: sendVolume });
  scaleFader(fader.el);
  const mute = muteChip((next) => write("mute", next ? MuteState.MUTED : MuteState.UNMUTED));
  // Note(yoochan.kim): stopping a move is writing the level it has reached; the media server ends a move on any volume write.
  const mover = new VolumeMoveControl({
    onMove: (move) => guard(deviceApi.invoke({ command: "moveVolume", args: { move } })),
    onStop: () => write("volume", store.attribute("volume", 0)),
  });
  const schedulePanel = new SchedulePanel({
    onStart: (flowId) => {
      scheduleApi.start(flowId).catch((err) => {
        if (err instanceof UnauthorizedError) leave();
        else schedulePanel.showMessage(err instanceof Error ? err.message : "시작하지 못했습니다");
      });
    },
    onStop: () => guard(scheduleApi.stop()),
    onSave: (id, entry) => {
      written(scheduleApi.save(id, entry), "저장했습니다", "저장하지 못했습니다");
    },
    onDelete: (id) => {
      const name = (store.dashboard.device.schedule ?? []).find((entry) => entry.id === id)?.name;
      askFirst.open({
        title: name ? `‘${name}’${objectParticle(name)} 삭제하시겠습니까?` : "이 자동 진행을 삭제하시겠습니까?",
        message: "삭제한 자동 진행은 되돌릴 수 없습니다.",
        action: "삭제",
        tone: "danger",
        onAction: () => written(scheduleApi.remove(id), "삭제했습니다", "삭제하지 못했습니다"),
      });
    },
  });
  const dismissNote = (id: string): void => guard(deviceApi.invoke({ command: "dismissDeskNote", args: { id } }));
  const today = (): string => instantOf(church.now()).slice(0, 10);
  const consolePanel = new ConsolePanel({
    onEnable: (input, resend) => sendConsole(input, resend),
    onLevel: (input, db) => sendLevel(input, db),
    onInitialize: () => initializeConsole(),
    onDismissNote: dismissNote,
    today,
  });
  // Note(yoochan.kim): one dialog for the whole page's questions, so a second one
  // can never open behind the first. The alert is the exception that proves it: it
  // asks about something inside that dialog, so it has to stand over it.
  const confirm = new Modal();
  const askFirst = new Alert();
  const trackAdd = new TrackAdd({
    onAdd: (title, source) => guard(deviceApi.invoke({ command: "addTrack", args: { title, source } })),
    onAdded: () => {
      confirm.close();
      showNotice("추가했습니다", true);
    },
    onFetching: () => {
      fetchAsked = true;
      confirm.close();
    },
    onUnauthorized: () => leave(),
  });
  const libraryPanel = new LibraryPanel({
    onSelectSong: (id) => write("song", id),
    onPlayTrack: (id) => guard(deviceApi.invoke({ command: "selectTrack", args: { id } })),
    onSettings: () => openLibrarySettings(),
    onAdd: () => openTrackAdd(),
    onLoop: (loop) => {
      write("loop", loop);
      // Asked at the moment it is switched on: repeating audio has no end of its
      // own, and the answer belongs with the decision that created the question.
      if (loop) openMusicEnd();
    },
    onUnlockWhenDone: (on) => write("unlockWhenDone", on),
    onSetMusicEnd: () => openMusicEnd(),
    onMeasure: () => openLevelMatch(),
  });
  const levelMatch = new LevelMatchWindow({
    onStart: (args) => guard(deviceApi.invoke({ command: "matchTrackLevel", args })),
    onCommand: (command) => guard(deviceApi.invoke({ command, args: {} })),
    onConfirm: (alert) => askFirst.open(alert),
    onClose: () => confirm.close(),
  });
  // Note(yoochan.kim): what a finished measurement came to stays on the library until it has been opened here.
  const openLevelMatch = (): void => {
    levelMatch.opened();
    confirm.open("볼륨 튜닝", levelMatch.el, () => {
      levelMatch.closed();
      const phase = store.dashboard.device.levelMatch?.phase;
      if (phase !== "measuring" && phase !== "paused") libraryPanel.markMeasureSeen();
    }, [levelMatch.keys], "tn");
    // Note(yoochan.kim): no field taken for the person; the form opens as its mockup shows it.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  };
  /**
   * The library's settings: every track, the level it comes back at, and — for
   * the tracks the panel does not offer — its name and 삭제.
   *
   * Note(yoochan.kim): one dialog for the whole library rather than one per track. These
   * are read against each other — a level only means something next to the
   * others. Adding is a dialog of its own: it happens at once, where this one
   * waits for 저장.
   */
  const openLibrarySettings = (): void => {
    // Note(yoochan.kim): each box keeps the value this dialog opened onto. Compared against
    // the live list, a value somebody changed on another screen while this was open
    // would make an edit here look unchanged, and the write would be dropped without a word.
    const fields = new Map<string, { volume: HTMLInputElement; level: number; name: HTMLInputElement | null; title: string }>();
    const device = store.dashboard.device;
    // Note(yoochan.kim): said up front rather than learned from a refusal. The server
    // still decides, and refuses what this missed — a run in flight, say.
    const usedBy = (id: string): string => {
      if (device.deck?.source === "track" && device.deck.id === id) return "재생 중";
      const flows = (device.schedule ?? []).filter((entry) =>
        entry.parts.some((part) => part.kind === "music" && part.tracks.some((cue) => cue.id === id)));
      return flows.map((entry) => entry.name).join(", ");
    };
    // Note(yoochan.kim): a table with named columns, so a number says what it is and a
    // setting added later is one more column rather than a redrawing.
    const body = el("div", { class: "setlist setlist--edit" }, [
      el("div", { class: "setlist__r setlist__r--h" }, [
        el("span", {}),
        el("span", { textContent: "곡" }),
        el("span", { textContent: "길이" }),
        el("span", { textContent: "볼륨" }),
        el("span", {}),
      ]),
    ]);

    settingsRows.clear();
    let index = 0;
    const row = (track: Track): HTMLElement => {
      const volume = el("input", {
        class: "editor__input",
        type: "number",
        value: String(track.volume),
      }) as HTMLInputElement;
      volume.min = "0";
      volume.max = "100";

      // Note(yoochan.kim): the panel's own songs are named once, in ready, and keep their place.
      const editable = canEditTracks && !deckSongIds.has(track.id) && !isCountdownAudio(track);
      const name = editable
        ? el("input", { class: "editor__input editor__input--name", value: track.title }) as HTMLInputElement
        : null;
      name?.addEventListener("input", () => name.classList.remove("is-bad"));
      fields.set(track.id, { volume, level: track.volume, name, title: track.title });

      const use = editable ? usedBy(track.id) : "";
      const remove = el("button", { class: "textbtn textbtn--bad", type: "button", textContent: "삭제" });
      remove.addEventListener("click", () => askToDelete(track));

      index += 1;
      const line = el("div", { class: "setlist__r" }, [
        el("span", { class: "setlist__i num", textContent: String(index) }),
        el("div", { class: "setlist__t" }, [
          name ?? el("span", { class: "setlist__n", textContent: track.title }),
          ...(use ? [el("span", { class: "setlist__use", textContent: use, title: use })] : []),
        ]),
        el("span", { class: "setlist__d num", textContent: lengthOf(track.durationSec) }),
        // Note(yoochan.kim): the speaker names the number on a phone, where the column headings go; a wide screen keeps them.
        el("span", { class: "setlist__vol", title: "볼륨" }, [icon("speaker", 14), volume]),
        editable && !use ? remove : el("span", {}),
      ]);
      settingsRows.set(track.id, line);
      return line;
    };

    // Note(yoochan.kim): the same two groups the list is drawn in. Eight flat rows say the
    // tracks are alike; two of them can be reached from the wall and six cannot.
    const panelSongs = libraryTracks.filter((track) => deckSongIds.has(track.id));
    const gated = libraryTracks.filter((track) => !deckSongIds.has(track.id) && !isCountdownAudio(track));
    const counts = countdownAudio(libraryTracks);
    body.append(...panelSongs.map(row));
    if (gated.length > 0) {
      body.append(el("div", { class: "setlist__g" }, [
        el("span", { class: "icon" }, [icon("lock", 13)]),
        el("span", { textContent: "잠금 필요" }),
      ]));
      body.append(...gated.map(row));
    }
    // Note(yoochan.kim): a countdown's audio keeps its name and place; its level is how loud the band hears it.
    if (counts.length > 0) {
      body.append(el("div", { class: "setlist__g" }, [
        el("span", { class: "icon" }, [icon("clock", 13)]),
        el("span", { textContent: "카운트다운" }),
      ]));
      body.append(...counts.map(row));
    }

    const close = el("button", { class: "btn", type: "button", textContent: "닫기" });
    close.addEventListener("click", () => confirm.close());
    const save = el("button", { class: "btn btn--go", type: "button", textContent: "저장" });
    save.addEventListener("click", () => {
      // Note(yoochan.kim): a name left empty is marked where it is, and nothing is sent.
      const unnamed = [...fields.values()].filter(({ name }) => name !== null && name.value.trim() === "");
      unnamed.forEach(({ name }) => name!.classList.add("is-bad"));
      if (unnamed.length > 0) return;

      confirm.close();
      // Only what actually moved: an untouched track needs no write, and every
      // write is a broadcast to every screen. A track deleted meanwhile is skipped.
      for (const [id, { volume, level, name, title }] of fields) {
        if (!libraryTracks.some((track) => track.id === id)) continue;
        const asked = Math.round(Number(volume.value));
        if (Number.isFinite(asked) && asked >= 0 && asked <= 100 && asked !== level) {
          guard(deviceApi.invoke({ command: "setTrackVolume", args: { id, volume: asked } }));
        }
        const renamed = name?.value.trim();
        if (renamed && renamed !== title) {
          guard(deviceApi.invoke({ command: "renameTrack", args: { id, title: renamed } }));
        }
      }
    });
    confirm.open("곡 설정", body, () => settingsRows.clear(), [close, save], "lg");
  };

  /** Deleting one track, asked over the settings dialog in the words Apple and Material use. */
  const askToDelete = (track: Track): void => {
    askFirst.open({
      title: `‘${track.title}’${objectParticle(track.title)} 삭제하시겠습니까?`,
      message: "음원 파일도 함께 지워집니다. 삭제한 곡은 되돌릴 수 없습니다.",
      action: "삭제",
      tone: "danger",
      onAction: () => {
        deleting.add(track.id);
        guard(deviceApi.invoke({ command: "deleteTrack", args: { id: track.id } }));
      },
    });
  };

  /** The dialog that adds a track, from a file or from YouTube. */
  const openTrackAdd = (): void => {
    trackAdd.reset();
    trackAdd.setKnown(libraryTracks.map((track) => track.id));
    const close = el("button", { class: "btn", type: "button", textContent: "닫기" });
    close.addEventListener("click", () => confirm.close());
    confirm.open("곡 추가", trackAdd.el, () => trackAdd.reset(), [close, trackAdd.addKey], "md");
  };

  /**
   * When the music should stop.
   *
   * Note(yoochan.kim): offered as durations rather than a clock, because the question
   * being answered is "how much longer", and the person asking is standing at
   * the desk with the music already playing.
   */
  const openMusicEnd = (): void => {
    const body = el("div", { class: "whens" });
    for (const minutes of [10, 20, 30, 60]) {
      const key = el("button", { class: "btn", type: "button", textContent: `${minutes}분 뒤` });
      key.addEventListener("click", () => {
        confirm.close();
        write("musicEndsAt", { kind: "at", at: instantOf(new Date(church.now().getTime() + minutes * 60_000)) });
      });
      body.append(key);
    }
    // Note(yoochan.kim): saying "until the gate opens" is an answer, not a refusal to
    // answer — so it is a key here and it silences the warning, while closing
    // the dialog leaves the question open and the warning standing.
    const untilGate = el("button", { class: "btn btn--wide", type: "button", textContent: "관리자 잠금이 풀릴 때까지" });
    untilGate.addEventListener("click", () => {
      confirm.close();
      write("musicEndsAt", { kind: "withHold" });
    });
    body.append(untilGate);
    confirm.open("음악을 언제 멈추시겠습니까", body, () => {}, [], "sm");
  };

  /**
   * 재생기 설정: how long the deck fades, the volume presets 이동 offers, and the X32 buses a countdown goes to.
   *
   * Note(yoochan.kim): drawn as 곡 설정 is, hairline rows written together by 저장, since
   * these too are read against each other. Times are seconds here and milliseconds on
   * the wire.
   */
  const openDeckSettings = (): void => {
    const device = store.dashboard.device;
    const fadeRange = ATTRIBUTE_RANGES.fadeInMs.range;
    const seconds = (ms: number): string => (ms / 1000).toFixed(1);
    const box = (value: string): HTMLInputElement => {
      const input = el("input", { class: "editor__input", type: "number", value, inputMode: "decimal" }) as HTMLInputElement;
      input.addEventListener("input", () => input.classList.remove("is-bad"));
      return input;
    };
    const unit = (input: HTMLInputElement, word: string): HTMLElement =>
      el("span", { class: "dset__v" }, [input, el("span", { textContent: word })]);

    const fadeIn = box(device.fadeInMs === undefined ? "" : seconds(device.fadeInMs));
    const fadeOut = box(device.fadeOutMs === undefined ? "" : seconds(device.fadeOutMs));
    const presets = (device.volumePresets ?? []).map((move) => ({ to: box(String(move.to)), over: box(seconds(move.overMs)) }));

    const list = el("div", {});
    const add = el("button", { class: "textbtn dset__add", type: "button" }, [icon("plus", 16), el("span", { textContent: "프리셋 추가" })]);
    const drawPresets = (): void => {
      list.replaceChildren(...presets.map((preset, index) => {
        const remove = el("button", { class: "textbtn textbtn--bad", type: "button", textContent: "삭제" });
        remove.addEventListener("click", () => {
          presets.splice(index, 1);
          drawPresets();
        });
        return el("div", { class: "dset__p" }, [
          el("span", { class: "num", textContent: String(index + 1) }),
          el("span", { class: "dset__v" }, [preset.to, el("span", { textContent: "으로" }), preset.over, el("span", { textContent: "초" })]),
          remove,
        ]);
      }));
      add.classList.toggle("is-hidden", presets.length >= MAX_PRESETS);
    };
    add.addEventListener("click", () => {
      // Note(yoochan.kim): a new one starts at the level sounding now, the one a person is most likely moving from.
      presets.push({ to: box(String(store.attribute("volume", 0))), over: box("2.0") });
      drawPresets();
    });
    drawPresets();

    const close = el("button", { class: "btn", type: "button", textContent: "닫기" });
    close.addEventListener("click", () => confirm.close());
    const save = el("button", { class: "btn btn--go", type: "button", textContent: "저장" }) as HTMLButtonElement;

    // Note(yoochan.kim): a server that does not tell its buses shows no list of them.
    const offered = device.countdownBuses ?? [];
    const busesOn = new Set(offered.filter((bus) => bus.on).map((bus) => bus.bus));
    const busRows = offered.map((bus) => {
      const tick = el("span", { class: "lib__box" });
      const row = el("button", { class: "editor__pick", type: "button" }, [
        tick,
        el("span", { class: "editor__pick-n" }, [
          el("span", { class: "editor__pick-k", textContent: bus.label }),
          el("small", { textContent: `Bus ${bus.bus}` }),
        ]),
      ]);
      const draw = (): void => {
        const on = busesOn.has(bus.bus);
        row.classList.toggle("on", on);
        row.setAttribute("aria-pressed", String(on));
        tick.replaceChildren(...(on ? [icon("check", 13)] : []));
      };
      row.addEventListener("click", () => {
        if (!busesOn.delete(bus.bus)) busesOn.add(bus.bus);
        draw();
        // Note(yoochan.kim): one bus at least, as the server asks.
        save.disabled = busesOn.size === 0;
      });
      draw();
      return row;
    });

    const body = el("div", { class: "dset" }, [
      el("div", { class: "dset__r" }, [el("span", { class: "dset__l", textContent: "페이드 인" }), unit(fadeIn, "초")]),
      el("div", { class: "dset__r" }, [el("span", { class: "dset__l", textContent: "페이드 아웃" }), unit(fadeOut, "초")]),
      el("div", { class: "dset__h", textContent: "볼륨 프리셋" }),
      list,
      add,
      ...(busRows.length > 0
        ? [
          el("div", { class: "dset__h dset__h--box", textContent: "카운트다운을 보낼 버스" }),
          el("div", { class: "editor__group" }, busRows),
        ]
        : []),
    ]);

    save.addEventListener("click", () => {
      // Note(yoochan.kim): a value out of range is marked where it is, and nothing is sent.
      const read = (input: HTMLInputElement, ok: (value: number) => boolean): number | null => {
        const value = Number(input.value);
        const good = input.value.trim() !== "" && Number.isFinite(value) && ok(value);
        input.classList.toggle("is-bad", !good);
        return good ? value : null;
      };
      const inSec = read(fadeIn, (s) => s * 1000 >= fadeRange.min && s * 1000 <= fadeRange.max);
      const outSec = read(fadeOut, (s) => s * 1000 >= fadeRange.min && s * 1000 <= fadeRange.max);
      const moves = presets.map((preset) => ({
        to: read(preset.to, (to) => Number.isInteger(to) && to >= 0 && to <= 100),
        over: read(preset.over, (s) => s >= 0 && s <= 60),
      }));
      if (inSec === null || outSec === null || moves.some((move) => move.to === null || move.over === null)) return;

      confirm.close();
      // Only what moved: every write is a broadcast to every screen.
      const inWire = Math.round(inSec * 1000);
      const outWire = Math.round(outSec * 1000);
      if (inWire !== device.fadeInMs) write("fadeInMs", inWire);
      if (outWire !== device.fadeOutMs) write("fadeOutMs", outWire);
      const nextPresets = moves.map((move) => ({ to: move.to!, overMs: Math.round(move.over! * 1000) }));
      if (JSON.stringify(nextPresets) !== JSON.stringify(device.volumePresets ?? [])) write("volumePresets", nextPresets);
      if (offered.some((bus) => bus.on !== busesOn.has(bus.bus))) {
        guard(deviceApi.invoke({ command: "setCountdownBuses", args: { buses: [...busesOn] } }));
      }
    });
    confirm.open("재생기 설정", body, () => {}, [close, save], "fit");
  };

  /** Granting or taking away a device's admin, asked first in the words of what it lets that device do. */
  const askDeviceAdmin = (target: KnownDevice, admin: boolean): void => {
    askFirst.open(admin
      ? {
        title: `‘${target.name}’에 관리자 권한을 주시겠습니까?`,
        message: "이 기기는 비밀번호 없이 관리자로 접속하고, 관리자 잠금 중에도 앱으로 재생기를 쓸 수 있습니다.",
        action: "권한 주기",
        tone: "go",
        onAction: () => guard(deviceApi.invoke({ command: "grantDeviceAdmin", args: { id: target.id } })),
      }
      : {
        title: `‘${target.name}’의 관리자 권한을 빼시겠습니까?`,
        message: "이 기기는 바로 일반 기기로 돌아가고, 관리자 잠금 중에는 앱으로 재생기를 쓸 수 없습니다.",
        action: "권한 빼기",
        tone: "danger",
        onAction: () => guard(deviceApi.invoke({ command: "revokeDeviceAdmin", args: { id: target.id } })),
      });
  };
  const askForgetDevice = (target: KnownDevice): void => {
    askFirst.open({
      title: `‘${target.name}’${objectParticle(target.name)} 삭제하시겠습니까?`,
      message: target.admin
        ? "목록에서 빠지고 관리자 권한도 없어집니다. 다시 접속하면 새 기기로 올라옵니다."
        : "목록에서 빠집니다. 다시 접속하면 새 기기로 올라옵니다.",
      action: "삭제",
      tone: "danger",
      onAction: () => guard(deviceApi.invoke({ command: "forgetDevice", args: { id: target.id } })),
    });
  };
  const devicesPanel = new DevicesPanel({ onAdmin: askDeviceAdmin, onForget: askForgetDevice });

  const systemPanel = new SystemPanel({
    onOpenFile: (title, body) => confirm.open(title, body, () => {}, [], "lg"),
  });
  const church = new ChurchClock();
  const clockPanel = new ClockPanel({
    clock: church,
    onOffset: (offsetSec) => write("clockOffsetSec", offsetSec),
  });
  const openContact = (id: string): void => {
    const setup = store.dashboard.device.contacts;
    if (!setup) return;
    const service = setup.services.find((each) => each.id === id);
    const role = id === LEAD.id ? LEAD.role : service?.role;
    const editor = new ContactEditor(id, setup);
    const remove = el("button", { class: "textbtn textbtn--bad", type: "button", textContent: "삭제" });
    remove.addEventListener("click", () =>
      askFirst.open({
        title: `‘${role}’ 담당자를 삭제하시겠습니까?`,
        message: service?.hours.length ? "이 시간에는 총괄이 담당합니다." : "삭제한 담당자는 되돌릴 수 없습니다.",
        action: "삭제",
        tone: "danger",
        onAction: () => {
          const latest = store.dashboard.device.contacts ?? setup;
          confirm.close();
          write("contacts", { ...latest, services: latest.services.filter((each) => each.id !== id) });
        },
      }));
    const close = el("button", { class: "btn", type: "button", textContent: "닫기" });
    close.addEventListener("click", () => confirm.close());
    const save = el("button", { class: "btn btn--go", type: "button", textContent: "저장" });
    save.addEventListener("click", () => {
      // Note(yoochan.kim): onto the setup as it stands now, so what another screen saved meanwhile is kept.
      const next = editor.save(store.dashboard.device.contacts ?? setup);
      if (!next) return;
      confirm.close();
      write("contacts", next);
    });
    const left = el("span", { class: "editor__danger" }, [...(service ? [remove] : []), editor.warning]);
    confirm.open(role ? `${role} 담당자` : "담당자 추가", editor.el, () => {}, [left, close, save], "md");
  };
  const contactsPanel = new ContactsPanel({
    now: () => church.now(),
    onChoose: (id) => guard(deviceApi.invoke({ command: "chooseContact", args: { id } })),
    onEdit: openContact,
    onAdd: () => openContact(newId()),
  });
  const confirmChat = (device: string, upTo: string): void =>
    guard(deviceApi.invoke({ command: "confirmChat", args: { device, upTo } }));
  const chatPanel = new ChatPanel({
    onConfirm: confirmChat,
    onSend: (device, id, text) => guard(deviceApi.invoke({ command: "sendChatTo", args: { device, id, text } })),
  });
  const navUnread = el("span", { class: "unread is-hidden" });
  const flowPanel = new FlowPanel({
    onStart: (flowId) => {
      scheduleApi.start(flowId).catch((err) => {
        if (err instanceof UnauthorizedError) leave();
      });
    },
    onSkip: (flowId) => guard(scheduleApi.skip(flowId)),
    onStop: () => guard(scheduleApi.stop()),
    onGoto: () => setView("schedule"),
  });

  // --- deck readouts ---
  const deckSong = el("div", { class: "deck__song", textContent: BLANK });
  const meta = deckMeta();
  // Note(yoochan.kim): a placeholder until the first beat, never a time — the
  // browser's own clock is the one reading that must not appear here.
  const clockVal = el("div", { class: "clock__v", textContent: "--:--" });
  const clockDrift = el("div", { class: "clock__d" });

  // --- topbar ---
  const topDate = el("div", { class: "clock__date num" });
  // Note(yoochan.kim): The gate is toggled here and only here: press the chip, the server answers.
  const lockValue = el("span", { class: "gate__l" });
  const gate = el("button", { class: "gate", type: "button" }, [
    el("span", { class: "led led--off" }),
    lockValue,
  ]);
  let adminLocked = false;
  // Note(yoochan.kim): The gate only moves if you mean it: hold until the chip fills.
  holdToFire(gate, () => write("adminLock", !adminLocked));
  // Note(yoochan.kim): the gate lapses on its own within the hour, so what is left of it is
  // shown rather than left to be discovered when the panel comes back to life.
  const holdLeft = el("span", { class: "hold__l num" });
  const extend = el("button", { class: "btn btn--small", type: "button", textContent: "+30분" });
  extend.addEventListener("click", () => guard(deviceApi.invoke({ command: "extendAdminHold", args: {} })));
  const holdRow = el("div", { class: "hold is-hidden" }, [holdLeft, extend]);
  let holdEndsAt: Date | null = null;
  const renderHold = (): void => {
    holdRow.classList.toggle("is-hidden", holdEndsAt === null);
    if (!holdEndsAt) return;
    const left = Math.max(0, Math.round((holdEndsAt.getTime() - church.now().getTime()) / 1000));
    holdLeft.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} 뒤 해제`;
    holdRow.classList.toggle("is-soon", left <= 300);
  };
  const notice = el("span", { class: "notice" });
  // Note(yoochan.kim): Light while setting up, dark during a service. Remembered per browser.
  const SUN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>';
  const theme = el("button", { class: "nav__tab themebtn", type: "button" });
  const applyTheme = (mode: string): void => {
    document.documentElement.dataset.theme = mode;
    theme.innerHTML = `<span class="icon">${mode === "dark" ? SUN : MOON}</span><span>${mode === "dark" ? "밝게" : "어둡게"}</span>`;
    localStorage.setItem("theme", mode);
  };
  applyTheme(document.documentElement.dataset.theme ?? "light");
  theme.addEventListener("click", () =>
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"),
  );
  // Note(yoochan.kim): shaped like a tab, because it stands in the same column as
  // them — an icon and a word on the same left margin as everything above.
  const logout = el("button", { class: "nav__tab", type: "button" }, [
    icon("logout", 15),
    el("span", { textContent: "로그아웃" }),
  ]);
  logout.addEventListener("click", () => authApi.logout().finally(leave));

  /** A link naming the tab that owns the block it sits in. */
  const goto = (key: Exclude<ViewKey, "overview">, atRight = false): HTMLElement => {
    const go = el("button", {
      class: "goto",
      type: "button",
      textContent: `${NAV.find((entry) => entry.key === key)!.label} 탭`,
    });
    if (atRight) go.setAttribute("style", "margin-left:auto");
    go.addEventListener("click", () => setView(key));
    return go;
  };
  const dutyCard = new DutyCard(goto("contacts"));
  const recentChats = new RecentChats({
    onConfirm: confirmChat,
    onDismiss: (device, upTo) => guard(deviceApi.invoke({ command: "dismissChat", args: { device, upTo } })),
    onOpen: (device) => {
      chatPanel.open(device);
      setView("chat");
    },
  }, goto("chat"));

  // Note(yoochan.kim): the desk's inputs — how many and what they are called —
  // come with the state, so rewiring or renaming one is a media-server change
  const consoleStrip = el("div", {});
  const deskBands = new DeskBands(dismissNote, today);
  let consoleReachable = false;
  let consoleState: State["console"] = [];
  let deskHeld = new Set<string>();

  const renderConsoleRows = (): void => {
    const heard = consoleState.some((input) => input.state.kind === "read");
    x32Led.className = `led ${consoleReachable && heard ? "led--go" : "led--bad"}`;
    x32Conn.textContent = !consoleReachable ? "알 수 없음" : heard ? "연결됨" : "응답 없음";

    consoleStrip.replaceChildren(
      ...consoleState.map((input) => {
        const on = input.state.kind === "read" && input.state.on;
        const button = unmuteButton(input, consoleReachable, (resend) => sendConsole(input.id, resend));
        const held = input.strips?.some((strip) => deskHeld.has(strip)) === true;

        return el("div", { class: `chrow${on ? " on" : ""}` }, [
          el("span", { class: "chrow__n" }, [input.label, ...(held ? [heldChip()] : [])]),
          meter(input),
          levelText(input),
          el("span", {}),
          button,
        ]);
      }),
    );
  };
  const x32Led = el("span", { class: "led led--go" });
  const x32Conn = el("span", { textContent: BLANK });
  const sysBars = el("div", {});
  const sysLog = el("div", { class: "log log--sum" });

  // --- views ---
  const songRadios = el("div", { class: "radios" });
  const renderSongRadios = (state: State): void => {
    const held = flowOwnsDeck(state.flow) || state.deck.source === "track";
    songRadios.replaceChildren(
      ...[...songTitles.entries()].map(([id, title]) => {
        const selected = !held && id === state.song;
        const row = el("button", { class: selected ? "on" : "", type: "button" }, [
          el("span", { class: "r" }),
          title,
        ]) as HTMLButtonElement;
        // Note(yoochan.kim): while it plays, another song waits for a pause, as the device has it (the user's list, 2026-12).
        row.disabled = state.audioLock || flowOwnsDeck(state.flow) || (state.playback === "playing" && !selected);
        if (!selected) row.addEventListener("click", () => write("song", id));
        return row;
      }),
    );
  };

  // Note(yoochan.kim): how the level is moved, and the deck's own settings, at the card's top
  // right (mockup, 2026-12-11). 이동 has no fader: 목표, 시간 and [이동] stand where it was.
  let deckMode = savedDeckMode();
  let canMove = false;
  const modeKeys = new Map<DeckMode, HTMLButtonElement>();
  const modeSwitch = el("div", { class: "segctl" }, (["fader", "move"] as const).map((mode) => {
    const key = el("button", { type: "button", textContent: mode === "fader" ? "페이더" : "이동" });
    key.addEventListener("click", () => setDeckMode(mode));
    modeKeys.set(mode, key);
    return key;
  }));
  const deckCog = el("button", { class: "lib__cog", type: "button", title: "재생기 설정" }, [icon("cog", 16)]);
  deckCog.addEventListener("click", () => openDeckSettings());
  const deckTools = el("div", { class: "deck__tools is-hidden" }, [modeSwitch, deckCog]);
  // Note(yoochan.kim): a speaker rather than the word. The row already reads as
  // a level — a slider, a number, a mute key — so the label was only telling
  // the reader something the shape of the row had said already.
  const volIcon = el("span", { class: "volrow__l", title: "볼륨" }, [icon("volume", 22)]);
  const volrow = el("div", { class: "volrow" });
  const presetSlot = el("div", {}, [mover.presetRow]);
  const moveBox = el("div", { class: "movebox" });
  const narrow = window.matchMedia("(max-width: 767px)");
  let volrowShape = "";
  const renderVolrow = (): void => {
    const move = canMove && deckMode === "move";
    modeKeys.forEach((key, mode) => key.classList.toggle("on", mode === deckMode));
    // Note(yoochan.kim): laid out again only when its shape changes. Every patch calls this, and moving 목표 or 시간 lost the box being typed into after one key.
    const shape = `${move}:${narrow.matches}`;
    if (shape === volrowShape) return;
    volrowShape = shape;
    volrow.classList.toggle("volrow--move", move);
    presetSlot.classList.toggle("is-hidden", !move || !narrow.matches);
    if (!move) {
      volrow.replaceChildren(volIcon, fader.el, fader.valueEl, mute.el);
      return;
    }
    // Note(yoochan.kim): on a phone 음소거 is already a full-width key under the row, so [이동] stands beside it.
    if (narrow.matches) {
      volrow.replaceChildren(volIcon, mover.fields, fader.valueEl, el("div", { class: "volrow__pair" }, [mover.go, mute.el]));
      presetSlot.replaceChildren(mover.presetRow);
    } else {
      mover.fields.append(mover.go);
      // Note(yoochan.kim): the presets join the row, beside the fields where it has room and under them where not (the user, 2026-12-16).
      moveBox.replaceChildren(mover.fields, mover.presetRow);
      volrow.replaceChildren(volIcon, moveBox, fader.valueEl, mute.el);
    }
  };
  const setDeckMode = (mode: DeckMode): void => {
    deckMode = mode;
    try {
      localStorage.setItem("deckMode", mode);
    } catch {
      // A private window keeps no settings; the mode still changes for this page.
    }
    renderVolrow();
  };
  narrow.addEventListener("change", renderVolrow);
  renderVolrow();

  const dashDeck = el("div", { class: "deck" }, [
    // Note(yoochan.kim): the chip is a line of its own, not stacked under the title inside
    // this row. Stacked, the block beside the play key was two lines tall and the
    // key centred on the pair, leaving the song title riding well above it.
    el("div", { class: "deck__top" }, [
      transport.el,
      deckSong,
      deckTools,
    ]),
    meta.el,
    volrow,
    presetSlot,
    // Note(yoochan.kim): inside the card. Beside it, the rule floated on the page.
    el("div", { class: "deck__songs" }, [songRadios]),
  ]);

  /**
   * Where the deck sits on each page that shows it.
   *
   * Note(yoochan.kim): one deck, not two. Its transport, fader, mute and song list
   * are single controls wired to one stream of state — built twice they would be
   * two things to keep in step, and the moment they disagreed the panel would be
   * lying about what is playing. Only one view is ever on screen, so the deck is
   * moved into whichever that is.
   */
  const deckOnOverview = el("div", { class: "deck-slot" }, [dashDeck]);
  const deckOnPlayer = el("div", { class: "deck-slot deck-slot--wide" });

  const chatAndDesk = el("div", { class: "pair" }, [
    recentChats.el,
    el("div", { class: "x32" }, [
      el("div", { class: "x32__h" }, [
        el("b", { textContent: "X32 콘솔" }),
        el("span", { class: "x32__link" }, [x32Conn, x32Led]),
        goto("console", true),
      ]),
      deskBands.el,
      consoleStrip,
    ]),
  ]);

  const views: Record<ViewKey, HTMLElement> = {
    overview: el("section", { class: "view" }, [
      el("div", { class: "head" }, [
        deckOnOverview,
        el("div", { class: "ckcol" }, [
          dutyCard.el,
          el("div", { class: "clock" }, [
            el("div", { class: "clock__t" }, [el("span", { textContent: "교회 시각" }), goto("clock")]),
            el("div", { class: "clock__b" }, [clockVal]),
            topDate,
            clockDrift,
          ]),
        ]),
      ]),
      flowPanel.el,
      chatAndDesk,
      el("div", { class: "sum" }, [
        el("div", {}, [
          el("div", { class: "sum__t" }, [el("span", { textContent: "시스템" }), goto("system")]),
          sysBars,
        ]),
        el("div", {}, [
          el("div", { class: "sum__t" }, [el("span", { textContent: "미디어 서버 로그" }), goto("logs")]),
          sysLog,
        ]),
      ]),
    ]),
    chat: el("section", { class: "view" }, [chatPanel.el]),
    contacts: el("section", { class: "view" }, [contactsPanel.el]),
    schedule: el("section", { class: "view" }, [schedulePanel.el, ...schedulePanel.below()]),
    console:el("section", { class: "view" }, [consolePanel.el]),
    clock: el("section", { class: "view" }, [clockPanel.el]),
    devices: el("section", { class: "view" }, [devicesPanel.el]),
    player: el("section", { class: "view" }, [
      el("div", { class: "player" }, [deckOnPlayer, libraryPanel.el]),
    ]),
    system: el("section", { class: "view" }, [systemPanel.el]),
    logs: el("section", { class: "view" }, [systemPanel.logEl]),
  };

  const navButtons = new Map<ViewKey, HTMLButtonElement>();
  // Note(yoochan.kim): no title bar — the sidebar already says which tab this is.
  const setView = (key: ViewKey): void => {
    navButtons.forEach((button, k) => button.classList.toggle("is-active", k === key));
    (Object.keys(views) as ViewKey[]).forEach((k) => views[k].classList.toggle("is-hidden", k !== key));
    // The one deck goes to the page being opened; see the note where the slots are made.
    (key === "player" ? deckOnPlayer : deckOnOverview).append(dashDeck);
    if (key === "chat") chatPanel.shown();
    // A tab title takes a string and nothing else, so this one separator is a
    // character. A plain hyphen: no dashes anywhere a reader sees.
    document.title = `${NAV.find((entry) => entry.key === key)?.label ?? ""} - 미디어 관리자`;
    topTitle.textContent = NAV.find((entry) => entry.key === key)?.label ?? "";
    // Note(yoochan.kim): in the address, so a reload comes back to the tab it was on. A
    // dashboard is left open on the log or the desk for an hour at a time, and
    // refreshing to see something is not asking to be sent home.
    if (viewOf(location.hash) !== key) history.replaceState(null, "", `#${key}`);
  };

  const nav = el(
    "nav",
    { class: "nav" },
    NAV.map((entry) => {
      const button = el("button", { class: "nav__tab", type: "button" }, [
        icon(entry.icon, 15),
        el("span", { textContent: entry.label }),
        ...(entry.key === "chat" ? [navUnread] : []),
      ]);
      button.addEventListener("click", () => {
        setView(entry.key);
        closeMenu();
      });
      navButtons.set(entry.key, button);
      return button;
    }),
  );

  // Note(yoochan.kim): what belongs to the dashboard rather than to one tab. The
  // bar across the top had nothing left in it once these moved, so it is gone.
  const side = el("aside", { class: "side" }, [gate, holdRow, nav, el("div", { class: "side__gap" }), theme, logout]);
  // Note(yoochan.kim): on a phone the side becomes a panel opened from the top bar (shadcn's sheet under 768px), and the gate,
  // the one control that must never be a tap away, stands in the bar itself, as Linear keeps its main key there.
  const app = el("div", { class: "app" });
  const scrim = el("div", { class: "scrim" });
  const menuKey = el("button", { class: "topbar__menu", type: "button", title: "메뉴" }, [icon("menu", 18)]);
  const topTitle = el("b", { class: "topbar__t" });
  const topbar = el("header", { class: "topbar" }, [menuKey, topTitle]);
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key === "Escape") closeMenu();
  };
  function closeMenu(): void {
    app.classList.remove("is-menu");
    document.removeEventListener("keydown", onEscape);
  }
  menuKey.addEventListener("click", () => {
    app.classList.add("is-menu");
    document.addEventListener("keydown", onEscape);
  });
  scrim.addEventListener("click", closeMenu);
  const phone = window.matchMedia("(max-width: 767px)");
  const placeGate = (): void => {
    if (phone.matches) {
      topbar.append(gate, holdRow);
      return;
    }
    side.insertBefore(gate, nav);
    side.insertBefore(holdRow, nav);
    closeMenu();
  };
  phone.addEventListener("change", placeGate);
  placeGate();

  app.append(
    side,
    scrim,
    el("div", { class: "main" }, [
      topbar,
      // Note(yoochan.kim): every view, taken from the map rather than listed by
      // hand. Written out one by one, a new tab is a section that exists and is
      // never mounted — and the deck, moved into it, left the page altogether.
      el("main", { class: "page" }, Object.values(views)),
    ]),
    confirm.el,
    askFirst.el,
  );
  root.replaceChildren(
    app,
    // Note(yoochan.kim): last, and outside the shell. A dialog opens deeper in the
    // tree than this sat, and later siblings win however high a z-index the
    // earlier one is given — a refusal hidden behind the dialog that caused it
    // is a refusal nobody reads.
    notice,
  );

  setView(viewOf(location.hash) ?? "overview");
  // The address is the tab, so the browser's own back and forward move between them.
  window.addEventListener("hashchange", () => setView(viewOf(location.hash) ?? "overview"));

  church.start((now) => {
    topDate.textContent = `${now.getMonth() + 1}월 ${now.getDate()}일 (${WEEKDAYS[now.getDay()]})`;
    clockVal.replaceChildren(hhmmOf(now), el("s", { textContent: `:${ssOf(now)}` }));
    flowPanel.setNow(now);
    schedulePanel.setNow(now);
    renderHold();
    recentChats.setToday(today());
    chatPanel.setToday(today());
  });

  /** Shows why something did nothing, rather than leaving it looking broken. */
  const showNotice = (text: string, done = false): void => {
    notice.textContent = text;
    notice.classList.toggle("is-ok", done);
    notice.classList.add("on");
    window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => notice.classList.remove("on"), 4000);
  };

  const showRejection = (rejection: Rejection): void => {
    showNotice(REJECT_LABEL[rejection.reason] ?? `거부됐습니다: ${rejection.reason}`);
  };

  const renderLink = (link: Link): void => {
    x32Led.className = `led ${link.connected ? "led--go" : "led--bad"}`;
    x32Conn.textContent = link.connected ? "연결됨" : "알 수 없음";
    consolePanel.setReachable(link.connected);
    consoleReachable = link.connected;
    renderConsoleRows();

    if (!link.connected) return;
    if (!link.accepted) {
      showRejection({ target: "hello", reason: "protocolMismatch" });
    }
    // Note(yoochan.kim): the panel's songs are fixed for the connection, so they are applied
    // once here rather than re-read on every state patch.
    songTitles = new Map(link.songs.map((song) => [song.id, song.title]));
    deckSongIds = new Set(link.songs.map((song) => song.id));
    libraryPanel.setTracks(libraryTracks, [...deckSongIds]);
    // Note(yoochan.kim): a server that does not implement these shows no key for them.
    libraryPanel.setCanAdd(link.commands.includes("addTrack"));
    libraryPanel.setCanMeasure(link.commands.includes("matchTrackLevel") && link.commands.includes("applyLevelMatch"));
    canEditTracks = link.commands.includes("renameTrack") && link.commands.includes("deleteTrack");
    canMove = link.commands.includes("moveVolume");
    deckTools.classList.toggle("is-hidden", !canMove);
    renderVolrow();
    devicesPanel.setCommands(link.commands.includes("grantDeviceAdmin"), link.commands.includes("forgetDevice"));
    const hasChat = link.commands.includes("sendChatTo");
    navButtons.get("chat")?.classList.toggle("is-hidden", !hasChat);
    recentChats.el.classList.toggle("is-hidden", !hasChat);
    chatAndDesk.classList.toggle("pair", hasChat);
    const hasContacts = link.commands.includes("chooseContact");
    navButtons.get("contacts")?.classList.toggle("is-hidden", !hasContacts);
    dutyCard.el.classList.toggle("is-hidden", !hasContacts);
  };

  let songTitles = new Map<string, string>();
  let trackTitles = new Map<string, string>();

  /** The library as last reported. Tracks come and go while the page is open. */
  const applyTracks = (tracks: Track[]): void => {
    const before = new Set(libraryTracks.map((track) => track.id));
    const added = tracks.filter((track) => !before.has(track.id));
    const gone = [...before].filter((id) => !tracks.some((track) => track.id === id));
    if (tracksKnown) {
      // Note(yoochan.kim): told on the screen that asked, and only there.
      if (!trackAdd.onTracks(added) && added.length > 0 && fetchAsked) {
        fetchAsked = false;
        showNotice("추가했습니다", true);
      }
      for (const id of gone) {
        settingsRows.get(id)?.remove();
        settingsRows.delete(id);
        if (deleting.delete(id)) showNotice("삭제했습니다", true);
      }
    }
    tracksKnown = true;
    libraryTracks = tracks;
    trackTitles = new Map(tracks.map((track) => [track.id, track.title]));
    libraryPanel.setTracks(tracks, [...deckSongIds]);
    levelMatch.setTracks(tracks);
    schedulePanel.setTracks(tracks);
    flowPanel.setTracks(tracks);
  };

  let shownPresets: State["volumePresets"] | null = null;
  // Note(yoochan.kim): a patch keeps what it did not change as the same object, so these redraw only on a change of their
  // own, and a button is never swapped for a new one between a press and its release.
  let shownChat: State["roomChat"] | null = null;
  let shownDevices: State["devices"] | null = null;
  let shownContacts: State["contacts"] | null = null;
  let shownDuty: State["contact"] | null = null;
  const renderPeople = ({ roomChat, devices, contact, contacts }: StatePatch): void => {
    if (devices && devices !== shownDevices) {
      shownDevices = devices;
      chatPanel.setDevices(devices);
    }
    if (roomChat && roomChat !== shownChat) {
      shownChat = roomChat;
      const threads = roomChat.kind === "threads" ? roomChat.threads : [];
      const waiting = threads.reduce((sum, thread) => sum + unconfirmed(thread), 0);
      navUnread.textContent = String(waiting);
      navUnread.classList.toggle("is-hidden", waiting === 0);
      // Note(yoochan.kim): before the first heartbeat this computer's own day will do, or today's chats read as a date.
      recentChats.setToday(today());
      chatPanel.setToday(today());
      recentChats.setThreads(threads);
      chatPanel.setChat(roomChat);
    }
    if (contact && contacts && (contact !== shownDuty || contacts !== shownContacts)) {
      shownDuty = contact;
      shownContacts = contacts;
      dutyCard.setOnDuty(contact);
      contactsPanel.set(contacts, contact);
    }
  };
  const renderDevice = (patch: StatePatch): void => {
    const device = deviceOf(patch);
    if (!device.known) return;
    const state = device.state;

    // Note(yoochan.kim): a patch without tracks keeps the same array, so the lists redraw
    // only when the library itself changed.
    if (state.tracks !== libraryTracks) applyTracks(state.tracks);

    // Note(yoochan.kim): the deck names what is sounding, not what is selected. A flow's
    // track and an admin's both take the deck while `song` still points at the
    // panel's own, which is the one thing this must never show as playing.
    deckSong.textContent =
      state.flow.phase === "playing"
        ? state.flow.track.title
        : state.deck.source === "track"
          ? (trackTitles.get(state.deck.id) ?? state.deck.id)
          : (songTitles.get(state.song) ?? state.song);
    meta.set(state, songTitles);

    fader.setValue(state.volume);
    // Note(yoochan.kim): a silent deck reads red, the same as a muted console
    // input — one colour for one meaning, wherever sound is being held back.
    fader.setMuted(state.mute === MuteState.MUTED);
    const deckHeld = state.audioLock || flowOwnsDeck(state.flow);
    fader.setDisabled(deckHeld);
    transport.update(state);
    mute.set(state.mute === MuteState.MUTED, deckHeld);
    mover.setVolume(state.volume);
    mover.setDisabled(deckHeld);
    // Note(yoochan.kim): not ATTRIBUTES, so a server from before them still draws the deck; a patch keeps the array it had.
    if (patch.volumePresets && patch.volumePresets !== shownPresets) {
      shownPresets = patch.volumePresets;
      mover.setPresets(shownPresets);
    }
    if (patch.devices) devicesPanel.setDevices(patch.devices);
    renderPeople(patch);

    adminLocked = state.adminLock;
    // A state, not an instruction: this chip says what the gate is, and pressing
    // it changes that. "해제" alone reads as the button's own name.
    lockValue.textContent = state.adminLock ? "관리자 잠금 활성화됨" : "관리자 잠금 해제됨";
    gate.classList.toggle("on", state.adminLock);
    gate.querySelector(".led")!.className = `led led--${state.adminLock ? "bad" : "off"}`;
    // Note(yoochan.kim): A running flow owns the gate, so the chip goes quiet rather than
    // offering a toggle the server would refuse.
    gate.disabled = !state.isAdmin || state.flow.phase !== "idle";
    holdEndsAt = state.adminHold.kind === "at" ? new Date(state.adminHold.at) : null;
    renderHold();

    consoleState = state.console;
    // Note(yoochan.kim): not one of ATTRIBUTES, so a server too old to report it shows no bands rather than nothing.
    const deskUse = patch.deskUse;
    deskBands.set(deskUse);
    deskHeld = heldStrips(deskUse);
    renderConsoleRows();
    consolePanel.setDeskUse(deskUse);
    consolePanel.setState(state.console);

    schedulePanel.setStatus(state.flow);
    flowPanel.setStatus(state.flow);
    // Note(yoochan.kim): the clock is told before anything drawn against it, so a
    // correction shows at once rather than at the next heartbeat.
    church.setOffset(state.clockOffsetSec);
    // Note(yoochan.kim): "runnable today" is worked out against church time, not this
    // machine's — a laptop an hour out would grey out the evening's service.
    const flows = state.schedule.map((entry) => asScheduledFlow(entry, church.now()));
    schedulePanel.setFlows(flows);
    flowPanel.setFlows(flows);
    renderSongRadios(state);
    libraryPanel.setState(state);
    levelMatch.setState(state);
    trackAdd.onFetch(state.trackFetch);
    clockPanel.setOffset(state.clockOffsetSec);
    // Note(yoochan.kim): A run always holds the gate, so this is also "no clock changes while
    // music is playing".
    clockPanel.setGated(state.adminLock);
    clockDrift.textContent = driftOf(state.clockOffsetSec);
    clockDrift.className = `clock__d${noOffset(state.clockOffsetSec) ? "" : " is-off"}`;
  };

  const renderSystem = (stats: SystemStats): void => {
    systemPanel.update(stats);
    const rows: [string, number, string][] = [
      ["CPU", stats.cpuPercent, `${Math.round(stats.cpuPercent)}%`],
      // The machine's own words, matching the tab this summarises.
      ["Mem", stats.memPercent, `${Math.round(stats.memPercent)}%`],
      ["Disk", stats.diskPercent, `${Math.round(stats.diskPercent)}%`],
    ];
    if (stats.tempC !== null) rows.push(["Temp", Math.min(100, stats.tempC), `${Math.round(stats.tempC)}°C`]);
    sysBars.replaceChildren(
      ...rows.map(([label, percent, text]) =>
        el("div", { class: "sum__row" }, [
          el("span", { textContent: label }),
          el("span", { class: "htop__b" }, [
            el("i", {
              class: percent > 85 ? "is-bad" : percent > 70 ? "is-warn" : "",
              style: `width:${Math.min(100, Math.max(0, percent))}%`,
            }),
          ]),
          el("span", { class: "htop__v", textContent: text }),
        ]),
      ),
      el("div", { class: "sum__row" }, [
        el("span", { textContent: "Uptime" }),
        el("span", { class: "sum__plain", textContent: formatUptime(stats.uptimeSeconds) }),
        el("span", {}),
      ]),
    );
  };

  store.subscribe((dashboard: Dashboard) => {
    renderLink(dashboard.link);
    renderDevice(dashboard.device);
  });

  const stopLog = systemPanel.watchLog((lines) => {
    // Note(yoochan.kim): The same log the system tab shows, cut to what fits here.
    sysLog.replaceChildren(...lines.slice(0, 5).map((line) => line.cloneNode(true)));
  });
  const stopEvents = subscribeEvents({
    onLink: (link) => store.setLink(link),
    onState: (patch) => store.mergeState(patch),
    onRejected: (rejection) => {
      // Note(yoochan.kim): a refusal the add dialog is waiting on is shown by its field.
      if (trackAdd.onRejected(rejection)) return;
      if (levelMatch.onRejected(rejection)) return;
      if (rejection.target === "addTrack") fetchAsked = false;
      if (rejection.target === "deleteTrack") deleting.clear();
      if (rejection.target === "moveVolume") mover.refused();
      showRejection(rejection);
    },
    onSystem: renderSystem,
    onPing: (beat) => church.sync(beat.at, beat.offsetSec),
  });
  stopStream = () => {
    stopLog();
    stopEvents();
  };

}
