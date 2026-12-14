/**
 * Marantz / Denon AVR control protocol (Telnet, port 23) — 2015 generation (NR1506).
 *
 * Every command is plain ASCII terminated by CR. The receiver answers (and sends
 * unsolicited events) using the same syntax, so a single parser handles both.
 * Everything protocol-specific lives in this file so it can be tuned in one place.
 */

/* ------------------------------------------------------------------ */
/* Value encoding helpers                                              */
/* ------------------------------------------------------------------ */

/** "50" -> 50, "535" -> 53.5, "05" -> 5 */
export function parseHalfStep(raw: string): number | null {
  const v = raw.trim();
  if (!/^\d{2,3}$/.test(v)) return null;
  return v.length === 3 ? Number(v.slice(0, 2)) + Number(v[2]) / 10 : Number(v);
}

/** 50 -> "50", 53.5 -> "535", 5 -> "05" */
export function encodeHalfStep(value: number): string {
  const rounded = Math.round(value * 2) / 2;
  const whole = Math.floor(rounded);
  const head = String(whole).padStart(2, '0');
  return rounded === whole ? head : `${head}5`;
}

/** Levels centred on 50 (channel levels, bass, treble, dialog, subwoofer): raw -> dB */
export const levelToDb = (raw: number) => raw - 50;
export const dbToLevel = (db: number) => db + 50;

/** Master volume: absolute 0..98, displayed relative to 80 (= 0 dB). */
export const VOLUME_ZERO = 80;
export const volumeToDb = (abs: number) => abs - VOLUME_ZERO;
export const dbToVolume = (db: number) => db + VOLUME_ZERO;
export const VOLUME_MIN_DB = -80;
export const VOLUME_STEP_DB = 0.5;

/** Highest volume the app may set: the user limit if any, never above the receiver maximum. */
export function volumeCeiling(limitDb: number | null, receiverMaxDb: number): number {
  return limitDb === null ? receiverMaxDb : Math.min(limitDb, receiverMaxDb);
}

/**
 * Decide what a "volume up" press should do under a ceiling:
 * 'step' = send MVUP, a number = set that exact volume, null = do nothing.
 */
export function volumeUpAction(currentDb: number | null, ceilingDb: number): 'step' | number | null {
  if (currentDb === null || currentDb >= ceilingDb) return null;
  return currentDb + VOLUME_STEP_DB > ceilingDb ? ceilingDb : 'step';
}

/* ------------------------------------------------------------------ */
/* Channels                                                            */
/* ------------------------------------------------------------------ */

export interface ChannelDef {
  /** Protocol code used by CV commands */
  code: string;
  /** Speaker group in the SSSPC speaker configuration */
  group: 'FRO' | 'CEN' | 'SUA' | 'SBK' | 'FHE' | 'SWF';
}

export const CHANNELS: ChannelDef[] = [
  { code: 'FL', group: 'FRO' },
  { code: 'FR', group: 'FRO' },
  { code: 'C', group: 'CEN' },
  { code: 'SW', group: 'SWF' },
  { code: 'SW2', group: 'SWF' },
  { code: 'SL', group: 'SUA' },
  { code: 'SR', group: 'SUA' },
  { code: 'SBL', group: 'SBK' },
  { code: 'SBR', group: 'SBK' },
  { code: 'SB', group: 'SBK' },
  { code: 'FHL', group: 'FHE' },
  { code: 'FHR', group: 'FHE' },
];

/** Channels shown when the speaker configuration is not known yet (5.1). */
export const DEFAULT_CHANNELS = ['FL', 'FR', 'C', 'SW', 'SL', 'SR'];

export const CHANNEL_MIN_DB = -12;
export const CHANNEL_MAX_DB = 12;

