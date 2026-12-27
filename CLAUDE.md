# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An admin dashboard for `church-media-server`, reached from outside the church
network. A FastAPI backend bridges the browser to the media server over
Socket.IO; the frontend is plain html/css/ts served as static files.

Both machines sit on the same Pi, but users and admins connect from outside, so
the admin password is shared with the media server rather than kept separate:
one scrypt hash covers both, and the browser never sees the media server.

## Development Commands

- **Backend**: `cd backend && .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000`
- **Frontend**: `cd frontend && npm run build` (tsc only, no bundler) or `npm run watch`
- **Protocol**: `./scripts/sync-protocol.sh [path-to-media-server]` copies the generated bindings in. See below
- **Environment**: `backend/.env`, all values required (fail-fast): `HOST`, `PORT`, `MEDIA_SERVER_URL`, `ADMIN_PASSWORD_HASH` (the **same** scrypt hash as the media server), `SESSION_SECRET`, `SESSION_MAX_AGE`, `COOKIE_SECURE`, `SCHEDULES_FILE_PATH`, `MEDIA_LOG_PATH` (media server log file, shown in the system tab), `X32_LOG_DIR` (the media server's X32 record folder, the log tab's X32 tab)

## The protocol is not ours

`backend/app/protocol.py` and `frontend/src/protocol.ts` are **generated** by
the media server and copied here by `scripts/sync-protocol.sh`. Never edit them,
and never write a second definition of an event or enum in this repo — the
hand-written mirrors that used to live in `domain/` were deleted precisely
because they drifted.

To change the protocol: edit `protocol/protocol.json` in `church-media-server`,
run `npm run gen-protocol` there, then `./scripts/sync-protocol.sh` here.

`docs/PROTOCOL.md` (generated) and `docs/MIGRATION.md` are the reference.

## Architecture

The media server is modelled as a device with attributes and commands, and this
repo speaks that model end to end rather than translating it.

- **`bridge/media_client.py`** — the only Socket.IO connection, and the only
  layer that knows a wire protocol exists. Says `hello`, relays `write` and
  `invoke`, and forwards `ready` / `state` / `rejected` onto the SSE stream
  unchanged. Attribute values are merged from patches, not rebuilt
- **`bridge/broadcaster.py`** — SSE fan-out, event-name agnostic
- **`api/device.py`** — `POST /api/device/write` and `/invoke`. Deliberately a
  relay: what counts as a valid value is the media server's call, and a refusal
  arrives on the event stream as `rejected`. No second copy of the rules here
- **`api/uploads.py`** — `POST /api/uploads`, the one route that carries a file.
  Streams the body to the media server's `POST /uploads` unread, with the admin
  password in `x-admin-password`, and passes its answer back (`201 {upload}`,
  413, 415). A 401 from upstream means this backend's password is wrong and is
  turned into 502, or the dashboard would take it for its own session ending.
  Bytes only: the dashboard then invokes `addTrack {title, source: {kind:
  'upload', upload}}` through the ordinary relay, and the new track arrives as a
  `tracks` patch on every open page
- **The calendar is not here.** It used to be — `schedule/models.py`,
  `schedule/autostart.py`, `api/schedule.py`, `schedules.json`, all gone. It is
  the media server's now: a track cannot be deleted while a flow still names
  it, and only whoever holds both the library and the calendar can answer that.
  This side is the editor. Reading it is the `schedule` attribute off the event
  stream; changing it is `saveFlow` / `deleteFlow` / `startScheduledFlow` /
  `skipFlow` through the ordinary invoke relay, with the refusal arriving as
  `rejected` like any other. `asScheduledFlow` in `api/device.ts` turns a wire
  entry into what screens want — `mon..sun` into day numbers and labels, plus
  `runnableToday` worked out against **church** time, since a laptop an hour out
  would otherwise grey out the evening's service. Those two are derived here
  rather than sent, because "today" turns over at midnight and a flag sent once
  would be wrong by morning
