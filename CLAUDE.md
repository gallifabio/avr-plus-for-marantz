# CLAUDE.md — AVR+ for Marantz

Context for Claude sessions working on this repository. Read this first, then:
- [README.md](README.md): what the app does, how to run it;
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): protocol, Angular, Node.js, Capacitor, CI, testing, known issues.

Keep this file, the README and ARCHITECTURE.md up to date when behaviour changes.

## Working with the user

- **Talk to the user in Italian.** Code, comments, commit messages and docs are in English.
- The user owns a **Marantz NR1506** and tests the Android APK on their phone.
- The repository will be published as a **public GitHub repo**: never commit secrets, personal data or Marantz
  logos/artwork (see *Branding* below).

## The user's setup

| Item | Value |
|---|---|
| Receiver | Marantz NR1506, firmware `1300-6451-7075`, single zone (no Zone 2) |
| Address | `192.168.178.73`, Telnet port `23`, HTTP port `80` |
| Speakers | 5.1: front / center / surround **small**, subwoofer yes; crossover 80 Hz, LFE LPF 120 Hz |
| Inputs | Blu-ray/DVD → HDMI 2, CBL/SAT → HD1, Game (PC, audio only over HDMI) → HD3, Media Player → HD4, CD → HD5, TV Audio via ARC |

## Rules for touching the real receiver

- **Only read-only queries** (commands ending in `?`) without asking. Anything that changes state (volume, levels,
  modes, setup) needs the user's explicit OK, must be minimal and must be restored right after.
- The receiver accepts **one Telnet client**; others are refused. Before probing, stop anything of ours holding it
  (`docker stop avr-plus`, close browser tabs on the local server) and free it again afterwards.
- Prefer the **simulator** for app testing: `server/tools/fake-avr.js` (see ARCHITECTURE §8).
- If connecting from the PC fails with a Windows "access permissions" socket error, a local service/VPN is blocking
  it — ask the user, it is not the receiver.

## Build environment (no Node.js on the host)

The user's Windows PC has **no Node.js**; Docker Desktop and JDK 21 are available. Everything builds in containers.
From the repository root in Git Bash (`MSYS_NO_PATHCONV=1` avoids path mangling):

```bash
export MSYS_NO_PATHCONV=1 W=$(pwd -W)

# Angular build + Capacitor sync
docker run --rm -v "$W:/work" -w /work/app node:lts-alpine sh -c \
  'npx ng build --define "APP_VERSION='"'"'X.Y.Z-local'"'"'" && npx cap sync android'

# Angular unit tests: run on a copy INSIDE the container (on the Windows bind mount Vitest workers time out)
docker run --rm -v "$W:/work" node:lts-alpine sh -c \
  'mkdir /tmp/app && cd /work/app && tar cf - --exclude=./android --exclude=./dist --exclude=./.angular . | (cd /tmp/app && tar xf -) && cd /tmp/app && npx ng test --watch=false'

# Server tests
docker run --rm -v "$W:/work" -w /work/server node:lts-alpine node --test

# ONE-TIME: prepare the Android SDK volume (needed before the first APK build, and again whenever the
# Docker volume "android-sdk" has been deleted, e.g. after a Docker cleanup). It installs Google's command-line
# tools and accepts the SDK licences; Gradle then downloads platform 37 and the build-tools on the first build.
# Check first: docker run --rm -v android-sdk:/sdk alpine ls /sdk/cmdline-tools/latest/bin/sdkmanager
docker volume create android-sdk && docker run --rm -v android-sdk:/sdk eclipse-temurin:21-jdk bash -c \
  'apt-get update -qq && apt-get install -y -qq unzip curl >/dev/null \
   && curl -sSfL -o /tmp/clt.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip \
   && mkdir -p /sdk/cmdline-tools && unzip -q /tmp/clt.zip -d /sdk/cmdline-tools \
   && mv /sdk/cmdline-tools/cmdline-tools /sdk/cmdline-tools/latest \
   && yes | /sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=/sdk --licenses >/dev/null && echo "SDK ready"'

# Debug APK (Android SDK + Gradle cache live in the named volumes android-sdk / gradle-cache)
docker run --rm -v "$W:/work" -v android-sdk:/sdk -v gradle-cache:/root/.gradle -e ANDROID_HOME=/sdk \
  -w /work/app/android eclipse-temurin:21-jdk \
  bash -c './gradlew --no-daemon -q assembleDebug -PappVersionName=X.Y.Z-local -PappVersionCode=N'
cp app/android/app/build/outputs/apk/debug/app-debug.apk out/avr-plus-for-marantz-X.Y.Z-local-debug.apk

# Local server (Docker Compose, http://localhost:3000)
docker compose up -d --build      # container name: avr-plus — stop it when done (it holds the Telnet slot)
```

- Local APK builds so far: last one **0.1.8-local, versionCode 9**. Increase both for each new APK and keep local
  versionCodes **below 1000** (CI uses `1000 + run number`); keep only the
  latest APK in `out/`.