/** Derive the list of usable channels from SSSPC speaker configuration. */
export function channelsFromSpeakers(speakers: Record<string, string>): string[] {
  if (!Object.keys(speakers).length) return DEFAULT_CHANNELS;
  const present = (g: string) => {
    const v = speakers[g];
    return v !== undefined && v !== 'NON' && v !== 'NO';
  };
  const out: string[] = [];
  if (present('FRO') || !speakers['FRO']) out.push('FL', 'FR');
  if (present('CEN')) out.push('C');
  if (present('SWF')) {
    out.push('SW');
    if (speakers['SWF'] === '2SP') out.push('SW2');
  }
  if (present('SUA')) out.push('SL', 'SR');
  if (present('SBK')) speakers['SBK'] === '1SP' ? out.push('SB') : out.push('SBL', 'SBR');
  if (present('FHE')) out.push('FHL', 'FHR');
  return out;
}

export const cmdChannelLevel = (code: string, db: number) =>
  `CV${code} ${encodeHalfStep(dbToLevel(clamp(db, CHANNEL_MIN_DB, CHANNEL_MAX_DB)))}`;

/* ------------------------------------------------------------------ */
/* Sources                                                             */
/* ------------------------------------------------------------------ */

export interface SourceDef {
  code: string;
  label: string;
  icon: string;
}

/** Inputs of the NR1506 (codes used by SI commands). Names are replaced by SSFUN renames. */
export const SOURCES: SourceDef[] = [
  { code: 'TV', label: 'TV Audio', icon: 'tv' },
  { code: 'SAT/CBL', label: 'CBL/SAT', icon: 'settop_component' },
  { code: 'BD', label: 'Blu-ray', icon: 'album' },
  { code: 'DVD', label: 'DVD', icon: 'album' },
  { code: 'GAME', label: 'Game', icon: 'sports_esports' },
  { code: 'MPLAY', label: 'Media Player', icon: 'cast' },
  { code: 'AUX1', label: 'AUX', icon: 'cable' },
  { code: 'CD', label: 'CD', icon: 'album' },
  { code: 'TUNER', label: 'Tuner', icon: 'radio' },
  { code: 'BT', label: 'Bluetooth', icon: 'bluetooth' },
  { code: 'USB/IPOD', label: 'iPod/USB', icon: 'usb' },
  { code: 'NET', label: 'Network', icon: 'lan' },
  { code: 'FAVORITES', label: 'Favorites', icon: 'star' },
  { code: 'IRADIO', label: 'Internet Radio', icon: 'podcasts' },
  { code: 'SERVER', label: 'Media Server', icon: 'dns' },
  { code: 'SPOTIFY', label: 'Spotify Connect', icon: 'music_note' },
];

/* ------------------------------------------------------------------ */
/* Sound modes                                                         */
/* ------------------------------------------------------------------ */

export type SoundFamily = 'STEREO' | 'MCH' | 'VIRTUAL' | 'DOLBY' | 'DTS' | 'DIRECT' | 'PURE' | 'AUTO' | 'OTHER';

export interface SoundVariant {
  id: string;
  label: string;
  family: SoundFamily;
  /** Surround parameter mode (PSMODE) applied after the MS command, for Dolby/DTS matrix decoders */
  psMode?: 'CINEMA' | 'MUSIC' | 'GAME' | 'PRO LOGIC';
  commands: string[];
}

export interface SoundCategory {
  key: 'movie' | 'music' | 'game' | 'pure';
  icon: string;
  variants: SoundVariant[];
}

const v = (id: string, label: string, family: SoundFamily, ms: string, psMode?: SoundVariant['psMode']): SoundVariant => ({
  id,
  label,
  family,
  psMode,
  commands: psMode ? [ms, `PSMODE:${psMode}`] : [ms],
});