- **`system/monitor.py`** — psutil host stats (per-core, memory, swap, load,
  top processes), this machine's business rather than the device's
- **`api/system.py`** — the tail of `MEDIA_LOG_PATH`, so "what happened at
  19:30" is on screen instead of behind SSH. Standard time, never church time:
  a log records when something actually happened. `/x32log?day=` is one day
  of the X32's record from `X32_LOG_DIR` (the media server writes it, a JSON
  line per change, 30 days kept), the newest 2000 lines, with the days there are
- **`security/`** — Node-compatible scrypt verification and signed session cookies

### Frontend

- `state/store.ts` holds `{ link, device }`. `device` is a **patch merge**, and
  the dashboard only renders once every attribute has arrived — filling gaps
  with defaults would show values the device never reported
- `api/device.ts` writes attributes and invokes commands, mirroring the wire
- Components take the protocol's `State`. The panel's songs come from `ready`
  and the library from the `tracks` attribute, so **no display name for a song is
  written in this repo**
- **Tracks are managed from the library's head.** [+] opens 곡 추가
  (`components/TrackAdd.ts`): a file goes through `api/uploads.ts` (XMLHttpRequest,
  for upload progress) and then `addTrack`; a YouTube address goes straight to
  `addTrack`. The dialog closes on the server's word — a new id in `tracks`, or
  `trackFetch` turning to fetching — and a refusal arriving meanwhile is shown by
  its field. A fetch in progress is a row of its own at the end of the list, its
  percentage always shown (tablets have no hover). 곡 설정 renames and deletes;
  deleting asks first through `components/Alert.ts`, a layer above the one Modal
  (question as title, result in a sentence, keys bottom right). The [+] and the
  name and 삭제 controls appear only when `ready.commands` lists them
- **While the deck plays, no other song or track can be picked** (the user's list,
  2026-12): the device refuses it with `deckPlaying`, so the panel's songs and the
  library's rows are closed until it is paused; the song already on stays as it is
- **A run's player is closed by one rule**, `util/flow.ts` `flowOwnsDeck`: the run's
  status is `playing`, or `holding` with `deckHeld` — the quiet between its music and
  countdown and between notices, which the device refuses as well (the user,
  2026-11-18). Every player control asks it; a run only holding the gate leaves the
  player usable
- **The deck's level two ways** (mockup round 6, 2026-12-11): [페이더 | 이동] at the
  card's top right, remembered per browser (`deckMode`). The fader reads the level above
  and dB below at their places on the X32 fader's shape (`components/faderScale.ts`).
  이동 (`components/VolumeMove.ts`) has no fader: 목표, 시간 and [이동] stand where it was,
  and the numbered presets beside them (under them when the row has no room, and always
  on a phone) only fill the fields — nothing sounds until [이동] (`moveVolume`; a paused
  song is started at 0 and rises), which reads 멈춤 while its own move runs and stops it
  by writing the level reached. The cog beside it is 재생기 설정: `fadeInMs`/`fadeOutMs` in seconds and
  up to 6 `volumePresets`. Shown only when `ready.commands` has `moveVolume`
- **기기 tab** (`components/DevicesPanel.ts`, from the `devices` attribute): every device
  that has connected, newest first; the 관리자 column is a box for a device with a key
  (`grantDeviceAdmin`/`revokeDeviceAdmin`, asked first) and 버전 미달 for one known only
  by its name. 삭제 at a row's end (`forgetDevice`, asked first, grey until pointed at as in
  곡 설정) only for a device not connected now, the one kind the media server takes off
