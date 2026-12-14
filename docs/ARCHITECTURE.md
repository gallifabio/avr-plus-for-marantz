# AVR+ for Marantz — Technical documentation

This document describes how the project is built: the receiver protocol, the Angular application, the Node.js relay
server, the Capacitor/Android shell, and the build and release pipeline. It is aimed at developers who want to change
or extend the project.

- [1. Overview](#1-overview)
- [2. Repository layout](#2-repository-layout)
- [3. The receiver control protocol](#3-the-receiver-control-protocol)
- [4. Angular application](#4-angular-application)
- [5. Node.js relay server](#5-nodejs-relay-server)
- [6. Capacitor / Android application](#6-capacitor--android-application)
- [7. Build, CI and releases](#7-build-ci-and-releases)
- [8. Testing](#8-testing)
- [9. Extending the application](#9-extending-the-application)
- [10. Known limitations and troubleshooting](#10-known-limitations-and-troubleshooting)

---

## 1. Overview

AVR+ for Marantz is a remote control for the Marantz NR1506 and receivers of the same generation (2014–2016 Marantz /
Denon). One Angular code base runs in two places:

| Deployment | Where the UI runs | How it reaches the receiver |
|---|---|---|
| **Desktop** | Any browser | WebSocket to the Node.js server, which holds a Telnet (TCP 23) connection to the receiver |
| **Android** | Capacitor WebView inside an APK | Native TCP socket opened by a local Capacitor plugin (`TelnetPlugin`) |

Browsers cannot open raw TCP sockets, and the receiver's HTTP endpoints send no CORS headers. On the desktop, the Node.js
server therefore sits between the browser and the receiver. On Android, native code opens the socket, so no server is
needed.

```mermaid
flowchart LR
  subgraph Desktop
    B[Browser<br/>Angular app] -- "WebSocket /ws<br/>JSON messages" --> N[Node.js server<br/>Express + ws]
  end
  subgraph Phone
    W[Capacitor WebView<br/>Angular app] -- "Capacitor bridge" --> P[TelnetPlugin.java]
  end
  N -- "TCP 23<br/>Telnet protocol" --> R[(Marantz NR1506)]
  P -- "TCP 23<br/>Telnet protocol" --> R
```

The Angular app picks its transport at runtime, so the same compiled bundle serves both deployments.

---

## 2. Repository layout

```
.
├── app/                         Angular application + Capacitor project
│   ├── src/
│   │   ├── app/
│   │   │   ├── core/            Protocol, services, transports, i18n (no UI)
│   │   │   │   ├── protocol.ts
│   │   │   │   ├── avr.service.ts
│   │   │   │   ├── settings.service.ts
│   │   │   │   ├── presets.service.ts
│   │   │   │   ├── i18n/        en.ts, it.ts, i18n.ts (service + pipes)
│   │   │   │   └── transport/   transport.ts, ws-proxy.transport.ts, native-tcp.transport.ts
│   │   │   ├── pages/           home, sound, channels, setup, settings (lazy routes)
│   │   │   ├── shared/          LevelSlider, dialogs, DbPipe
│   │   │   ├── app.ts|html|scss Shell: toolbar + navigation bar / rail
│   │   │   ├── app.config.ts    Providers, router, app initializer
│   │   │   ├── app.routes.ts
│   │   │   └── app.spec.ts      Protocol unit tests (Vitest)
│   │   ├── styles.scss          Material 3 theme + shared layout classes
│   │   ├── globals.d.ts         APP_VERSION declaration
│   │   └── index.html
│   ├── public/                  favicon.svg, manifest.webmanifest
│   ├── resources/icon.svg       Source of the app icon
│   ├── scripts/generate-icons.mjs
│   ├── android/                 Capacitor Android project (committed)
│   ├── capacitor.config.ts
│   ├── angular.json
│   └── proxy.conf.json          ng serve → Node.js server proxy (/ws)
├── server/                      Node.js relay server
│   ├── src/index.js             HTTP + WebSocket server
│   ├── src/telnet-hub.js        Shared Telnet sessions
│   ├── src/net-guard.js         Target / command validation
│   └── test/
├── docs/ARCHITECTURE.md         This document
├── Dockerfile
├── docker-compose.yml
└── .github/workflows/build.yml
```

---

## 3. The receiver control protocol

### 3.1 Why Telnet and not HTTP

The NR1506 exposes three network interfaces. We probed each of them while designing the project:

| Interface | Result |
|---|---|
| `GET /goform/formMainZone_MainZoneXml.xml` (port 80) | Basic state only: power, volume, mute, input, surround mode, ECO |
| `POST /goform/AppCommand.xml` (port 80) | Always answers with an empty `<rx></rx>` on this model |
| **Telnet, TCP port 23** | Full read/write access, answers even in standby |

`/goform/Deviceinfo.xml` reports `DeviceZones = 1` (no Zone 2) and the list of supported functions. The app relies only
on the Telnet protocol.

### 3.2 Message format

- Every command and every response is a short ASCII string terminated by **CR (`\r`)**.
- The receiver sends the same syntax unsolicited whenever its state changes, including changes made with the IR remote
  or the front panel. A single parser therefore handles both query answers and events.
- Queries end with `?`. Some queries return several lines: `MS?` also returns related `PS…` parameters, and `CV?`
  returns one line per active channel followed by `CVEND`.
- Commands sent too quickly are dropped. Both the client (120 ms) and the server (60 ms) pace their writes.
- **The receiver accepts only one Telnet connection at a time.** While a client is connected, new connections are **refused** (TCP RST, `ECONNREFUSED`); the existing one is not replaced. A connection left open by a client that disappeared (app killed in the background, phone asleep) therefore locks everybody out until it is closed. The app releases the connection whenever it is not in use (§4.5.4) and both the app and the server detect dead connections with a watchdog.

### 3.3 Value encoding

| Kind | Encoding | Example |
|---|---|---|
| Master volume | Absolute 0–98 in half steps, 80 = 0 dB | `MV61` → −19 dB, `MV615` → −18.5 dB |
| Channel levels, bass, treble, dialog, subwoofer | 50 = 0 dB, half steps with a third digit | `CVSL 535` → +3.5 dB, `CVSW 475` → −2.5 dB |
| LFE | Attenuation 00–10 | `PSLFE 05` → −5 dB |
| Crossover / LPF | Three-digit Hz | `SSCFRFRO 080`, `SSLFL 120` |

`parseHalfStep()` and `encodeHalfStep()` in `protocol.ts` implement this encoding. `levelToDb`/`dbToLevel` and
`volumeToDb`/`dbToVolume` convert between raw values and dB.
### 3.3.1 Input signal codes

`SSINFAISSIG` returns a numeric code for the incoming audio format. Codes were verified on an NR1506 by playing each
format:

| Code | Format | Verified with |
|---|---|---|
| `02` | PCM (stereo or multichannel; see `SSINFAISFOR`) | PC over HDMI (5.1), Blu-ray (2.0) |
| `03` | Dolby Digital | Blu-ray, 2.0 |
| `04` | Dolby Digital Plus | TV over ARC, 5.1 |
| `05` | Dolby TrueHD (Atmos streams fall back to TrueHD on this model) | Blu-ray, 7.1 |
| `06` | DTS | Blu-ray, 5.1 |
| `07` | DTS-ES (*probable*) | not verified |
| `08` | DTS 96/24 (*probable*) | not verified |
| `09` | DTS-HD Master Audio | Blu-ray, 5.1 |
| `13` + sample rate `NON` | **No audio signal** (playback paused/stopped); shown as "No audio signal" | Blu-ray paused |

The receiver reports **no video information** (resolution, frame rate, HDR) and **no bitrate** over the network, even
when the video passes through it: these are only shown in its on-screen Info menu. The app re-reads the signal queries
1.5 s after the input or the sound mode changes, and every 15 s while the receiver is on (signal changes on the same input are not always pushed). The *Signal info* card on the Home page shows them.


### 3.4 Commands used by the app

| Area | Commands |
|---|---|
| Power | `PWON`, `PWSTANDBY`, `PW?`, `ZM?` |
| Volume / mute | `MV<nn>`, `MVUP`, `MVDOWN`, `MV?` (also returns `MVMAX`), `MUON`, `MUOFF`, `MU?` |
| Input | `SI<code>`, `SI?`, `SSFUN ?` (renamed inputs), `SSSOD ?` (used/deleted inputs) |
| Sound mode | `MSMOVIE`… `MSDOLBY DIGITAL`, `MSDTS SURROUND`, `MSMCH STEREO`, `MSVIRTUAL`, `MSSTEREO`, `MSDIRECT`, `MSPURE DIRECT`, `MSAUTO`, `MS?`, `PSMODE:<CINEMA\|MUSIC\|GAME>`, `PSMODE: ?` |
| Channel levels | `CV<ch> <nn>`, `CV?` |
| Audyssey | `PSMULTEQ:`, `PSDYNEQ`, `PSREFLEV`, `PSDYNVOL` |
| Processing | `PSCINEMA EQ.`, `PSMDAX`, `PSDRC`, `PSLFE`, `PSTONE CTRL`, `PSBAS`, `PSTRE`, `PSDIL`, `PSSWL` |
| General | `ECO<ON\|AUTO\|OFF>`, `DIM <BRI\|DIM\|DAR\|OFF>`, `SLP<OFF\|nnn>` |
| Signal info (read only) | `SD?` (input mode: HDMI, ARC…), `SSINFAISSIG ?` (signal code), `SSINFAISFOR ?` (channel format, e.g. `3/2/.1`), `SSINFAISFSV ?` (sample rate, e.g. `48K`) |
| Speaker setup | `SSSPC ?` (read only), `SSCFR<group> <hz>`, `SSCFR ?`, `SSLFL <hz>`, `SSLFL ?` |

All read paths were checked against a real NR1506. The parser test in `app.spec.ts` uses lines captured from the
device. The write commands follow the documented protocol of this receiver generation and are the first place to look
if a control does not react (see [§10](#10-known-limitations-and-troubleshooting)).

---

## 4. Angular application

### 4.1 Technology choices

| Choice | Notes |
|---|---|
| Angular 22, standalone components | No NgModules. Every page is lazy loaded with `loadComponent`. |
| Signals for all state | `signal`, `computed`, `effect`. RxJS appears only at the transport boundary (`Subject`s for lines and connection events). |
| Zoneless change detection | The Angular 22 default. Every value read by a template is a signal, so no `zone.js` is needed. |
| Angular Material 3 | `mat.theme()` with system tokens (`--mat-sys-*`). New button API: `matButton="filled \| tonal \| outlined"`, `matIconButton`. |
| Material Symbols (Rounded) | Bundled from the `material-symbols` npm package, so the APK works offline. `MatIconRegistry` default font set class: `material-symbols-rounded`. |
| Hash routing | `withHashLocation()`. Behaves the same when served by Node and inside the WebView, with no server rewrites. |
| Runtime i18n | A small service plus pipes, so the language switches without a reload (§4.7). |

### 4.2 Layers

```mermaid
flowchart TB
  subgraph UI
    Shell[App shell<br/>toolbar, nav bar / rail]
    Pages[Pages<br/>home · sound · channels · setup · settings]
    Shared[Shared<br/>LevelSlider · dialogs · DbPipe]
  end
  subgraph Core
    Avr[AvrService<br/>state signal, command queue]
    Proto[protocol.ts<br/>pure functions + constants]
    Settings[SettingsService<br/>localStorage]
    Presets[PresetsService<br/>localStorage]
    I18n[I18nService + t / opt pipes]
    T{{AvrTransport}}
    WS[WsProxyTransport]
    NT[NativeTcpTransport]
  end
  Pages --> Avr
  Pages --> Presets
  Pages --> I18n
  Shell --> Avr
  Avr --> Proto
  Avr --> Settings
  Avr --> T
  T -.-> WS
  T -.-> NT
  I18n --> Settings
```

`protocol.ts` contains no Angular code: only pure functions, types and constants. This keeps it easy to unit test, and
any protocol change touches one file.

### 4.3 `protocol.ts`

| Export | Purpose |
|---|---|
| `parseHalfStep`, `encodeHalfStep`, `levelToDb`, `dbToLevel`, `volumeToDb`, `dbToVolume`, `clamp` | Value encoding (§3.3) |
| `CHANNELS`, `DEFAULT_CHANNELS`, `channelsFromSpeakers()` | Channel codes and the mapping from the `SSSPC` speaker configuration to the channels that can exist. An empty configuration falls back to 5.1. |
| `cmdChannelLevel(code, db)` | Builds a `CV` command, clamped to ±12 dB |
| `SOURCES` | Input codes, default labels and icons. Labels are replaced at runtime by the `SSFUN` names. |
| `SOUND_CATEGORIES`, `SoundVariant`, `soundFamily()`, `variantIsActive()` | Sound mode catalogue (§4.5.2) |
| `ECO_MODES`, `DIMMER_LEVELS`, `MULTEQ_MODES`, … | Option lists used by selects and toggle groups |
| `AvrState`, `initialState()` | The complete receiver state model. `null` means "not reported yet". |
| `STATUS_QUERIES` | Queries sent after every (re)connection to build the full state |
| `parseLine(line, state)` | Turns one received line into a `ParseResult`: a `Partial<AvrState>` patch plus flags (`cvChannel`, `cvEnd`, `soundModeChanged`). Unknown lines return `null`. |

`parseLine` is a chain of prefix checks. Order matters where prefixes overlap: `MVMAX` is tested before `MV`, and
`PSMODE:` uses its full prefix. Maps such as `channelLevels`, `speakers`, `crossover` and `sourceNames` are merged with
the current state, so the function needs it as input.

### 4.4 Transports

```ts
interface AvrTransport {
  kind: 'proxy' | 'native';
  status: Signal<'idle' | 'connecting' | 'connected' | 'error'>;
  lastError: Signal<string | null>;
  lines$: Observable<string>;     // one item per received line
  connected$: Observable<void>;   // fires on every successful (re)connection
  connect(host, port): void;
  disconnect(): void;
  send(command): void;            // fire-and-forget, no CR
  retryNow(): void;               // skip the backoff wait
}
```

`AvrService` chooses the implementation with `Capacitor.isNativePlatform()`.

**`WsProxyTransport`** (browser)
- Opens `ws(s)://<page host>/ws?host=<ip>&port=<port>`, so it always talks to the server that served the page.
- Moves to `connected` only when the server sends `{t:"status", s:"connected"}`, which means the Telnet session is up.
  An open WebSocket alone is not enough.
- When the socket closes, it stores the close reason as `lastError` and retries (see *Retries* below).

**`NativeTcpTransport`** (Android)
- Wraps the `Telnet` Capacitor plugin (`registerPlugin<TelnetPlugin>('Telnet')`).
- `connect()` resolves when the native socket is connected, with a 4 s timeout.
- A `closed` event from the plugin triggers the same retry logic.
- A `generation` counter makes results of outdated connection attempts harmless.

**Retries** (`RetryPolicy` in `transport.ts`). Both transports allow at most **`MAX_CONNECT_ATTEMPTS` = 3** consecutive
failed attempts, with backoff 1 s then 2 s. After the third failure they stop and set the `gaveUp` signal; the UI then
shows a **Retry** button (plus **Unlock** when the receiver refused the connection). A typical case is a phone on mobile
data or on another Wi-Fi network: retrying forever would only drain the battery. The counter resets on every successful
connection, on `connect()` (Settings, Connect, Retry, Android resume) and on `retryNow()`.

`retryNow()` is called when the page becomes visible again (`visibilitychange`), unless the transport has given up: then
only the user restarts the attempts.

### 4.5 `AvrService`

The only service that talks to the receiver. It is `providedIn: 'root'` and is created by an app initializer, so the
connection starts at boot.

**State**
- `state`: a read-only `Signal<AvrState>`. It is updated only through `_state.update(...)` with parser patches or
  optimistic patches.
- Derived signals:
  - `connected`;
  - `isOn` (`power === 'ON'` and the main zone not off);
  - `channels` (from the speaker configuration);
  - `sources` (deleted inputs hidden, renamed inputs relabelled).
  - `volumeCeiling`: the highest volume the app may set, i.e. the user limit from Settings (`mr.volumeLimit`) capped by `MVMAX`. `setVolume()` clamps to it, and `volumeStep(up)` uses `volumeUpAction()` so that `MVUP` is never sent past the limit (it sends an exact `MV` instead, or nothing). The IR remote and front panel are not affected.

**Lifecycle**
1. An `effect` on `settings.connection()` resets the state and calls `transport.connect(host, port)`, or `disconnect()`
   when no host is set. Changing the IP in Settings reconnects at once.
2. On every `connected$` it clears the command queue and calls `refresh()`, which enqueues `STATUS_QUERIES`.
3. Each line from `lines$` goes through `parseLine()` and the patch is applied.

**Command queue**
- `send(commands, patch?)` applies an optional **optimistic patch** at once, so the UI responds immediately, then
  appends the commands to a FIFO queue.
- `drain()` writes one command every **120 ms**.
- The receiver echoes the new value, which confirms or corrects the optimistic state.

```mermaid
sequenceDiagram
  participant UI as Page
  participant S as AvrService
  participant T as Transport
  participant R as Receiver
  UI->>S: setChannelLevel('SL', 3)
  S->>S: optimistic patch channelLevels.SL = 3
  S->>T: send("CVSL 53")   (queued, 120 ms pacing)
  T->>R: CVSL 53\r
  R-->>T: CVSL 53
  T-->>S: lines$ "CVSL 53"
  S->>S: parseLine → patch (confirms)
```

#### 4.5.1 Active channels

The receiver reports only the channels used by the current sound mode. In Stereo, `CV?` returns only `FL`, `FR` and
`SW`. The service tracks this as follows:
- Each `CV<ch>` line adds the channel to a pending set and to `activeChannels`.
- `CVEND` replaces `activeChannels` with the pending set.
- After a sound mode change (`soundModeChanged`), it re-queries `CV?` after 1.5 s.
- After applying several levels (`applyChannelLevels`), it re-queries `CV?` to read back what the receiver accepted.
- Every time the Channels page opens (and when the connection comes back while it is open), it calls
  `refreshChannelLevels()`, so the sliders always show what the receiver really holds.

The Channels page greys out configured channels that are not active. They stay editable, and presets still store them.

**The receiver answers every `CV` command with the full channel list.** Verified on the NR1506: after `CVSL 505` it
sends `CVFL 50 … CVSL 505 CVSR 50 CVEND`. Two consequences:
- **Stale echoes.** While the user moves a slider quickly, an answer to an earlier command can carry an older value of
  the same channel. `setChannelLevel()` records each sent value in `pendingCvWrites` for 2.5 s. Until the receiver
  reports that value (or the entry expires), a different reported value for that channel is ignored and the sent value
  is kept.
- **Presets one channel at a time.** `applyChannelLevels()` (Apply, Reset all) is `async`. For each channel it sends
  the command, waits for the `CVEND` of the answer (at most 1.5 s), pauses 150 ms, then goes on. At the end it reads the
  levels back. While it runs, `applyingLevels` is true and the Channels page blocks the UI with a spinner overlay.

#### 4.5.2 Sound modes

`SOUND_CATEGORIES` groups the variants into **Movie / Music / Game / Pure**. Each variant has:
- a **family** (`DOLBY`, `DTS`, `MCH`, `VIRTUAL`, `STEREO`, `DIRECT`, `PURE`, `AUTO`);
- the `MS…` command to send;
- for the Dolby/DTS matrix decoders only, a `psMode` (`CINEMA`, `MUSIC` or `GAME`), sent as a second command
  `PSMODE:<mode>`.

The receiver reports descriptive strings such as `DOLBY PL2 C` or `MCH STEREO`. `soundFamily()` classifies them, and
`variantIsActive()` compares the family and, where relevant, the `PSMODE`.

The Sound page chooses the category to show:
- When the user picks a tab, that category is shown (`pickedCategory`).
- Otherwise it scores the matching variants: a `psMode` match first, then the lowest position in a category. Stereo
  therefore opens on *Music*, and Dolby with `PSMODE:CINEMA` opens on *Movie*.
- `pickedCategory` resets whenever the receiver changes mode, so the page follows changes made with the remote.

After a variant is selected, the service sends `MS?` and `PSMODE: ?` again after 1.2 s, because some firmware does not
echo `PSMODE`.

#### 4.5.3 Public API

| Group | Methods |
|---|---|
| Main | `setPower`, `setVolume`, `volumeStep`, `setMute`, `selectSource` |
| Sound | `selectSoundVariant`, `setMultEq`, `setDynamicEq`, `setRefLevel`, `setDynamicVolume`, `setCinemaEq`, `setMdax`, `setDrc`, `setLfe`, `setToneControl`, `setBass`, `setTreble`, `setDialogLevelOn`, `setDialogLevel`, `setSubLevelOn`, `setSubLevel` |
| Channels | `setChannelLevel`, `applyChannelLevels(levels)`, `resetChannelLevels()` |
| Setup | `setEco`, `setDimmer`, `setSleep`, `setCrossover`, `setLpf` |
| Connection | `connect()`, `disconnect()`, `unlock()`, signals `manuallyDisconnected`, `busy`, `unlocking` |
| Low level | `send(commands, patch?)`, `refresh()` |

#### 4.5.4 Connection lifecycle

The receiver refuses new Telnet connections while one is open (§3.2), so the app holds the connection only while it is
actually in use.

`applyConnection()` is the single place that opens or closes the transport. It connects only when all three hold:
- a host is configured;
- the user has not pressed **Disconnect** (`manuallyDisconnected`);
- the app is not suspended.

Every connect is a fresh connection: `transport.connect()` closes any previous socket first.

| Event | Action |
|---|---|
| Settings saved, or **Connect** pressed | `connect()` clears `manuallyDisconnected` and reconnects |
| **Disconnect** pressed (toolbar or Settings) | `disconnect()` closes the transport; no automatic reconnection until **Connect** |
| Android `pause` (`@capacitor/app`): home button, app switcher, before the app is closed or killed | `suspended = true`, connection closed |
| Android `resume` | `suspended = false`, fresh connection |
| Android activity `onStop` / `onDestroy` (native, `TelnetPlugin.handleOnStop`) | Socket closed natively as a safety net, even if the WebView could not run JavaScript |
| Browser `pagehide` (tab or window closed, navigation) | Transport closed; the server releases its Telnet session 5 s later |
| Browser `pageshow` from the back/forward cache | Reconnect |
| Page becomes visible | `retryNow()` skips the backoff wait |

**Watchdog.** A TCP connection can look open after the receiver stopped answering (power loss, Wi-Fi drop). The check
runs every 3 s while connected:
- After a reconnection, the status queries act as a probe.
- After 45 s with no line received, it sends `PW?`.
- If a probe gets no answer within 6 s, it forces a fresh connection.

The Node.js server runs the same check on each `TelnetSession` (§5.4).

**Busy receiver.** A refused connection (`ECONNREFUSED`, from the native plugin or reported by the server) sets the
`busy` signal. The UI then shows "Busy" and explains that another device holds the connection, while the transport keeps
retrying with backoff.

**Unlock.** A connection left open by a client that vanished without closing it blocks the receiver: an app killed
while in the foreground, or a crash. *Unlock* (button in the "Busy" banner, `AvrService.unlock()`) works as follows:
1. Through the receiver's **HTTP** interface, which still accepts commands while the Telnet slot is taken, it sends
   `MVDOWN` and, 400 ms later, `MVUP`. Down first, so the volume never goes above its current level or the user limit.
2. The receiver pushes the volume change to its Telnet client. If that client's device no longer has the connection,
   the device answers with a TCP reset and the receiver frees the slot.
3. After 1.5 s the app connects again.

A client that is alive is not disconnected; it only sees a 0.5 dB blip. The HTTP call goes through the server
(`/api/http-command`) in the browser, and through `TelnetPlugin.httpCommand` (raw socket) on Android. It cannot help
when the device holding the slot is switched off or off the network (no reset is sent): the receiver then frees the slot
only when its own TCP timeout expires.

### 4.6 Persistence (localStorage)

| Key | Owner | Shape | Default |
|---|---|---|---|
| `mr.connection` | `SettingsService` | `{ host: string, port: number }` | `{ host: '', port: 23 }` |
| `mr.theme` | `SettingsService` | `'light' \| 'dark' \| 'system'` | `'system'` |
| `mr.language` | `SettingsService` | `'en' \| 'it'` | `'en'` |
| `mr.volumeLimit` | `SettingsService` | `number \| null` (dB) | `null` (no limit) |
| `mr.channelPresets` | `PresetsService` | `ChannelPreset[]` | `[]` |
| `mr.lastPreset` | `PresetsService` | `string` (preset name) | none |

```ts
interface ChannelPreset {
  name: string;                     // unique, case-insensitive
  levels: Record<string, number>;   // dB per channel code, e.g. { SL: 5, SR: 5, SW: 0, ... }
  updatedAt: string;                // ISO timestamp
}
```

Each service holds its values in signals and writes them back with an `effect`. Saving a preset with an existing name
(compared case-insensitively) overwrites it. The save dialog warns about this before saving. A preset stores **every
channel of the current speaker configuration**, using the last known level or 0 dB.

The Android app and each browser have separate storage, so presets are not shared between devices. Export/import is
planned.

### 4.7 Internationalisation

- `i18n/en.ts` is the reference dictionary. Its keys define the `TranslationKey` type. `i18n/it.ts` is typed as
  `Record<TranslationKey, string>`, so a missing Italian key is a **compile error**.
- `I18nService.t(key, params?)` looks the key up in the current language, falls back to English and then to the key
  itself, and replaces `{name}` placeholders.
- `I18nService.opt(value)` translates receiver option values (`BRI`, `HEV`, `AUDYSSEY` …) through `opt.<value>` keys and
  falls back to the raw value.
- The `t` and `opt` pipes are **impure** (`pure: false`) so the UI updates when the language signal changes. The cost
  is negligible for an app of this size.

### 4.8 Shell, layout and theming

**Navigation** (`app.ts`)
- `BreakpointObserver` on `(min-width: 840px)`, the Material 3 boundary between compact/medium and expanded.
  - Below it, a **bottom navigation bar**.
  - Above it, a **navigation rail**.
  - Both are plain `<a routerLink>` elements styled like Material 3 (active indicator pill).
- The toolbar shows a connection status chip, with the last error as a tooltip, and a power button.
- Banners ask the user to configure the receiver, or warn that it is unreachable.
- Safe-area insets (`env(safe-area-inset-*)`) are respected, because the Android activity uses edge-to-edge.

**Page grid** (`styles.scss`)
- 1 column on small screens, 2 columns from 720 px, 3 columns from 1200 px.
- `.span-all` and `.span-2` widen a card.

**Theming**
- `mat.theme()` is applied to `html` with `color-scheme: light dark`. The M3 system tokens use `light-dark()`, so the
  colour scheme alone decides the palette.
- `SettingsService` toggles `html.theme-light` or `html.theme-dark` to force a scheme. With neither class, *System*
  follows the OS.
- Palette: orange primary, azure tertiary. Typography: Roboto, falling back to the system font.

### 4.9 Pages and shared components

| Page | Route | Main content |
|---|---|---|
| Home | `#/home` | Power card when in standby, volume (slider + ±0.5 dB + mute), current sound mode with quick category buttons, input grid |
| Sound | `#/sound` | Category tabs and variant list, Audyssey, processing, tone, dialog/subwoofer levels |
| Channels | `#/channels` | Preset select / apply / save as / delete, reset all, one slider per channel |
| Setup | `#/setup` | ECO, dimmer, sleep, speaker configuration (read only), crossover per group, LFE low-pass filter |
| Settings | `#/settings` | IP/port, connection mode, theme, language, version |

The `requireConfig` guard redirects every page except Settings to `#/settings` until a host is configured.

**`LevelSlider`** is a label, value, `mat-slider` and optional reset button.
- While the user drags, it shows the live value (`(input)`).
- It emits `changed` only when the user commits a change (`valueChange` on release or key press), and only after a
  real pointer or key interaction on that slider: programmatic updates never send commands.
- **Touch guard** (`SliderGuard` directive, `shared/slider-guard.ts`). On a phone, a finger scrolling the page over a
  slider would make it jump to the touched point, typically near the maximum when scrolling with the right thumb, and
  send that value. The directive sets `touch-action: pan-y` and tracks the gesture. A touch change is accepted only if
  the browser did not cancel it to scroll (`pointercancel`) and it moved at least 8 px, mostly horizontally
  (`isDeliberateGesture()`). Otherwise the change is discarded and the thumb is put back on the receiver's value.
  Mouse and keyboard changes are always accepted.

The Home page uses the same pattern for the master volume.

**Dialogs:**
- `ConfirmDialog`: generic yes/no;
- `SavePresetDialog`: name input with an overwrite warning.

### 4.10 Build-time configuration

| Item | Where |
|---|---|
| `APP_VERSION` | `angular.json → build.options.define` (`'0.0.0-dev'`), overridden in CI with `ng build --define "APP_VERSION='1.2.3'"`. Declared in `src/globals.d.ts`. |
| Dev proxy | `proxy.conf.json` forwards `/ws` (WebSocket) to `http://localhost:3000` during `ng serve` |
| Budgets | Initial bundle warning 1 MB / error 2 MB; component styles warning 8 kB / error 16 kB |

---

## 5. Node.js relay server

### 5.1 Responsibilities

1. Serve the compiled Angular app (`express.static`).
2. Relay lines between WebSocket clients and the receiver's Telnet port.
3. Share **one** Telnet session per receiver among all clients, which the single-connection limit requires.
4. Refuse to be used as an open TCP relay (§5.5).
5. Offer a small HTTP API for scripts and home automation.

Stack: Node.js ≥ 22 (26 in Docker/CI), Express 5, `ws` 8, ES modules, no build step.

### 5.2 HTTP endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | `{ ok: true, sessions: <open Telnet sessions> }`. Used by the Docker `HEALTHCHECK`. |
| `POST` | `/api/command` | Body `{ host, port = 23, command, waitMs = 400 }`. Sends one command and returns `{ lines: [...] }`: every line received within `waitMs` (at most 3000 ms). Errors: `400` for an invalid command or target, `502` if the receiver connection closes. |
| `POST` | `/api/http-command` | Body `{ host, command }`. Sends one command through the receiver's **HTTP** interface (`/goform/formiPhoneAppDirect.xml?<command>`, port 80), which works even while the Telnet slot is taken. Used by *Unlock* (§4.5.4). `502` if the receiver does not answer. |
| `GET` | `/*` | Static files from `PUBLIC_DIR`. `index.html` is served with `Cache-Control: no-cache`, hashed assets with `max-age=1h`. |

### 5.3 WebSocket protocol (`/ws`)

Connection URL: `/ws?host=<ip or name>&port=<port>`, with a maximum message size of 4 KiB.

| Direction | Message | Meaning |
|---|---|---|
| server → client | `{ "t": "status", "s": "connected" }` | The Telnet session is up (sent at once if it already was) |
| server → client | `{ "t": "line", "d": "MV61" }` | One line received from the receiver |
| server → client | `{ "t": "status", "s": "disconnected", "e": "…" }` | The receiver connection closed. The socket then closes with code **1011**. |
| client → server | `{ "t": "cmd", "d": "MVUP" }` | Command to write (validated, CR appended by the server) |

An invalid target closes the socket immediately with code **1008** and the reason as the close message. The client
shows that reason in the status tooltip.

### 5.4 `TelnetHub` and `TelnetSession`

```mermaid
stateDiagram-v2
  [*] --> Connecting: hub.get(ip, port)
  Connecting --> Connected: socket 'connect'
  Connecting --> Closed: error / 4 s timeout
  Connected --> Connected: retain() / release() while users > 0
  Connected --> IdleWait: last release()
  IdleWait --> Connected: retain() within 5 s
  IdleWait --> Closed: 5 s without users
  Connected --> Closed: socket error / remote close
  Closed --> [*]: removed from hub, 'closed' emitted
```

- **`TelnetHub`** is a `Map` from `"ip:port"` to a session. `get()` returns the open session or creates one. A closed
  session removes itself from the map.
- **`TelnetSession`** wraps a `net.Socket` and is an `EventEmitter` with `line`, `connected` and `closed` events.
  - It reads with the `latin1` encoding, splits on `\r`, drops `\n` and empty lines.
  - It writes through a FIFO queue with **60 ms** pacing, appending `\r`.
  - TCP keep-alive is set to 30 s, and `setNoDelay(true)`.
  - Reference counting (`retain` / `release`) keeps the session open while at least one WebSocket or HTTP request uses
    it. A **5 s grace period** after the last user lets a page reload reuse the connection.
  - **Watchdog**: runs every 3 s. After 45 s without data it sends `PW?`. If that gets no answer within 6 s, it closes
    the session ("Receiver not responding") so clients reconnect to a fresh one.
- When the session closes, every attached WebSocket gets a `disconnected` status and is closed. Clients reconnect with
  backoff, which creates a fresh session.

### 5.5 Security (`net-guard.js`)

The browser chooses the target address, so without checks the server could open TCP connections anywhere on behalf of
any visitor.

**`resolveTarget(host, port)`**
- Validates the port (1–65535) and the host syntax (IP address or DNS name).
- Resolves DNS names.
- Accepts only private or local addresses:
  - IPv4: `10/8`, `172.16/12`, `192.168/16`, `127/8`, `169.254/16`;
  - IPv6: `::1`, `fc00::/7`, `fe80::/10`, and IPv4-mapped addresses.
- `ALLOW_ANY_TARGET=1` disables the private-address check.

**`isValidCommand(cmd)`**
- Accepts 1–64 printable ASCII characters.
- Rejects CR/LF, so a client cannot inject extra commands.

The server has no authentication. It is meant for a trusted home LAN: do not expose port 3000 to the Internet.

### 5.6 Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP/WebSocket port |
| `HOST` | `0.0.0.0` | Bind address |
| `PUBLIC_DIR` | `server/public`, else `app/dist/avr-plus/browser` | Folder served as the web app (the first existing one) |
| `ALLOW_ANY_TARGET` | unset | `1` allows non-private receiver addresses |

`SIGINT` and `SIGTERM` close all Telnet sessions, the WebSocket server and the HTTP server, then exit. If closing hangs,
the process exits anyway after 2 s.

---

## 6. Capacitor / Android application

### 6.1 Configuration

`app/capacitor.config.ts`:

| Field | Value |
|---|---|
| `appId` | `io.github.marantzremote` (kept from the first release so updates install over it) |
| `appName` | `AVR+ for Marantz` |
| `webDir` | `dist/avr-plus/browser` |

`npx cap sync android` copies the web build into `android/app/src/main/assets/public` (git-ignored) and regenerates the
plugin registry.

The `android/` project is committed, because it contains the native plugin and customised Gradle files. Notable parts:

| File | Purpose |
|---|---|
| `app/src/main/java/io/github/marantzremote/TelnetPlugin.java` | Native TCP client |
| `app/src/main/java/io/github/marantzremote/MainActivity.java` | Registers the plugin (`registerPlugin(TelnetPlugin.class)` **before** `super.onCreate`), enables edge-to-edge |
| `build.gradle` (root) | Repositories: `google()`, `mavenCentral()` and Google's Maven Central mirror as a fallback |
| `app/build.gradle` | `versionCode` / `versionName` from the Gradle properties `appVersionCode` / `appVersionName`; shared debug signing config |
| `app/debug.keystore` | Debug key committed on purpose (see §6.3) |
| `variables.gradle` | SDK levels: min 26, compile/target 37 |
| `app/src/main/res/mipmap-*` | Launcher icons generated by `scripts/generate-icons.mjs` |

### 6.2 `TelnetPlugin`

JavaScript API, as declared in `native-tcp.transport.ts`:

```ts
connect({ host: string; port: number; timeoutMs?: number }): Promise<void>
send({ data: string }): Promise<void>          // CR appended natively
disconnect(): Promise<void>
httpCommand({ host: string; command: string; port?: number }): Promise<{ status: number }>  // HTTP GET on port 80, raw socket
addListener('line',   ({ line }) => void)
addListener('closed', ({ error }) => void)
```

**Threads**
- `connect` runs on a short-lived `telnet-connect` thread. Connecting cannot happen on the Capacitor plugin thread:
  Android forbids network calls on the main thread, and blocking the plugin thread would stall the bridge. The thread
  closes any previous socket, connects with the timeout, then starts a `telnet-reader` thread.
- **Reader thread**: reads bytes, decodes them as ISO-8859-1, splits on CR/LF and emits a `line` event per non-empty
  line.
  - At EOF or on an error, it emits `closed`, but only if this socket is still the current one. A socket replaced by a
    newer `connect()` or closed by `disconnect()` stays silent.
- **Writes** go through a single-thread executor, so commands keep their order and never block the bridge. A write error
  closes the socket and emits `closed`.
- `handleOnStop` closes the socket whenever the activity leaves the foreground: home button, app switcher, before
  the app is closed. This guarantees the receiver's only connection slot is freed even if JavaScript did not run. The
  JS side reconnects on `resume`.
- `handleOnDestroy` closes the socket and stops the executor.

### 6.2.1 Launch screen

The launch theme `AppTheme.NoActionBarLaunch` (parent `Theme.SplashScreen`) sets these to black (`@color/splash_background`):
- `windowSplashScreenBackground`;
- `windowSplashScreenIconBackgroundColor`;
- `android:windowBackground` of `AppTheme.NoActionBar`.

The icon is `@mipmap/ic_launcher_foreground`, so Android 12+ shows the logo on a uniform black screen. Older versions use
`drawable/splash.xml`: a black layer with the logo centred. Capacitor's default `splash.png` images were removed.

A plain TCP socket is not affected by Android's cleartext-HTTP restrictions, and no permission beyond `INTERNET` is
needed.

### 6.3 Signing and versions

- Debug builds are signed with `android/app/debug.keystore`: store and key password `android`, alias `androiddebugkey`.
  The key is public on purpose. Local and CI builds share the same signature, so every new APK installs as an update.
  It is **not** suitable for distributing release builds.
- `versionName` and `versionCode` come from `-PappVersionName` and `-PappVersionCode` (CI: the tag name, and `1000 + run number`). Local builds use codes below 1000, so a CI/release APK always installs over them; Android refuses an APK whose `versionCode` is lower than the installed one.
  Local builds default to `0.0.0-dev` and `1`.

### 6.4 Icons

`app/resources/icon.svg` is the single source: "AVR+" set in Cinzel Bold (SIL OFL), converted to outlines, with a bronze
gradient on black. Run `node scripts/generate-icons.mjs` from `app/`. It needs the `sharp` dev dependency and writes:

- `ic_launcher.png` and `ic_launcher_round.png` (48 dp legacy icons) for mdpi to xxxhdpi;
- `ic_launcher_foreground.png` (108 dp canvas, logo inside the 66 dp safe zone) for adaptive icons;
- `values/ic_launcher_background.xml` (`#000000`).

The web favicon (`public/favicon.svg`) is a copy of the same SVG.

---

## 7. Build, CI and releases

### 7.1 Local development

```bash
cd server && npm install && npm start          # relay on :3000
cd app && npm install && npm start             # ng serve on :4200, /ws proxied to :3000
```

If Node.js is not installed, every step also runs in containers: `node:lts-alpine` for npm/ng/cap, and
`eclipse-temurin:21-jdk` with an Android SDK volume for Gradle. On Windows, run the unit tests on a copy inside the
container rather than on the bind mount (§10).

Android build:

```bash
cd app
npx ng build
npx cap sync android
cd android && ./gradlew assembleDebug          # JDK 21 + Android SDK (platform 37)
# → app/build/outputs/apk/debug/app-debug.apk
```

### 7.2 Docker image

Multi-stage `Dockerfile`:

1. `web` stage (on `$BUILDPLATFORM`): `npm ci`, `ng build` with `APP_VERSION` from a build argument.
2. `server-deps` stage (on `$BUILDPLATFORM`): `npm ci --omit=dev`. The dependencies are pure JavaScript, so they can be
   copied to any architecture.
3. Runtime `node:26-alpine` stage: server sources, production `node_modules`, the web build in `/srv/public`,
   `USER node`, `HEALTHCHECK` on `/api/health`.

Building the first two stages on the native platform keeps multi-arch builds (amd64 + arm64) fast: only the small
runtime stage is per-architecture. `docker-compose.yml` builds it locally as `avr-plus:local` and publishes port 3000.

### 7.3 GitHub Actions (`.github/workflows/build.yml`)

```mermaid
flowchart LR
  V[version] --> W[web]
  V --> A[android]
  V --> D[docker]
  W --> S[server]
  W & S & A & D --> R[release<br/>tags only]
```

| Job | What it does | Output |
|---|---|---|
| `version` | Tag `vX.Y.Z` → `X.Y.Z`; otherwise `0.0.0-dev.<run>+<sha>`. `versionCode` = `1000 + run number` (always increasing, always above local builds). | job outputs |
| `web` | `npm ci`, unit tests, `ng build --define APP_VERSION` | artifact `web` |
| `server` | Server tests, production install, adds `web` as `public/`, zips | `avr-plus-for-marantz-server-<v>.zip` |
| `android` | Node + JDK 21 + Android SDK (`setup-android` with explicit packages: `platform-tools`, `platforms;android-37.0`, `build-tools;36.0.0`; the action's default fails because the legacy `tools` package no longer exists), `ng build`, `cap sync`, `gradlew assembleDebug` with version properties | `avr-plus-for-marantz-<v>-debug.apk` |
| `docker` | Buildx multi-arch, tags from `docker/metadata-action` (`X.Y.Z`, `X.Y`, `latest` on tags, `edge` on master). Pushes to `ghcr.io/<owner>/<repo>` except on pull requests. | container image |
| `release` | Tags only: downloads the `web`, `server` and `android` artifacts **by name** (downloading all of them would also fetch the Docker build record and fail), zips the web build and creates a GitHub Release with generated notes and all artifacts | GitHub Release |

Triggers: push to `master`, tags `v*`, pull requests, manual dispatch. Concurrency cancels outdated runs on the same ref.
Permissions are minimal: `contents: read` by default, plus `packages: write` for the Docker job and `contents: write`
for the release job.

To publish a release:

```bash
git tag v1.0.0 && git push origin v1.0.0
```

---

## 8. Testing

| Suite | Command | Covers |
|---|---|---|
| Angular (Vitest via `@angular/build:unit-test`) | `cd app && npx ng test --watch=false` | Value encoding, command building, parsing of lines captured from an NR1506, speaker → channel mapping, sound mode classification |
| Server (`node:test`) | `cd server && npm test` | Private-address detection, target validation, command validation (CR/LF injection) |

**Receiver simulator** (`server/tools/fake-avr.js`). A small Telnet server that behaves like the NR1506 for the commands
the app uses. It accepts a single client and refuses the others, and it answers every `CV` command with the full
channel list. It logs each command received (`<<`) and each line sent (`>>`), so unexpected commands are easy to spot.
Run the server and the simulator side by side, then point the app at `127.0.0.1:2323`:

```bash
cd server
node tools/fake-avr.js 2323 &
npm start            # open http://localhost:3000, Settings → 127.0.0.1 / 2323
```

For a manual end-to-end check against a real receiver without the UI:

```bash
curl -X POST http://localhost:3000/api/command -H 'Content-Type: application/json' \
     -d '{"host":"192.168.1.50","command":"CV?"}'
```

---

## 9. Extending the application

### 9.1 Adding a receiver setting

Example: a hypothetical `PSFOO ON/OFF` parameter.

1. **State**: add `foo: boolean | null` to `AvrState` and `foo: null` to `initialState()` in `protocol.ts`.
2. **Query**: add `'PSFOO ?'` to `STATUS_QUERIES`.
3. **Parser**: in `parseLine`, add
   `if (l.startsWith('PSFOO')) return { patch: { foo: onOff(rest('PSFOO')) } };`.
   Place it before any check whose prefix is shorter and overlapping.
4. **Command**: in `AvrService`, add
   ```ts
   setFoo(on: boolean) { this.send(`PSFOO ${on ? 'ON' : 'OFF'}`, { foo: on }); }
   ```
5. **UI**: add a `mat-slide-toggle` to the relevant page, bound to `s().foo` and `avr.setFoo(...)`.
6. **i18n**: add the label key to `en.ts`. The compiler then requires it in `it.ts`.
7. **Test**: add a parse assertion to `app.spec.ts`.

### 9.2 Adding a sound mode variant

Add an entry to the right category in `SOUND_CATEGORIES` with the `v(id, label, family, msCommand, psMode?)` helper. If
the receiver reports a mode string that `soundFamily()` does not classify, extend that function.

### 9.3 Adding a language

1. Create `i18n/xx.ts` exporting `Record<TranslationKey, string>`.
2. Register it in `DICTIONARIES` in `i18n.ts`.
3. Extend the `Language` type in `settings.service.ts`.
4. Add a toggle button on the Settings page.

### 9.4 Adding a page

1. Create a standalone component in `pages/`.
2. Add a lazy route with `canActivate: [requireConfig]` in `app.routes.ts`.
3. Add a `NavItem` in `app.ts`.

The navigation bar comfortably holds five items. For more, move secondary pages into an overflow menu or into
Settings.

---

## 10. Known limitations and troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Busy" / receiver in use by another device | The receiver accepts a single Telnet connection and refuses the others. Press *Disconnect* on the other device (or close it / put the Android app in the background); the app retries automatically and connects as soon as the slot is free. If the connection was left by an app that was killed or crashed, press **Unlock** (§4.5.4). |
| Cannot power on from standby / no connection in standby | Set *Setup → Network → Network Control* to **Always On** on the receiver. |
| A channel slider has no effect | The channel is not used by the current sound mode (greyed out). The value is kept in presets and applies once a mode uses the channel. |
| A sound mode or setup control does not react | Write commands follow the documented protocol but may differ between firmware versions. Check with `/api/command` and adjust the command in `protocol.ts` / `avr.service.ts`. |
| WebSocket closes with code 1008 | The target is not on a private network, or the host/port is invalid. Set `ALLOW_ANY_TARGET=1` if this is intended. |
| Play Protect blocks the APK | Expected for sideloaded debug builds. In the warning, choose *More details → Install anyway*, or install with `adb install`. |
| APK does not install over a previous build | The previous build was signed with a different key. Uninstall once; from then on the shared debug key keeps updates working. |
| `ng test` times out in Docker on Windows ("Timeout waiting for worker") | The bind-mounted `node_modules` is too slow for Vitest workers. Copy the project into the container file system (or a named volume) before running the tests. CI is not affected. |
| Presets missing on another device | Presets live in each device's local storage. Export/import is planned. |
| CI `android` job: Gradle "Could not find" for every Maven Central artifact (e.g. `kotlin-stdlib`, `guava`) while Google artifacts resolve | Maven Central did not serve the runner properly (seen once, not reproducible locally). `app/android/build.gradle` lists Google's official Maven Central mirror (`maven-central.storage-download.googleapis.com`) as a fallback repository, so Gradle retries there. Re-run the job if it still happens. |
| Phone on mobile data / wrong Wi-Fi: "Cannot reach the receiver after 3 attempts" | Expected: the app stops after 3 attempts instead of retrying forever. Join the receiver's Wi-Fi and press **Retry**. |
| Channel levels jumping to unexpected values (e.g. +12 dB) | Fixed in 0.1.7: accidental touches while scrolling no longer move sliders, stale echoes are ignored, and levels are re-read whenever the Channels page opens. |