export const SOUND_CATEGORIES: SoundCategory[] = [
  {
    key: 'movie',
    icon: 'movie',
    variants: [
      v('movie-dolby', 'Dolby Surround · Cinema', 'DOLBY', 'MSDOLBY DIGITAL', 'CINEMA'),
      v('movie-dts', 'DTS Surround · Cinema', 'DTS', 'MSDTS SURROUND', 'CINEMA'),
      v('movie-mch', 'Multi Ch Stereo', 'MCH', 'MSMCH STEREO'),
      v('movie-virtual', 'Virtual Surround', 'VIRTUAL', 'MSVIRTUAL'),
      v('movie-stereo', 'Stereo', 'STEREO', 'MSSTEREO'),
    ],
  },
  {
    key: 'music',
    icon: 'music_note',
    variants: [
      v('music-stereo', 'Stereo', 'STEREO', 'MSSTEREO'),
      v('music-dolby', 'Dolby Surround · Music', 'DOLBY', 'MSDOLBY DIGITAL', 'MUSIC'),
      v('music-dts', 'DTS Surround · Music', 'DTS', 'MSDTS SURROUND', 'MUSIC'),
      v('music-mch', 'Multi Ch Stereo', 'MCH', 'MSMCH STEREO'),
      v('music-virtual', 'Virtual Surround', 'VIRTUAL', 'MSVIRTUAL'),
    ],
  },
  {
    key: 'game',
    icon: 'sports_esports',
    variants: [
      v('game-dolby', 'Dolby Surround · Game', 'DOLBY', 'MSDOLBY DIGITAL', 'GAME'),
      v('game-mch', 'Multi Ch Stereo', 'MCH', 'MSMCH STEREO'),
      v('game-virtual', 'Virtual Surround', 'VIRTUAL', 'MSVIRTUAL'),
      v('game-stereo', 'Stereo', 'STEREO', 'MSSTEREO'),
    ],
  },
  {
    key: 'pure',
    icon: 'graphic_eq',
    variants: [
      v('pure-direct', 'Direct', 'DIRECT', 'MSDIRECT'),
      v('pure-puredirect', 'Pure Direct', 'PURE', 'MSPURE DIRECT'),
      v('pure-auto', 'Auto', 'AUTO', 'MSAUTO'),
    ],
  },
];

/** Classify the mode string reported by the receiver (e.g. "DOLBY PL2 C", "MCH STEREO"). */
export function soundFamily(mode: string): SoundFamily {
  const m = mode.toUpperCase().trim();
  if (m.startsWith('PURE')) return 'PURE';
  if (m === 'DIRECT') return 'DIRECT';
  if (m === 'AUTO') return 'AUTO';
  if (m.includes('MCH') || m.includes('MULTI CH')) return 'MCH';
  if (m.includes('VIRTUAL')) return 'VIRTUAL';
  if (m.startsWith('DOLBY') || m.startsWith('DD') || m.includes('PL2') || m.includes('DSUR')) return 'DOLBY';
  if (m.startsWith('DTS') || m.includes('NEO')) return 'DTS';
  if (m.includes('STEREO')) return 'STEREO';
  return 'OTHER';
}

/** Whether a variant matches the receiver's current mode and surround parameter. */
export function variantIsActive(variant: SoundVariant, mode: string, psMode: string): boolean {
  if (soundFamily(mode) !== variant.family) return false;
  return !variant.psMode || !psMode || variant.psMode === psMode;
}

/* ------------------------------------------------------------------ */
/* Input signal information                                            */
/* ------------------------------------------------------------------ */

export interface SignalFormat {
  label: string;
  /** Not yet observed on a real NR1506: inferred from the code sequence. */
  probable?: boolean;
}

/**
 * Audio input signal codes reported by `SSINFAISSIG`. Verified on an NR1506 except where
 * marked `probable`. Whether PCM is stereo or multichannel comes from `SSINFAISFOR`.
 */
export const SIGNAL_FORMATS: Record<string, SignalFormat> = {
  '02': { label: 'PCM' },
  '03': { label: 'Dolby Digital' },
  '04': { label: 'Dolby Digital Plus' },
  '05': { label: 'Dolby TrueHD' },
  '06': { label: 'DTS' },
  '07': { label: 'DTS-ES', probable: true },
  '08': { label: 'DTS 96/24', probable: true },
  '09': { label: 'DTS-HD Master Audio' },
};

/** Describe a signal code; unknown codes are returned as "Code NN". */
export function describeSignal(code: string | null): SignalFormat | null {
  if (!code) return null;
  return SIGNAL_FORMATS[code] ?? { label: `Code ${code}`, probable: true };
}

/** "3/2/.1" (front / surround / LFE) -> "5.1"; "2/0/.0" -> "2.0"; "3/4/.1" -> "7.1". */
export function channelLayout(format: string | null): string | null {
  const m = format ? /^(\d+)\/(\d+)\/\.(\d+)$/.exec(format.trim()) : null;
  return m ? `${Number(m[1]) + Number(m[2])}.${m[3]}` : null;
}