- **채팅** (`components/ChatPanel.ts`, `components/RecentChats.ts`, from the `roomChat`
  attribute; the user, 2026-12-27): people write from the app, the broadcast room reads,
  answers or writes first (a device with no messages yet is listed when it `showsChat`).
  The tab's yellow number counts what nobody has read. An open conversation is told as read
  by itself (`confirmChat`), while the page is in use and the conversation at its end; the
  dashboard's line is a preview and reads nothing. Under a run
  of messages from one side in one minute the time is said once, and 읽음 once, under the
  last one the phone has read. On the dashboard × takes a chat off (`dismissChat`). A reply is kept per device until it is back in
  its conversation, so one refused is still in its box, and it goes again under the same id.
  Hidden unless `ready.commands` has `sendChatTo`
- **담당자** (`components/ContactsPanel.ts`, `components/ContactEditor.ts`, from `contact`
  and `contacts`; the user, 2026-12-27): who the apps say to call. 메인 is always there and
  cannot be deleted; the others each have their hours. A press on a row is `chooseContact`,
  자동으로 전환 the same for whoever the hours give. A number is kept as digits
  and takes its dashes where it is shown or typed (`phoneShape`). The dialog refuses what the media server
  would, marking the box, and writes the whole setup onto the one of that moment. Hidden
  unless `ready.commands` has `chooseContact`
- The dashboard, top to bottom: the player with 현재 담당자 over the clock beside it, 자동
  진행, 채팅 beside the X32 (one over the other under 1280px), 시스템 beside the log
- **The X32 bands** (`components/DeskBands.ts`, in the X32 tab and the dashboard's X32
  card, from the `deskUse` attribute; the user, 2026-11-13): yellow (Atlassian's Banner
  warning, `--dh-warn`) while the server holds part of the desk, with the row whose
  `strips` it holds marked 사용 중; red for what a hand moved meanwhile and for what the
  desk has not taken back, whose [자세히] lists each strip in the X32's own English
  (`Aux 5/6: Main LR, Bus 1–7, 9–16 Sends`); grey for a move the server put back, kept
  until 닫기 (`dismissDeskNote`), across restarts too. In a sentence the room's words:
  aux 5/6, 메인 LR, 뮤트. `deskUse` is not one of the attributes the dashboard waits
  for, so a server without it shows no bands rather than nothing
- **A box being typed into is never taken out of the page.** Patches arrive several times a
  second, and an input removed and put back, even into the same place (`replaceChildren`
  with it among the new children), loses the keyboard after one key: a component makes its
  fields once and changes what is around them in place, and a layout is redone only when its
  shape changes. A time is typed in 24 hours (`components/TimeField.ts`), never in the
  browser's time box, which takes the computer's clock format and on a 12-hour one leaves
  the hour after one key. A key a page listens for everywhere (the clock's Space) leaves a
  key typed into a box alone
- Every dialog's dismiss key says **닫기** (Toss's rule: 취소 reads as undoing the work)
- **Church time, never the browser's clock.** `util/churchClock.ts` keeps the
  skew from `ping.at` and everything on screen is drawn against that — the
  whole point of the offset is that local clocks disagree
- Korean copy is 합쇼체 (~합니다, ~입니다, ~됩니다; questions ~하시겠습니까?), short,
  and free of `·` (the user, 2026-11-07). Labels stay
  labels: no explanatory sentence trailing a control, and a field's placeholder is a
  noun (곡 선택), never an instruction

## Conventions

- Clean code: minimal comments, in English, `Note(yoochan.kim): ...` when needed
- PEP8 with a 120-column limit; no function-level imports
- **No `null`.** The protocol has none, and neither should code here: use a
  tagged result (`{ ok: true, ... } | { ok: false, reason }`) rather than
  returning nothing for "fine" or "no"
- **An unknown tag is a fault, not a case.** Where a phase or kind is not
  recognised, say so and point at updating — never render it blank, because
  blank reads as "nothing is happening", which may be false

## Not in the repo

`backend/.env` is site-specific and gitignored. A fresh clone needs it before
the backend will start. `backend/schedules.json` is gone — the calendar moved
to the media server's `SCHEDULE_FILE_PATH`.