- All APKs are signed with the committed debug key (`app/android/app/debug.keystore`), so they install as updates.
- The user installs the APK by hand. Play Protect warns about it: they choose *More details → Install anyway*.
- After changing the Android project, `npx cap sync android` must run before Gradle.
- Everything in Docker is disposable and can be rebuilt (the user cleans Docker when disk space runs low). Images are
  pulled again automatically and `gradle-cache` refills on the next build, but **`android-sdk` must be prepared again**
  with the one-time command above before building an APK. A full rebuild needs about 3–4 GB of disk.
- When testing the web app in a browser, a hash change does not reload the page: call `location.reload()` after a
  rebuild.

## Decisions taken with the user

- **Channel presets use the temporary levels (`CV`)**, not the permanent setup levels (`SSLEV`). Purpose: quick
  per-film/per-game corrections (e.g. "surround loud", "max bass").
- **Graphic EQ is excluded** on purpose. Sound modes: only the Movie/Music/Game/Pure categories and their variants.
- **UI languages:** English (default) and Italian. **Themes:** light, dark, system.
- **APK:** debug build is fine (no release signing).
- **Preset import/export (JSON):** postponed to a future release.
- **Docker Compose** is provided for the Node.js version.
- **Unlock** nudges the volume **−0.5 dB then +0.5 dB** over HTTP: down first, so the volume never exceeds its level or
  the user limit.
- **Reconnection:** at most 3 attempts, then a manual **Retry** button.
- **Preset apply:** one channel at a time, waiting for the receiver's answer, with the UI blocked by a spinner. "Reset all
  to 0 dB" clears the selected and last-applied preset.
- **Signal info:** audio only; the NR1506 exposes no video information and no bitrate.
- **Releases:** pushing a tag `vX.Y.Z` (semantic versioning) creates the GitHub Release (web zip, server zip, debug APK)
  and the GHCR image; the version comes only from the tag. Pushes to `master` only produce workflow artifacts. The user
  tags and pushes; first public release: `v0.2.1`.

## Branding

- Name: **"AVR+ for Marantz"**. "Marantz" is used only to describe compatibility, and the README carries a "not
  affiliated" note.
- Logo: "AVR+" set in **Cinzel Bold (SIL OFL)** as outlines, bronze gradient on black (`app/resources/icon.svg`). Icons
  are generated with `node scripts/generate-icons.mjs` (from `app/`).
- **Never use the Marantz logo, its lettering or a crop of it**: the user asked once and agreed to the original logo
  because of trademark issues on a public repo.
- The Android `applicationId` stays `io.github.marantzremote`; changing it would force users to uninstall.

## Verified vs. not yet verified on the real receiver

Verified:
- every status query;
- Telnet single-client behaviour (refuses new clients);
- the full-list answer to `CV` commands;
- `CVSL` write/restore;
- the HTTP command endpoint;
- signal codes `02 03 04 05 06 09`, and `13` + `NON` meaning no signal.

**Not yet verified on the device:**
- write commands for **sound modes** (`MS…` + `PSMODE:`), **crossover** (`SSCFR…`), **LFE LPF**, Audyssey and
  processing settings;
- the **Unlock** mechanism on a really stale connection;
- the **slider touch guard** on a real phone;
- signal codes `07` / `08`, guessed as DTS-ES and DTS 96/24.

## Protocol features not implemented yet

The NR1506 answers these, but the app does not support them yet (the user asked for the list only):
- tuner (`TFAN`, `TPAN`, `TMAN`);
- network/USB/Bluetooth now-playing and transport (`NSE`/`NSA`, `NS9x`, `NSFRN`);
- Smart Select (`MSSMART`);
- audio delay (`PSDEL`);
- PL II Music parameters (`PSCEN`, `PSDIM`, `PSPAN`);
- DSP effect level and room size (`PSEFF`, `PSRSZ`);
- Dolby loudness management (`PSLOM`);
- subwoofer in Stereo/Direct (`PSSWR`);
- headphone EQ (`PSHEQ`);
- HDMI audio out (`VSAUDIO`);
- permanent channel levels (`SSLEV`);
- speaker distances (`SSSDE`);
- active speakers display (`OPINFASP`);
- input assignment (`SSHDM`, `SSDIN`);
- input rename/hide (`SSFUN`/`SSSOD`, read only for now);
- HDMI setup (`SSHOS`);
- auto standby (`STBY`/`SSAST`);
- remote/panel lock (`SYREMOTE LOCK`, `SYPANEL LOCK`);
- OSD language (`SSLAN`);
- `SSSMG` (meaning unknown);
- firmware display (`SSINFFRM`);
- on-screen menu navigation (`MNMEN` + cursor).

Not available on this model: Zone 2, video info, bitrate, Audyssey LFC, Dialog Enhancer, speaker presets, triggers.