/**
 * True when the receiver reports no incoming audio (playback stopped/paused): observed on an
 * NR1506 as sample rate "NON" (together with signal code 13).
 */
export function isNoSignal(sampleRate: string | null): boolean {
  return sampleRate?.trim().toUpperCase() === 'NON';
}

/** "48K" -> "48 kHz", "44.1K" -> "44.1 kHz"; "NON" (no signal) -> null. */
export function sampleRateLabel(raw: string | null): string | null {
  if (!raw || isNoSignal(raw)) return null;
  const m = /^([\d.]+)K$/i.exec(raw.trim());
  return m ? `${m[1]} kHz` : raw;
}

/** Queries for the signal information (also re-sent when input or sound mode change). */
export const SIGNAL_QUERIES = ['SD?', 'SSINFAISSIG ?', 'SSINFAISFOR ?', 'SSINFAISFSV ?'];

/* ------------------------------------------------------------------ */
/* Option lists                                                        */
/* ------------------------------------------------------------------ */

export const ECO_MODES = ['ON', 'AUTO', 'OFF'] as const;
export const DIMMER_LEVELS = ['BRI', 'DIM', 'DAR', 'OFF'] as const;
export const SLEEP_OPTIONS = ['OFF', '010', '020', '030', '060', '090', '120'] as const;
export const MULTEQ_MODES = ['AUDYSSEY', 'BYP.LR', 'FLAT', 'OFF'] as const;
export const REF_LEVELS = ['0', '5', '10', '15'] as const;
export const DYNVOL_MODES = ['HEV', 'MED', 'LIT', 'OFF'] as const;
export const MDAX_MODES = ['OFF', 'LOW', 'MID', 'HI'] as const;
export const DRC_MODES = ['AUTO', 'LOW', 'MID', 'HI', 'OFF'] as const;
export const CROSSOVER_FREQS = ['040', '060', '080', '090', '100', '110', '120', '150', '200', '250'] as const;
export const LPF_FREQS = ['080', '090', '100', '110', '120', '150', '200', '250'] as const;
/** Speaker groups that have a crossover setting */
export const CROSSOVER_GROUPS = ['FRO', 'CEN', 'SUA', 'SBK', 'FHE'] as const;

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

export interface AvrState {
  power: 'ON' | 'STANDBY' | null;
  zoneOn: boolean | null;
  volumeDb: number | null;
  volumeMaxDb: number;
  mute: boolean | null;
  source: string | null;
  sourceNames: Record<string, string>;
  /** Sources marked as deleted ("DEL") in the receiver setup */
  hiddenSources: string[];
  soundMode: string | null;
  surroundMode: string | null;
  /** Channel levels (dB) last reported by CV */
  channelLevels: Record<string, number>;
  /** Channels reported as active by the most recent CV? answer */
  activeChannels: string[];
  eco: string | null;
  dimmer: string | null;
  sleep: string | null;
  multEq: string | null;
  dynamicEq: boolean | null;
  refLevel: string | null;
  dynamicVolume: string | null;
  cinemaEq: boolean | null;
  mdax: string | null;
  drc: string | null;
  lfeDb: number | null;
  toneControl: boolean | null;
  bassDb: number | null;
  trebleDb: number | null;
  dialogLevelOn: boolean | null;
  dialogLevelDb: number | null;
  subLevelOn: boolean | null;
  subLevelDb: number | null;
  speakers: Record<string, string>;
  crossover: Record<string, string>;
  lpf: string | null;
  /** Input mode (SD): HDMI, ARC, DIGITAL, ANALOG, AUTO… */
  inputMode: string | null;
  /** Audio input signal code (SSINFAISSIG), see SIGNAL_FORMATS */
  signalCode: string | null;
  /** Channel format of the input signal (SSINFAISFOR), e.g. "3/2/.1" */
  signalChannels: string | null;
  /** Sampling frequency (SSINFAISFSV), e.g. "48K" */
  sampleRate: string | null;
}

