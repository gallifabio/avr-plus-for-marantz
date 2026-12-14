# AVR+ for Marantz

A modern, Material 3 remote control for the **Marantz NR1506** (and similar 2014–2016 Marantz / Denon receivers),
replacing the receiver's dated built-in web page.

- **Angular 22** + Angular Material 3, light & dark themes, English & Italian
- Responsive: navigation bar on phones, navigation rail on tablets and desktops
- **Two ways to run it**
  - **Node.js server** – serves the web app and relays commands to the receiver (no CORS issues). For desktop browsers.
  - **Android app** (Capacitor) – talks to the receiver directly over TCP, no server needed.

> Unofficial project, not affiliated with or endorsed by Marantz / Sound United. "Marantz" is a trademark of its owner and is used here only to describe compatibility.
>
> The AVR+ logo is set in [Cinzel](https://fonts.google.com/specimen/Cinzel) (SIL Open Font License).

## Features

| Area | What you can do |
|---|---|
| Home | Power, master volume (slider / ± 0.5 dB), mute, input source (uses the names set on the receiver), signal info (audio format, channels, sample rate, input mode) |
| Sound | Sound modes grouped as Movie / Music / Game / Pure with their variants (Dolby, DTS, Multi Ch Stereo, Virtual, Stereo, Direct, Pure Direct, Auto); Audyssey MultEQ, Dynamic EQ, Reference level, Dynamic Volume; Cinema EQ, M-DAX, DRC, LFE; tone control; dialog & subwoofer level |
| Channels | Per-channel level override (−12…+12 dB), **named presets** saved in local storage and applied in one tap, reset all to 0 dB |
| Setup | ECO mode, display brightness, sleep timer, speaker configuration, crossover per speaker, LFE low-pass filter |
| Settings | Receiver IP / port (stored in local storage), optional maximum volume limit for the app, theme, language |

The receiver state is kept in sync live: changes made with the IR remote show up immediately.

## How it talks to the receiver

The NR1506 HTTP interface only exposes a handful of values, so the app uses the receiver's **Telnet control protocol
(TCP port 23)**, which exposes everything (`MV`, `MS`, `CV`, `PS…`, `SS…` commands). All protocol details are in
[`app/src/app/core/protocol.ts`](app/src/app/core/protocol.ts).

The receiver accepts **only one Telnet connection at a time**. The Node.js server shares a single connection among all
open browsers; if the Android app and the server are used at the same time they will take the connection from each other
(both reconnect automatically).

> Make sure *Network → Network Control* is set to **Always On** on the receiver, otherwise it cannot be controlled (or
> powered on) from standby.

### Channel level presets

Channel levels are the receiver's *temporary* channel level adjustments (`CV` commands), meant for quick tweaks per movie
or game. A preset stores the level of every configured channel; *Apply* sends them all in sequence. The receiver only
exposes the channels used by the current sound mode (e.g. Stereo has no center/surround): inactive channels are greyed out
and are ignored by the receiver until a mode that uses them is selected.

## Repository layout

For an in-depth description of the architecture (protocol, Angular, Node.js, Capacitor, CI) see
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```
app/                Angular app (+ Capacitor config and Android project in app/android)
server/             Node.js server: static hosting + WebSocket ↔ Telnet relay
Dockerfile          Image with the server and the compiled app
docker-compose.yml
.github/workflows/  CI: web build, server bundle, debug APK, Docker image, releases
```

## Preparing the Android build environment (Docker)

You need this only to build the **Android APK locally**. Running the server, building the web app and the GitHub
pipeline do not need it. You also don't need it if you have Android Studio or the Android SDK installed: in that case
see [Development](#development).

Building with Docker keeps the Android SDK in a Docker volume named `android-sdk`. Prepare that volume **once** before
the first APK build. Do it again whenever the volume has been deleted, for example after cleaning up Docker to free disk
space. The command downloads Google's Android command-line tools and accepts the SDK licences:

```bash
docker volume create android-sdk
docker run --rm -v android-sdk:/sdk eclipse-temurin:21-jdk bash -c \
  'apt-get update -qq && apt-get install -y -qq unzip curl >/dev/null \
   && curl -sSfL -o /tmp/clt.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip \
   && mkdir -p /sdk/cmdline-tools && unzip -q /tmp/clt.zip -d /sdk/cmdline-tools \
   && mv /sdk/cmdline-tools/cmdline-tools /sdk/cmdline-tools/latest \
   && yes | /sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=/sdk --licenses >/dev/null && echo "SDK ready"'
```

> On Windows, run it from Git Bash with `MSYS_NO_PATHCONV=1` set, so paths are not rewritten.

Then build the debug APK. The first build downloads the Android platform and build-tools into the volume and fills the
`gradle-cache` volume, so it takes longer:

```bash
cd app && npx ng build && npx cap sync android && cd ..   # or the same commands in a node:lts-alpine container
docker run --rm -v "$PWD:/work" -v android-sdk:/sdk -v gradle-cache:/root/.gradle -e ANDROID_HOME=/sdk \
  -w /work/app/android eclipse-temurin:21-jdk bash -c './gradlew --no-daemon assembleDebug'
# → app/android/app/build/outputs/apk/debug/app-debug.apk
```

The SDK and the Gradle cache together take about 2–3 GB of disk, plus the Docker images.

## Running

### Docker (recommended for the desktop)

```bash
docker compose up -d
# open http://localhost:3000 and set the receiver IP in Settings
```

Published images: `ghcr.io/<owner>/<repo>:latest` (replace `build: .` with `image: …` in `docker-compose.yml`).

### Node.js server from a release

Download `avr-plus-for-marantz-server-<version>.zip` from the Releases page, unzip and run:

```bash
node src/index.js        # requires Node.js 22+
```

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `PUBLIC_DIR` | `./public` | Folder with the compiled web app |
| `ALLOW_ANY_TARGET` | `0` | The relay only connects to private-network addresses unless set to `1` |

The server also offers a small HTTP API for scripts / home automation:

```bash
curl -X POST http://localhost:3000/api/command \
  -H 'Content-Type: application/json' \
  -d '{"host":"192.168.1.50","command":"MV?"}'
# {"lines":["MV61","MVMAX 98"]}
```

### Android

Install `avr-plus-for-marantz-<version>-debug.apk` from the Releases page (enable *Install unknown apps* for your browser /
file manager). The phone must be on the same network as the receiver.

## Development

```bash
# terminal 1 – relay server
cd server && npm install && npm start
# terminal 2 – Angular dev server with proxy to :3000
cd app && npm install && npm start      # http://localhost:4200
```

Unit tests: `cd app && npx ng test` and `cd server && npm test`.

No receiver at hand? `node server/tools/fake-avr.js 2323` starts a simulator: set the app to `127.0.0.1`, port `2323`.

Android (needs JDK 21 and the Android SDK):

```bash
cd app
npm run build && npx cap sync android
cd android && ./gradlew assembleDebug
```

## Releases

Every push to `master` builds everything (web app, server bundle, debug APK as workflow artifacts, Docker image
tagged `edge`); you can also start it by hand from *Actions → Build & Release → Run workflow*.

Push a tag `vX.Y.Z`: the workflow builds the web app, the server bundle, the debug APK and a multi-arch Docker image, and
attaches them to a GitHub Release.

## License

MIT