export const initialState = (): AvrState => ({
  power: null,
  zoneOn: null,
  volumeDb: null,
  volumeMaxDb: 18,
  mute: null,
  source: null,
  sourceNames: {},
  hiddenSources: [],
  soundMode: null,
  surroundMode: null,
  channelLevels: {},
  activeChannels: [],
  eco: null,
  dimmer: null,
  sleep: null,
  multEq: null,
  dynamicEq: null,
  refLevel: null,
  dynamicVolume: null,
  cinemaEq: null,
  mdax: null,
  drc: null,
  lfeDb: null,
  toneControl: null,
  bassDb: null,
  trebleDb: null,
  dialogLevelOn: null,
  dialogLevelDb: null,
  subLevelOn: null,
  subLevelDb: null,
  speakers: {},
  crossover: {},
  lpf: null,
  inputMode: null,
  signalCode: null,
  signalChannels: null,
  sampleRate: null,
});

/** Queries sent after connecting to build the full state. */
export const STATUS_QUERIES = [
  'PW?', 'ZM?', 'MV?', 'MU?', 'SI?', 'MS?', 'PSMODE: ?', 'CV?',
  'ECO?', 'DIM ?', 'SLP?',
  'PSMULTEQ: ?', 'PSDYNEQ ?', 'PSREFLEV ?', 'PSDYNVOL ?', 'PSCINEMA EQ. ?', 'PSMDAX ?', 'PSDRC ?', 'PSLFE ?',
  'PSTONE CTRL ?', 'PSBAS ?', 'PSTRE ?', 'PSDIL ?', 'PSSWL ?',
  'SSSPC ?', 'SSCFR ?', 'SSLFL ?', 'SSFUN ?', 'SSSOD ?',
  ...SIGNAL_QUERIES,
];

/* ------------------------------------------------------------------ */
/* Parser                                                              */
/* ------------------------------------------------------------------ */

export interface ParseResult {
  patch: Partial<AvrState>;
  /** Marks the start/end of a CV? answer, used to rebuild the active channel list */
  cvEnd?: boolean;
  cvChannel?: string;
  /** The sound mode changed: channel set may have changed too */
  soundModeChanged?: boolean;
}

const onOff = (v: string) => (v === 'ON' ? true : v === 'OFF' ? false : null);

/**
 * Parse one line received from the receiver. Unknown lines return null.
 * `state` is used for maps that are merged (channel levels, speakers, ...).
 */
export function parseLine(line: string, state: AvrState): ParseResult | null {
  const l = line.trim();
  if (!l) return null;
  const rest = (prefix: string) => l.slice(prefix.length).trim();

  if (l.startsWith('PW')) return { patch: { power: rest('PW') === 'ON' ? 'ON' : 'STANDBY' } };
  if (l.startsWith('ZM')) return { patch: { zoneOn: rest('ZM') === 'ON' } };

  if (l.startsWith('MVMAX')) {
    const max = parseHalfStep(rest('MVMAX'));
    return max === null ? null : { patch: { volumeMaxDb: volumeToDb(max) } };
  }
  if (l.startsWith('MV')) {
    const abs = parseHalfStep(rest('MV'));
    return abs === null ? null : { patch: { volumeDb: volumeToDb(abs) } };
  }
  if (l.startsWith('MU')) return { patch: { mute: rest('MU') === 'ON' } };
  if (l.startsWith('SI')) return { patch: { source: rest('SI') } };

  if (l.startsWith('MS')) {
    const mode = rest('MS');
    if (/^(QUICK|SMART)/.test(mode)) return null;
    return { patch: { soundMode: mode }, soundModeChanged: mode !== state.soundMode };
  }

  if (l.startsWith('CV')) {
    const body = rest('CV');
    if (body === 'END') return { patch: {}, cvEnd: true };
    const [code, value] = body.split(/\s+/);
    const raw = value ? parseHalfStep(value) : null;
    if (!code || raw === null) return null;
    return { patch: { channelLevels: { ...state.channelLevels, [code]: levelToDb(raw) } }, cvChannel: code };
  }

  if (l.startsWith('ECO')) return { patch: { eco: rest('ECO') } };
  if (l.startsWith('DIM')) return { patch: { dimmer: rest('DIM') } };
  if (l.startsWith('SLP')) return { patch: { sleep: rest('SLP') } };

  if (l.startsWith('PSMODE:')) return { patch: { surroundMode: rest('PSMODE:') } };
  if (l.startsWith('PSMULTEQ:')) return { patch: { multEq: rest('PSMULTEQ:') } };
  if (l.startsWith('PSDYNEQ')) return { patch: { dynamicEq: onOff(rest('PSDYNEQ')) } };
  if (l.startsWith('PSREFLEV')) return { patch: { refLevel: rest('PSREFLEV') } };
  if (l.startsWith('PSDYNVOL')) return { patch: { dynamicVolume: rest('PSDYNVOL') } };
  if (l.startsWith('PSCINEMA EQ.')) return { patch: { cinemaEq: onOff(rest('PSCINEMA EQ.')) } };
  if (l.startsWith('PSMDAX')) return { patch: { mdax: rest('PSMDAX') } };
  if (l.startsWith('PSDRC')) return { patch: { drc: rest('PSDRC') } };
  if (l.startsWith('PSLFE')) {
    const n = Number(rest('PSLFE'));
    return Number.isNaN(n) ? null : { patch: { lfeDb: -n } };
  }
  if (l.startsWith('PSTONE CTRL')) return { patch: { toneControl: onOff(rest('PSTONE CTRL')) } };

  const levelParam = (prefix: string, onKey: keyof AvrState | null, dbKey: keyof AvrState): ParseResult | null => {
    const value = rest(prefix);
    if (onKey && (value === 'ON' || value === 'OFF')) return { patch: { [onKey]: value === 'ON' } as Partial<AvrState> };
    const raw = parseHalfStep(value);
    return raw === null ? null : { patch: { [dbKey]: levelToDb(raw) } as Partial<AvrState> };
  };
  if (l.startsWith('PSBAS')) return levelParam('PSBAS', null, 'bassDb');
  if (l.startsWith('PSTRE')) return levelParam('PSTRE', null, 'trebleDb');
  if (l.startsWith('PSDIL')) return levelParam('PSDIL', 'dialogLevelOn', 'dialogLevelDb');
  if (l.startsWith('PSSWL')) return levelParam('PSSWL', 'subLevelOn', 'subLevelDb');

  if (l.startsWith('SSSPC')) {
    const m = /^SSSPC(\w{3})\s+(.+)$/.exec(l);
    return m ? { patch: { speakers: { ...state.speakers, [m[1]]: m[2].trim() } } } : null;
  }
  if (l.startsWith('SSCFR')) {
    const m = /^SSCFR(\w{3})\s+(\d{3})$/.exec(l);
    return m ? { patch: { crossover: { ...state.crossover, [m[1]]: m[2] } } } : null;
  }
  if (l.startsWith('SSLFL')) return { patch: { lpf: rest('SSLFL') } };
  if (l.startsWith('SSINFAISSIG')) return { patch: { signalCode: rest('SSINFAISSIG') } };
  if (l.startsWith('SSINFAISFOR')) return { patch: { signalChannels: rest('SSINFAISFOR') } };
  if (l.startsWith('SSINFAISFSV')) return { patch: { sampleRate: rest('SSINFAISFSV') } };
  if (l.startsWith('SD')) return { patch: { inputMode: rest('SD') } };

  if (l.startsWith('SSFUN')) {
    const body = l.slice(5);
    if (body.trim() === 'END') return null;
    const m = /^(\S+)\s+(.+)$/.exec(body);
    return m ? { patch: { sourceNames: { ...state.sourceNames, [m[1]]: m[2].trim() } } } : null;
  }
  if (l.startsWith('SSSOD')) {
    const m = /^SSSOD(\S+)\s+(USE|DEL)$/.exec(l);
    if (!m) return null;
    const hidden = new Set(state.hiddenSources);
    m[2] === 'DEL' ? hidden.add(m[1]) : hidden.delete(m[1]);
    return { patch: { hiddenSources: [...hidden] } };
  }

  return null;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
